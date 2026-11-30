/**
 * Historical Option Strategy Backtesting Engine
 * Queries recorded historical ticks & option chains from SQLite (populated by market data feed)
 * and replays trades chronologically without look-ahead bias.
 */

import { BacktestConfig, BacktestResult, BacktestTrade } from '../../types.js';
import { dbEngine } from '../db.js';
import { getOrFetchHistoricalTicks } from './historicalService.js';
import {historicalWindow} from './historicalCandleArchive.js';
import {simulateDepthRoundTrip,type PaperLeg} from './paperDepthFill.js';

const STEP_SIZE_MAP: Record<string, number> = {
  NIFTY: 50,
  BANKNIFTY: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25,
  RELIANCE: 20,
  TCS: 50,
  HDFCBANK: 10
};

/** Legacy UI scenario: one assumed unit per leg, paired adjacent closed
 * underlying observations. No exchange lot, actual fills, margin or costs
 * certified; not a production backtest. Missing legs remain censored. */
export async function runOptionBacktest(config:BacktestConfig):Promise<BacktestResult>{
 const empty=(reason:string,sourceCount=0,censored=0):BacktestResult=>({config,totalTrades:0,winningTrades:0,losingTrades:0,
  winRatePercent:0,totalProfit:0,totalReturnPercent:0,maxDrawdownPercent:0,sharpeRatio:0,profitFactor:0,
  equityCurve:[{date:config?.startDate||'',equity:Number.isFinite(config?.initialCapital)?config.initialCapital:0}],trades:[],
  evidenceStatus:'INSUFFICIENT_DATA',failureReason:reason,sourceCount,censoredIntervals:censored});
 if(!config||!historicalWindow(config.startDate,config.endDate)||!Number.isFinite(config.initialCapital)||config.initialCapital<=0||
   !Number.isFinite(config.slippagePercent)||config.slippagePercent<0||config.slippagePercent>10||
   !Number.isFinite(config.targetProfitPercent)||!Number.isFinite(config.stopLossPercent)||
   config.targetProfitPercent<=0||config.stopLossPercent<=0||!STEP_SIZE_MAP[config.symbol])return empty('Invalid replay configuration or unsupported underlying.');
 if(config.strategyType==='OI_BUILDUP_MOMENTUM')return empty('Historical OI event evidence and momentum rule replay are not established.');
 if(!['LONG_CALL','SHORT_STRADDLE','BULL_CALL_SPREAD','IRON_CONDOR'].includes(config.strategyType))return empty('Unsupported strategy.');
 const ticks=await getOrFetchHistoricalTicks(config.symbol,config.startDate,config.endDate,config.candleInterval);
 if(ticks.length<2)return empty('No eligible native interval archive; synthetic historical prices are not substituted.',ticks.length);
 if(ticks.length>10000)return empty('Replay observation limit exceeded; narrow the range.',ticks.length);
 let db;
 try{db=dbEngine.getRawDatabase();}catch{return empty('Archive unavailable.',ticks.length);}
 const bookQuery=db.prepare(`SELECT bid,ask,bid_qty,ask_qty FROM quant_option_chain_snapshots
   WHERE underlying=? AND expiry=? AND strike=? AND option_type=? AND market_ts=? LIMIT 2`);
 const expiryQuery=db.prepare(`SELECT DISTINCT expiry FROM quant_option_chain_snapshots WHERE underlying=? AND market_ts=? AND expiry>? ORDER BY expiry LIMIT 1`);
 const trades:BacktestTrade[]=[];
 let capital=config.initialCapital,peak=capital,dd=0,censored=0,wins=0,losses=0,grossWin=0,grossLoss=0;
 const equityCurve=[{date:config.startDate,equity:capital}];
 const slippage=Math.ceil(config.slippagePercent*100);
 for(let i=1;i<ticks.length;i++){
  const a=ticks[i-1],b=ticks[i],step=STEP_SIZE_MAP[config.symbol];
  if(Date.parse(a.timestamp)>=Date.parse(b.timestamp)||![a.spotPrice,b.spotPrice].every(x=>Number.isFinite(x)&&x>0)){censored++;continue;}
  const day=new Date(Date.parse(b.timestamp)+330*60000).toISOString().slice(0,10);
  const expiry=(expiryQuery.get(config.symbol,a.timestamp,day) as {expiry:string}|undefined)?.expiry;
  if(!expiry||!/^\d{4}-\d\d-\d\d$/.test(expiry)){censored++;continue;}
  const atm=Math.round(a.spotPrice/step)*step;
  const specs:{action:'BUY'|'SELL';strike:number;type:'CE'|'PE'}[]=
   config.strategyType==='LONG_CALL'?[{action:'BUY',strike:atm,type:'CE'}]:
   config.strategyType==='BULL_CALL_SPREAD'?[{action:'BUY',strike:atm,type:'CE'},{action:'SELL',strike:atm+step,type:'CE'}]:
   config.strategyType==='SHORT_STRADDLE'?[{action:'SELL',strike:atm,type:'CE'},{action:'SELL',strike:atm,type:'PE'}]:
   [{action:'SELL',strike:atm+step,type:'CE'},{action:'BUY',strike:atm+2*step,type:'CE'},{action:'SELL',strike:atm-step,type:'PE'},{action:'BUY',strike:atm-2*step,type:'PE'}];
  const legs:PaperLeg[]=[];
  for(const s of specs){
   const entry=bookQuery.all(config.symbol,expiry,s.strike,s.type,a.timestamp),exit=bookQuery.all(config.symbol,expiry,s.strike,s.type,b.timestamp);
   if(entry.length!==1||exit.length!==1)break;
   legs.push({action:s.action,quantity:1,entry:entry[0] as PaperLeg['entry'],exit:exit[0] as PaperLeg['exit']});
  }
  if(legs.length!==specs.length){censored++;continue;}
  const fill=simulateDepthRoundTrip(legs,slippage,2000);
  if(!fill){censored++;continue;}
  // No capital/margin sizing certification. P&L is one-unit scenario only.
  const pnl=fill.netPaise/100;capital+=pnl;peak=Math.max(peak,capital);dd=Math.max(dd,(peak-capital)/peak*100);
  if(pnl>0){wins++;grossWin+=pnl;}else if(pnl<0){losses++;grossLoss-=pnl;}
  trades.push({tradeId:'TRD-'+i,entryDate:a.timestamp,exitDate:b.timestamp,strategy:config.strategyType,
   underlyingEntry:a.spotPrice,underlyingExit:b.spotPrice,pnl,pnlPercent:0,result:pnl>0?'WIN':'LOSS',
   reason:'One assumed unit per leg; exact stored bid/ask; assumed Rs20 per leg-side; not actual fills.'});
  equityCurve.push({date:b.timestamp,equity:capital});
 }
 if(!trades.length)return empty('Exact paired bid/ask depth unavailable; no modeled replacement fills.',ticks.length,censored);
 return {config,totalTrades:trades.length,winningTrades:wins,losingTrades:losses,winRatePercent:wins/trades.length*100,
  totalProfit:Number((capital-config.initialCapital).toFixed(2)),totalReturnPercent:0,maxDrawdownPercent:dd,sharpeRatio:0,
  profitFactor:grossLoss>0?grossWin/grossLoss:0,equityCurve,trades:trades.reverse(),
  evidenceStatus:'DESCRIPTIVE_UNIT_SCENARIO',failureReason:'One assumed unit per leg, no actual lot/margin, statutory charges, target/stop or strategy-signal validation; censored intervals excluded. Return/Sharpe unavailable.',
  sourceCount:ticks.length,censoredIntervals:censored};
}
