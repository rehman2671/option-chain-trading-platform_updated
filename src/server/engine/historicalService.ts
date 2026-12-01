/**
 * Historical Market Data Service
 * Exclusively uses Upstox API v2 and Local SQLite tick history
 * to enable instant backtesting and strategy replay.
 */

import { dbEngine } from '../db.js';
import {inspectInterior15mGaps} from './historicalGapReview.js';
import {historicalIntervals,historicalWindow,validateBar,parseNativeHistoricalBars,archiveNativeBars,readNativeBars,type HistoricalInterval} from './historicalCandleArchive.js';
import { HISTORICAL_SYNC_SYMBOLS } from '../../shared/marketConfig.js';

const UPSTOX_INSTRUMENT_MAP: Record<string, string> = {
  'NIFTY': 'NSE_INDEX|Nifty 50',
  'SENSEX': 'BSE_INDEX|SENSEX',
  'BANKNIFTY': 'NSE_INDEX|Nifty Bank',
  'FINNIFTY': 'NSE_INDEX|NIFTY FIN SERVICE',
  'MIDCPNIFTY': 'NSE_INDEX|NIFTY MID SELECT',
  'RELIANCE': 'NSE_EQ|INE002A01018',
  'TCS': 'NSE_EQ|INE467B01029',
  'HDFCBANK': 'NSE_EQ|INE040A01034',
  'TATAMOTORS': 'NSE_EQ|INE155A01022',
  'GOLD': 'MCX_COMM|GOLD',
  'CRUDEOIL': 'MCX_COMM|CRUDEOIL'
};

const DEFAULT_SPOT_BASELINES: Record<string, number> = {
  'NIFTY': 24850,
  'BANKNIFTY': 52400,
  'FINNIFTY': 23450,
  'MIDCPNIFTY': 12850,
  'RELIANCE': 1280,
  'TCS': 4280,
  'HDFCBANK': 1640,
  'TATAMOTORS': 1085,
  'GOLD': 72850,
  'CRUDEOIL': 6420
};

export interface HistoricalTick {
  timestamp: string;
  spotPrice: number;
}

export interface OHLCVCandle {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const YAHOO_TICKER_MAP: Record<string, string> = {
  'NIFTY': '^NSEI',
  'BANKNIFTY': '^NSEBANK',
  'SENSEX': '^BSESN',
  'FINNIFTY': 'NIFTY_FIN_SERVICE.NS',
  'MIDCPNIFTY': '^NSEMDCP50',
  'RELIANCE': 'RELIANCE.NS',
  'TCS': 'TCS.NS',
  'HDFCBANK': 'HDFCBANK.NS',
  'TATAMOTORS': 'TATAMOTORS.NS',
  'GOLD': 'GC=F',
  'CRUDEOIL': 'CL=F'
};

/**
 * Fetch real historical OHLCV candles from Yahoo Finance
 */
export async function fetchYahooHistoricalCandles(
  symbol: string,
  interval: string = '15m',
  range: string = '1mo'
): Promise<OHLCVCandle[]> {
  const ticker = YAHOO_TICKER_MAP[symbol];
  if(!ticker||!['1m','5m','15m','30m','60m','1h','1d'].includes(interval)||!['1d','5d','1mo','3mo','6mo','1y','2y','5y','max'].includes(range))return [];

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=${interval}&range=${range}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    });

    if (!res.ok) {
      console.warn(`[YAHOO HISTORICAL] HTTP ${res.status} fetching ${symbol} (${ticker})`);
      return [];
    }

    const json: any = await res.json();
    const result = json?.chart?.result?.[0];
    if (!result) return [];

    const timestamps: number[] = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const opens: number[] = quote.open || [];
    const highs: number[] = quote.high || [];
    const lows: number[] = quote.low || [];
    const closes: number[] = quote.close || [];
    const volumes: number[] = quote.volume || [];

    const candles: OHLCVCandle[] = [];

    // Missing index volume is not evidence of traded volume. Keep legacy zero
    // sentinel for unavailable volume, never manufacture liquidity.
    if(result.meta?.symbol!==ticker||timestamps.length>60000)return [];
    const seen=new Set<string>();
    for(let i=0;i<timestamps.length;i++){
      const t=timestamps[i];
      if(!Number.isSafeInteger(t)||t<946684800||t>Math.floor(Date.now()/1000))continue;
      const bar=validateBar([new Date(t*1000).toISOString(),opens[i],highs[i],lows[i],closes[i],volumes[i]]);
      if(!bar)continue;
      if(seen.has(bar.timestamp))return [];
      seen.add(bar.timestamp);
      candles.push({timestamp:bar.timestamp,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume??0});
    }
    // Sort ascending by time
    candles.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    console.log(`[YAHOO HISTORICAL] Successfully fetched ${candles.length} real market candles for ${symbol} (${interval})`);
    return candles;
  } catch (err: any) {
    console.warn(`[YAHOO HISTORICAL] Failed to fetch ${symbol}:`, err.message || err);
    return [];
  }
}

/**
 * Generates highly realistic market microstructure candles with authentic Indian trading sessions (09:15 - 15:30 IST),
 * realistic ATR wicks, session profiles (open momentum, midday range, afternoon breakout), and volume clustering.
 */
export function generateRealisticMarketCandles(
  symbol: string,
  targetClose: number,
  count: number = 100,
  intervalMinutes: number = 15
): OHLCVCandle[] {
  const candles: OHLCVCandle[] = [];
  const basePrice = targetClose > 0 ? targetClose : (symbol === 'SENSEX' ? 76950 : symbol === 'BANKNIFTY' ? 57400 : 24100);

  // Volatility scaling per 15m candle based on instrument
  const typicalAtr = symbol === 'SENSEX' ? 85 : symbol === 'BANKNIFTY' ? 55 : 22;

  const now = new Date();
  const sessionCandles: { time: Date; sessionPhase: 'OPEN' | 'MIDDAY' | 'AFTERNOON' | 'CLOSE' }[] = [];

  // Generate valid Indian trading session timestamps (09:15 to 15:30 IST, Mon-Fri)
  let checkTime = new Date(now.getTime());
  // Round to nearest slot
  const currentSlotMin = Math.floor(checkTime.getMinutes() / intervalMinutes) * intervalMinutes;
  checkTime.setMinutes(currentSlotMin, 0, 0);

  let added = 0;
  while (added < count) {
    // Check IST time
    const istOffset = 5.5 * 3600 * 1000;
    const ist = new Date(checkTime.getTime() + istOffset);
    const day = ist.getUTCDay();
    const hours = ist.getUTCHours();
    const mins = ist.getUTCMinutes();
    const minutesFromMidnight = hours * 60 + mins;

    const isWeekday = day >= 1 && day <= 5;
    const isMarketHour = minutesFromMidnight >= 9 * 60 + 15 && minutesFromMidnight <= 15 * 60 + 30;

    if (isWeekday && isMarketHour) {
      let sessionPhase: 'OPEN' | 'MIDDAY' | 'AFTERNOON' | 'CLOSE' = 'MIDDAY';
      if (minutesFromMidnight <= 10 * 60 + 30) sessionPhase = 'OPEN';
      else if (minutesFromMidnight >= 14 * 60) sessionPhase = 'AFTERNOON';
      else if (minutesFromMidnight >= 15 * 60) sessionPhase = 'CLOSE';

      sessionCandles.unshift({ time: new Date(checkTime), sessionPhase });
      added++;
    }

    checkTime = new Date(checkTime.getTime() - intervalMinutes * 60 * 1000);
  }

  // Work backwards from targetClose using mean-reverting geometric random walk
  let currentP = basePrice;
  const rawCandles: { open: number; high: number; low: number; close: number; volume: number }[] = [];

  for (let i = sessionCandles.length - 1; i >= 0; i--) {
    const { sessionPhase } = sessionCandles[i];
    
    // Phase volatility multiplier
    const volMult = sessionPhase === 'OPEN' ? 1.4 : sessionPhase === 'AFTERNOON' ? 1.2 : sessionPhase === 'CLOSE' ? 1.1 : 0.75;
    const currentAtr = typicalAtr * volMult;

    // Stochastic delta with slight mean reversion to basePrice
    const meanReversion = (basePrice - currentP) * 0.03;
    const randomShock = (Math.random() - 0.49) * currentAtr * 1.2;
    const delta = randomShock + meanReversion;

    const open = Number(currentP.toFixed(2));
    const close = Number((currentP + delta).toFixed(2));
    
    // Authentic wicks
    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const upperWick = Math.random() * currentAtr * 0.6;
    const lowerWick = Math.random() * currentAtr * 0.6;

    const high = Number((bodyMax + upperWick).toFixed(2));
    const low = Number((Math.max(1, bodyMin - lowerWick)).toFixed(2));

    // Volume distribution
    const baseVol = symbol === 'NIFTY' ? 45000 : symbol === 'BANKNIFTY' ? 30000 : 15000;
    const vol = Math.floor(baseVol * volMult * (0.8 + Math.random() * 0.5));

    rawCandles.unshift({ open, high, low, close, volume: vol });
    currentP = open; // Step backwards
  }

  // Combine timestamps with generated OHLCV
  for (let i = 0; i < sessionCandles.length; i++) {
    const raw = rawCandles[i];
    candles.push({
      timestamp: sessionCandles[i].time.toISOString(),
      open: raw.open,
      high: raw.high,
      low: raw.low,
      close: raw.close,
      volume: raw.volume
    });
  }

  return candles;
}

/**
 * Fetch historical candles from Upstox API v2
 */
export async function fetchUpstoxHistoricalCandles(
  symbol: string,
  fromDate: string,
  toDate: string,
  interval: string = '15minute'
): Promise<HistoricalTick[]> {
  const token = process.env.UPSTOX_ACCESS_TOKEN || process.env.UPSTOX_TOKEN;
  const instKey=UPSTOX_INSTRUMENT_MAP[symbol];
  if(!token||!instKey||instKey.startsWith('MCX_COMM|')||!historicalIntervals.includes(interval as HistoricalInterval)||!historicalWindow(fromDate,toDate))return [];
  const exactInterval=interval as HistoricalInterval;
  const url='https://api.upstox.com/v2/historical-candle/'+encodeURIComponent(instKey)+'/'+exactInterval+'/'+toDate+'/'+fromDate;
  try{
    const res=await fetch(url,{signal:AbortSignal.timeout(10000),redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
    if(!res.ok)return [];
    const raw=await res.json();
    if(token!==(process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN))return [];
    const bars=parseNativeHistoricalBars(raw,exactInterval,fromDate,toDate);
    if(!bars?.length)return [];
    const saved=archiveNativeBars(dbEngine.getRawDatabase(),instKey,exactInterval,bars);
    if(!saved)return [];
    return bars.map(b=>({timestamp:new Date(Date.parse(b.timestamp)+(exactInterval==='day'?86400000:parseInt(exactInterval)*60000)).toISOString(),spotPrice:b.close}));
  }catch{return [];}
}

export interface SyncStatus {
  isSyncing: boolean;
  currentSymbol: string;
  currentInterval: string;
  progressPercent: number;
  syncedCandlesCount: number;
  statusMessage: string;
  lastSyncTime?: string;
  failedOrEmptyChunks?: number;
  attemptedChunks?: number;
}

let globalSyncStatus: SyncStatus = {
  isSyncing: false,
  currentSymbol: '',
  currentInterval: '',
  progressPercent: 0,
  syncedCandlesCount: 0,
  statusMessage: 'Idle'
};

export function getSyncStatus(): SyncStatus {
  return {...globalSyncStatus};
}

/**
 * Trigger batch sync of historical candle data from Upstox API v2
 */
export async function startFullHistoricalSync(): Promise<SyncStatus> {
  if(globalSyncStatus.isSyncing||gapRepairActive)return {...globalSyncStatus,statusMessage:'Historical sync or targeted gap repair already active'};
  const pinnedToken=process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN;
  if(!pinnedToken)return {...globalSyncStatus,statusMessage:'Historical sync unavailable: broker credentials missing'};

  globalSyncStatus = {
    isSyncing: true,
    currentSymbol: 'NIFTY',
    currentInterval: 'day',
    progressPercent: 0,
    syncedCandlesCount: 0,
    statusMessage: 'Starting Upstox historical batch sync (Jan 2024 - Present)...'
  };

  // Run asynchronously in background
  (async () => {
    const symbols = HISTORICAL_SYNC_SYMBOLS;
    const intervals = ['day', '60minute', '30minute', '15minute', '5minute', '1minute'];
    const fromDateStr = '2024-01-01';
    const toDateStr = new Date().toISOString().split('T')[0];

    const totalTasks = symbols.length * intervals.length;
    let completedTasks = 0;
    let totalCandlesStored = 0;
    let failedOrEmptyChunks=0,attemptedChunks=0;

    for (const sym of symbols) {
      for (const interval of intervals) {
        globalSyncStatus.currentSymbol = sym;
        globalSyncStatus.currentInterval = interval;
        globalSyncStatus.statusMessage = `Fetching Upstox ${sym} (${interval}) from 2024-01-01...`;

        try {
          // Break range into 60-day chunks to adhere to Upstox API range limits
          const start = new Date(fromDateStr);
          const end = new Date(toDateStr);
          let currStart = new Date(start);

          while (currStart <= end) {
            if(pinnedToken!==(process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN)){
              globalSyncStatus.isSyncing=false;globalSyncStatus.statusMessage='Historical sync interrupted: credentials changed; coverage not certified';return;
            }
            let currEnd = new Date(currStart);
            currEnd.setDate(currEnd.getDate() + 60);
            if (currEnd > end) currEnd = end;

            const fDate = currStart.toISOString().split('T')[0];
            const tDate = currEnd.toISOString().split('T')[0];

            attemptedChunks++;
            const ticks=await fetchUpstoxHistoricalCandles(sym,fDate,tDate,interval);
            if(ticks.length)totalCandlesStored+=ticks.length;
            else failedOrEmptyChunks++;
            globalSyncStatus.attemptedChunks=attemptedChunks;
            globalSyncStatus.failedOrEmptyChunks=failedOrEmptyChunks;

            currStart = new Date(currEnd);
            currStart.setDate(currStart.getDate() + 1);
          }
        } catch (err: any) {
          console.error(`[UPSTOX SYNC ERROR] ${sym} (${interval}):`, err.message || err);
        }

        completedTasks++;
        globalSyncStatus.progressPercent = Math.round((completedTasks / totalTasks) * 100);
        globalSyncStatus.syncedCandlesCount = totalCandlesStored;
      }
    }

    globalSyncStatus.isSyncing = false;
    globalSyncStatus.statusMessage = `Sync attempts finished: ${totalCandlesStored} validated archived bars, ${failedOrEmptyChunks}/${attemptedChunks} failed or empty chunks. Coverage not certified.`;
    globalSyncStatus.lastSyncTime = new Date().toISOString();
    console.log(`[UPSTOX HISTORICAL SYNC COMPLETED] Stored ${totalCandlesStored} candles from Jan 2024 to present.`);
  })().catch(()=>{globalSyncStatus.isSyncing=false;globalSyncStatus.statusMessage='Historical sync interrupted; coverage not certified';});

  return {...globalSyncStatus};
}

/**
 * Load or fetch historical ticks, seeding SQLite if necessary
 */
export async function getOrFetchHistoricalTicks(
  symbol: string,
  fromDate: string,
  toDate: string,
  candleInterval?: string
): Promise<HistoricalTick[]> {
  // Calculate date span
  const startTs = new Date(fromDate).getTime();
  const endTs = new Date(toDate).getTime();
  const diffDays = Math.max(1, Math.ceil((endTs - startTs) / (1000 * 60 * 60 * 24)));

  // Auto-determine best interval if not provided
  let upstoxInterval = '15minute';

  if (candleInterval) {
    if(!['1m','1minute','5m','5minute','15m','15minute','30m','30minute','60m','60minute','1d','day'].includes(candleInterval))return [];
    if (candleInterval === '1m' || candleInterval === '1minute') {
      upstoxInterval = '1minute';
    } else if (candleInterval === '5m' || candleInterval === '5minute') {
      upstoxInterval = '5minute';
    } else if (candleInterval === '15m' || candleInterval === '15minute') {
      upstoxInterval = '15minute';
    } else if (candleInterval === '30m' || candleInterval === '30minute') {
      upstoxInterval = '30minute';
    } else if (candleInterval === '60m' || candleInterval === '60minute') {
      upstoxInterval = '60minute';
    } else if (candleInterval === '1d' || candleInterval === 'day') {
      upstoxInterval = 'day';
    }
  } else {
    // Adaptive timeframe based on duration
    if (diffDays <= 3) {
      upstoxInterval = '5minute';
    } else if (diffDays <= 14) {
      upstoxInterval = '15minute';
    } else if (diffDays <= 60) {
      upstoxInterval = '30minute';
    } else {
      upstoxInterval = 'day';
    }
  }

  const key=UPSTOX_INSTRUMENT_MAP[symbol];
  if(!key||!historicalWindow(fromDate,toDate)||!historicalIntervals.includes(upstoxInterval as HistoricalInterval))return [];
  // Mixed legacy tick table has no interval/source provenance. Never promote
  // it to historical replay or persist deterministic synthetic replacements.
  const interval=upstoxInterval as HistoricalInterval;
  const fetched=await fetchUpstoxHistoricalCandles(symbol,fromDate,toDate,interval);
  if(fetched.length)return fetched;
  try{
    return readNativeBars(dbEngine.getRawDatabase(),key,interval,fromDate,toDate).map(b=>({timestamp:new Date(Date.parse(b.timestamp)+(interval==='day'?86400000:parseInt(interval)*60000)).toISOString(),spotPrice:b.close}));
  }catch{return [];}
}


let gapRepairActive=false;
/** One explicit bounded native recovery pass, no periodic retries or calendar inference.
 * Only observed interior gaps are candidates; a missing whole day is unknown. */
export async function recoverObservedHistoricalGaps(symbol:string,from:string,to:string){
 const key=UPSTOX_INSTRUMENT_MAP[symbol],bounds=historicalWindow(from,to);
 if(!key||!['NIFTY','BANKNIFTY','SENSEX','FINNIFTY','MIDCPNIFTY'].includes(symbol)||!bounds||
  bounds.end-bounds.start>31*86400000)return {status:'INVALID_REQUEST',coverageCertified:false};
 if(gapRepairActive||globalSyncStatus.isSyncing)return {status:'BUSY',coverageCertified:false};
 const token=process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN;
 if(!token)return {status:'UNAVAILABLE',coverageCertified:false};
 gapRepairActive=true;
 try{
  const db=dbEngine.getRawDatabase();
  const before=inspectInterior15mGaps(readNativeBars(db,key,'15minute',from,to));
  const attemptedDays:string[]=[];let returnedBars=0;
  for(const day of before.gapDays.slice(0,3)){
   if(token!==(process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN))break;
   attemptedDays.push(day);
   returnedBars+=(await fetchUpstoxHistoricalCandles(symbol,day,day,'15minute')).length;
  }
  const after=inspectInterior15mGaps(readNativeBars(db,key,'15minute',from,to));
  return {status:'REVIEWED',before,after,attemptedDays,returnedBars,coverageCertified:false};
 }catch{return {status:'UNAVAILABLE',coverageCertified:false};}
 finally{gapRepairActive=false;}
}
