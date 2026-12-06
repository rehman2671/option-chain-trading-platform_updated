/**
 * Live Broker Data Provider (Upstox API v2)
 * Supports real Upstox quotes, option chain API, user profile, funds/margin, positions, and order placement
 */

import {
  IMarketDataProvider,
  DataProviderMode,
  ProviderHealthStatus,
  UnderlyingQuote,
  OptionContractQuote
} from './types.js';
import { PracticeModeProvider } from './PracticeModeProvider.js';
import {exactCivilDate,nativeTradeTimestamp,parseNativeOptionChain} from './nativeMarketDataValidation.js';
import {validNativeGreekScope,parseNativeGreekObservation,type NativeGreekScope,type NativeGreekBatch} from '../../release/nativeGreekObservation.js';
import {brokerNumber} from '../../release/brokerAccountRiskEvidence.js';
import type { BrokerRiskSnapshot } from '../ema15m/brokerRiskGate.js';
import { parseBrokerRiskResponse } from '../../release/brokerAccountRiskEvidence.js';
import {underlyingKeys,validListedOptionRequest,verifyExactListedOption,type ListedOptionRequest,type ListedOptionEvidence} from '../../release/exactListedOptionEvidence.js';
import {assessBrokerCapitalReleaseReview,type ReleaseReview} from '../../release/brokerCapitalReleaseReview.js';
import {buildBoundBrokerEntryEvidence,validBrokerEntryIdentity,type BoundBrokerEntryEvidence,type BrokerEntryIdentity} from '../../release/boundBrokerEntryEvidence.js';
import { reconcileOrderEvidence, validOrderIntent, type OrderEvidence, type OrderIntentEvidence } from '../../release/brokerOrderReconciliationEvidence.js';
import {parseStrictQuoteSnapshotTime} from '../ema15m/adaptiveSellableOptionDepthReadOnly.js';
import {resolveUniqueBrokerNetPosition}
  from '../ema15m/adaptiveUniqueBrokerPositionEvidence.js';
import {
  guardExactBrokerGttGet,guardFullBrokerGttList,
  guardFullBrokerOrderBook,guardExactBrokerOrderTrades,
  guardFullBrokerPositionRows
} from '../ema15m/adaptiveUpstoxNativeReadCardinalityGuard.js';

export const COMMODITY_SYMBOLS = new Set(['GOLD', 'CRUDEOIL', 'SILVER', 'NATURALGAS', 'COPPER']);

export class UpstoxProvider implements IMarketDataProvider {
  private accessToken: string = '';
  private apiKey: string = '';
  private isConnected: boolean = false;
  private statusMessage: string = 'Initializing Upstox API v2...';
  private userName: string = '';
  private userId: string = '';
  // Monotonic local credential lifecycle marker for read-only F&O history.
  // Never expose a credential or token hash. Starts/finishes of connect()
  // invalidate any in-flight historical page sequence.
  private historicalFoAuthEpoch: number = 0;
  private practiceFallback: PracticeModeProvider = new PracticeModeProvider();

  private symbolInstrumentKeyMap: Record<string, string> = {
    'NIFTY': 'NSE_INDEX|Nifty 50',
    'BANKNIFTY': 'NSE_INDEX|Nifty Bank',
    'SENSEX': 'BSE_INDEX|SENSEX',
    'FINNIFTY': 'NSE_INDEX|NIFTY FIN SERVICE',
    'MIDCPNIFTY': 'NSE_INDEX|NIFTY MID SELECT',
    'RELIANCE': 'NSE_EQ|INE002A01018',
    'TCS': 'NSE_EQ|INE467B01029',
    'HDFCBANK': 'NSE_EQ|INE040A01034',
    'TATAMOTORS': 'NSE_EQ|INE155A01022',
    'INFY': 'NSE_EQ|INE009A01021',
    'SBIN': 'NSE_EQ|INE062A01020',
    'ICICIBANK': 'NSE_EQ|INE090A01021'
  };

  public isUpstoxLiveConnected(): boolean {
    return this.isConnected && !!this.accessToken;
  }

  public getLiveConnectionStatus(): { isConnected: boolean; message: string; userId?: string; userName?: string } {
    return {
      isConnected: this.isConnected && !!this.accessToken,
      message: this.statusMessage,
      userId: this.userId,
      userName: this.userName
    };
  }

  public getHistoricalFoAuthEpoch(): number {
    return this.historicalFoAuthEpoch;
  }

  /** Local authentication lifecycle generation shared by read-only FO/GTT
   * audits. A changing value invalidates cross-endpoint evidence. */
  public getBrokerAuthEpoch(): number {
    return this.historicalFoAuthEpoch;
  }

  /**
   * Native NRML/GTT read-only HTTP identity fence.
   * Captured bearer token is never logged. Any account, credential or
   * local generation change while a GET is in flight invalidates it.
   * The generation is local and NOT independent broker authentication.
   */
  private captureRiskReadIdentity():
    {authEpoch:number;accountId:string;bearerToken:string}|null{
    if(!this.isConnected||!this.accessToken||!this.userId||
       !Number.isSafeInteger(this.historicalFoAuthEpoch)||
       this.historicalFoAuthEpoch<1)return null;
    return {authEpoch:this.historicalFoAuthEpoch,accountId:this.userId,
      bearerToken:this.accessToken};
  }
  private currentRiskReadIdentity(
    s:{authEpoch:number;accountId:string;bearerToken:string}
  ):boolean{
    return this.isConnected&&!!this.accessToken&&
      this.historicalFoAuthEpoch===s.authEpoch&&
      this.userId===s.accountId&&this.accessToken===s.bearerToken;
  }

  public getProviderMode(): DataProviderMode {
    return 'LIVE';
  }

  public async connect(): Promise<ProviderHealthStatus> {
    const epoch=++this.historicalFoAuthEpoch;
    // Immediately revoke previous identity. A slow prior connect may never
    // restore an older account/token after a newer connection attempt.
    this.isConnected=false;this.userId='';this.userName='';
    this.apiKey=process.env.UPSTOX_API_KEY||'';
    const token=process.env.UPSTOX_ACCESS_TOKEN||process.env.UPSTOX_TOKEN||'';
    this.accessToken=token;
    const result=():ProviderHealthStatus=>({mode:'LIVE',connected:this.isConnected,message:this.statusMessage,
      subSources:{upstoxBroker:{connected:this.isConnected,message:this.statusMessage}}});
    this.statusMessage='Upstox profile verification pending';
    try{
      await this.practiceFallback.connect();
      if(this.historicalFoAuthEpoch!==epoch||this.accessToken!==token)return result();
      if(!token){this.statusMessage='Upstox token unavailable; modeled fallback only';return result();}
      const res=await fetch('https://api.upstox.com/v2/user/profile',{
        signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      if(this.historicalFoAuthEpoch!==epoch||this.accessToken!==token)return result();
      if(!res.ok){this.statusMessage='Upstox profile unavailable (HTTP '+res.status+')';return result();}
      const json:any=await res.json();
      if(this.historicalFoAuthEpoch!==epoch||this.accessToken!==token)return result();
      if(json?.status!=='success'||typeof json.data?.user_id!=='string'||!json.data.user_id.trim()){
        this.statusMessage='Upstox profile identity not verified';return result();
      }
      this.userId=json.data.user_id;this.userName=typeof json.data.user_name==='string'?json.data.user_name:this.userId;
      this.isConnected=true;this.statusMessage='Upstox profile authenticated';
      return result();
    }catch{
      if(this.historicalFoAuthEpoch===epoch&&this.accessToken===token){
        this.isConnected=false;this.statusMessage='Upstox profile verification unavailable';
      }
      return result();
    }finally{
      if(this.historicalFoAuthEpoch===epoch&&this.accessToken===token)this.historicalFoAuthEpoch++;
    }
  }

  public async getUnderlyingQuotes(symbols: string[]): Promise<Map<string, UnderlyingQuote>> {
    const resultMap = new Map<string, UnderlyingQuote>();

    // If Upstox isn't authenticated, use calibrated Practice feed
    const session=this.captureRiskReadIdentity();
    if (!session) {
      return this.practiceFallback.getUnderlyingQuotes(symbols);
    }

    // Separate symbols into equity/indices (supported by Upstox market-quote) and commodities
    const equitySymbols = [...new Set(symbols.filter(s => !COMMODITY_SYMBOLS.has(s)&&Object.hasOwn(this.symbolInstrumentKeyMap,s)))];

    if (equitySymbols.length > 0) {
      try {
        const upstoxKeys = equitySymbols.map(s => this.symbolInstrumentKeyMap[s] || `NSE_EQ|${s}`);
        const symbolParam = encodeURIComponent(upstoxKeys.join(','));
        // Upstox v2 accepts instrument_key parameter for market quote quotes
        const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${symbolParam}`;

        const res = await fetch(url, {
          signal: AbortSignal.timeout(5000),
          headers: {
            'Authorization': `Bearer ${session.bearerToken}`,
            'Accept': 'application/json'
          }
        });

        if (res.ok && this.currentRiskReadIdentity(session)) {
          const json: any = await res.json();
          const quotesData = json?.status==='success'&&this.currentRiskReadIdentity(session)?json.data||{}:{};

          for (const sym of equitySymbols) {
            const upstoxKey = this.symbolInstrumentKeyMap[sym] || `NSE_EQ|${sym}`;
            const keyWithColon = upstoxKey.replace('|', ':');
            const altSensexKeys = sym === 'SENSEX' || sym === 'BSESENSEX'
              ? ['BSE_INDEX|SENSEX', 'BSE_INDEX:SENSEX', 'BSE_INDEX|Sensex', 'BSE_INDEX:Sensex', 'BSE_INDEX|BSE SENSEX', 'BSE_INDEX:BSE SENSEX', 'SENSEX', 'Sensex']
              : [];

            let quote = quotesData[upstoxKey] || quotesData[keyWithColon];
            if (!quote && altSensexKeys.length > 0) {
              for (const k of altSensexKeys) {
                if (quotesData[k]) {
                  quote = quotesData[k];
                  break;
                }
              }
            }

            if (quote && (!quote.instrument_token || quote.instrument_token===upstoxKey) && typeof quote.last_price === 'number' && Number.isFinite(quote.last_price) && quote.last_price > 0) {
              resultMap.set(sym, {
                symbol: sym,
                spot: quote.last_price,
                prevClose: typeof quote.ohlc?.close==='number'&&Number.isFinite(quote.ohlc.close)&&quote.ohlc.close>0?quote.ohlc.close:quote.last_price,
                volume: Number.isSafeInteger(quote.volume)&&quote.volume>=0?quote.volume:0,
                available: true,
                timestamp: new Date().toISOString(),
                source: 'UPSTOX_LIVE',
                exchangeTimestamp: nativeTradeTimestamp(quote.last_trade_time,Date.now())
              });
            }
          }
        } else {
          console.warn(`[UPSTOX PROVIDER] Batch market quotes HTTP ${res.status}: falling back to calibrated feed`);
        }
      } catch (err: any) {
        console.warn('[UPSTOX PROVIDER] getUnderlyingQuotes warning:', err.message || err);
      }
    }

    if(!this.currentRiskReadIdentity(session))resultMap.clear();
    // Fill missing symbols (including commodities and any unreturned symbols) from calibrated fallback
    const missingSymbols = symbols.filter(s => !resultMap.has(s) || !resultMap.get(s)?.available || (resultMap.get(s)?.spot || 0) <= 0);
    if (missingSymbols.length > 0) {
      const fallbackQuotes = await this.practiceFallback.getUnderlyingQuotes(missingSymbols);
      for (const sym of missingSymbols) {
        const fb = fallbackQuotes.get(sym);
        if (fb) {
          resultMap.set(sym, fb);
        }
      }
    }

    if(!this.currentRiskReadIdentity(session))return this.practiceFallback.getUnderlyingQuotes(symbols);
    return resultMap;
  }

  public async getOptionChainQuotes(
    symbol: string,
    expiry: string,
    strikes: number[]
  ): Promise<Map<string, { ce: OptionContractQuote; pe: OptionContractQuote }>> {
    const empty=()=>new Map<string,{ce:OptionContractQuote;pe:OptionContractQuote}>();
    if(!exactCivilDate(expiry)||!Array.isArray(strikes)||strikes.some(x=>!Number.isFinite(x)||x<=0))return empty();
    const session=this.captureRiskReadIdentity();
    const instKey=this.symbolInstrumentKeyMap[symbol];
    if(!session||!instKey||COMMODITY_SYMBOLS.has(symbol))return this.practiceFallback.getOptionChainQuotes(symbol,expiry,strikes);
    try{
      const res=await fetch('https://api.upstox.com/v2/option/chain?instrument_key='+encodeURIComponent(instKey)+'&expiry_date='+encodeURIComponent(expiry),{
        signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+session.bearerToken,Accept:'application/json'}});
      if(res.ok&&this.currentRiskReadIdentity(session)){
        const raw=await res.json();
        if(this.currentRiskReadIdentity(session)){
          const result=parseNativeOptionChain(raw,instKey,expiry,strikes,Date.now());
          if(result.size>0)return result;
        }
      }
    }catch{}
    // Never replace a requested expiry with another live contract. Fallback
    // is explicitly modeled by PracticeModeProvider and has no live authority.
    return this.practiceFallback.getOptionChainQuotes(symbol,expiry,strikes);
  }

  public async getAvailableMargin(): Promise<{ available: number; source: 'LIVE' | 'PRACTICE' }> {
    const session=this.captureRiskReadIdentity();
    if(!session)return {available:1000000,source:'PRACTICE'};
    try{
      const res=await fetch('https://api.upstox.com/v2/user/get-funds-and-margin',{
        signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+session.bearerToken,Accept:'application/json'}});
      if(res.ok&&this.currentRiskReadIdentity(session)){
        const raw:any=await res.json();
        const value=brokerNumber(raw?.data?.equity?.available_margin);
        if(this.currentRiskReadIdentity(session)&&raw?.status==='success'&&value!==null&&value>=0)return {available:value,source:'LIVE'};
      }
    }catch{}
    return {available:1000000,source:'PRACTICE'};
  }

  /**
   * Strict account snapshot for REAL EMA BUY gating. Unlike UI margin helpers,
   * this method NEVER substitutes practice funds or an empty portfolio on error.
   */
  public async getEmaBrokerRiskSnapshot(
    instrumentKey: string, quantity: number, product: 'MIS' | 'NRML'
  ): Promise<BrokerRiskSnapshot | null> {
    const session=this.captureRiskReadIdentity();
    if (!session || !/^(NSE_FO|BSE_FO)\|[0-9]+$/.test(instrumentKey) ||
        !Number.isSafeInteger(quantity) || quantity<=0 || !['MIS','NRML'].includes(product)) return null;
    const startedAt=Date.now();
    const headers={Authorization:'Bearer '+session.bearerToken,Accept:'application/json'};
    const signal=AbortSignal.timeout(12000);
    try {
      const [fundsRes,marginRes,positionsRes]=await Promise.all([
        fetch('https://api.upstox.com/v2/user/get-funds-and-margin',{headers,signal}),
        fetch('https://api.upstox.com/v2/charges/margin',{
          method:'POST',headers:{...headers,'Content-Type':'application/json'},signal,
          body:JSON.stringify({instruments:[{instrument_key:instrumentKey,quantity,
            transaction_type:'BUY',product:product==='MIS'?'I':'D'}]})
        }),
        fetch('https://api.upstox.com/v2/portfolio/short-term-positions',{headers,signal})
      ]);
      if(!fundsRes.ok||!marginRes.ok||!positionsRes.ok||!this.currentRiskReadIdentity(session))return null;
      const [funds,margin,portfolio]=await Promise.all([fundsRes.json(),marginRes.json(),positionsRes.json()]);
      if(!this.currentRiskReadIdentity(session))return null;
      return parseBrokerRiskResponse(funds,margin,portfolio,startedAt,Date.now());
    } catch {
      console.warn('[EMA BROKER RISK] Verified broker account evidence unavailable');
      return null;
    }
  }

  /** Native non-dispatch risk evidence. No practice fallback, credentials in
   * output, or claim of independent account completeness. Caller must bind
   * the authenticated platform owner to the expected broker account. */
  public async getBoundBrokerEntryEvidence(expected:BrokerEntryIdentity):Promise<BoundBrokerEntryEvidence|null>{
    if(!validBrokerEntryIdentity(expected))return null;
    const frozen={...expected};
    const session=this.captureRiskReadIdentity();
    if(!session||frozen.accountId!==session.accountId||frozen.authEpoch!==session.authEpoch)return null;
    const startedAt=Date.now();
    const headers={Authorization:'Bearer '+session.bearerToken,Accept:'application/json'};
    const signal=AbortSignal.timeout(12000);
    try{
      const [fundsRes,marginRes,positionsRes]=await Promise.all([
        fetch('https://api.upstox.com/v2/user/get-funds-and-margin',{headers,signal}),
        fetch('https://api.upstox.com/v2/charges/margin',{method:'POST',headers:{...headers,'Content-Type':'application/json'},signal,
          body:JSON.stringify({instruments:[{instrument_key:frozen.instrumentKey,quantity:frozen.quantity,transaction_type:'BUY',product:frozen.product}]})}),
        fetch('https://api.upstox.com/v2/portfolio/short-term-positions',{headers,signal})
      ]);
      if(!fundsRes.ok||!marginRes.ok||!positionsRes.ok||!this.currentRiskReadIdentity(session))return null;
      const [funds,margin,portfolio]=await Promise.all([fundsRes.json(),marginRes.json(),positionsRes.json()]);
      if(!this.currentRiskReadIdentity(session))return null;
      return buildBoundBrokerEntryEvidence(frozen,funds,margin,portfolio,startedAt,Date.now());
    }catch{return null;}
  }

  /**
   * Fail-closed exchange quantity lookup for EMA real SELL. This is intentionally
   * NOT the UI's getPositions() method, which returns [] on transport errors.
   */
  public async getVerifiedLivePositionQuantity(
    instrumentKey: string, product: 'MIS' | 'NRML'
  ): Promise<number | null> {
    const session=this.captureRiskReadIdentity();
    if(!session||!instrumentKey)return null;
    try {
      const res = await fetch('https://api.upstox.com/v2/portfolio/short-term-positions', {
        signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      const positions=guardFullBrokerPositionRows(json?.data);
      if (json?.status !== 'success' || !positions) return null;
      // Phase119: consume the same validated/normalized native rows,
      // including the official Upstox 'quantity' -> net_quantity alias.
      // Never fall back to the original unvalidated JSON account list.
      const result = resolveUniqueBrokerNetPosition(positions,instrumentKey,product);
      return result.verified ? result.netQuantity : null;
    } catch (err: any) {
      console.warn('[EMA BROKER] Read-only verified position lookup unavailable');
      return null;
    }
  }

  /**
   * Phase91: broker-authoritative position rows for NRML safety review.
   * Unlike the UI's getPositions(), a disconnection/HTTP error returns
   * null, NEVER an empty list that might be misread as no exposure.
   * Read-only: no broker order or GTT modifications.
   */
  public async getVerifiedNrmlPositionRows(): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if(!session)return null;
    try {
      const res = await fetch('https://api.upstox.com/v2/portfolio/short-term-positions', {
        signal:AbortSignal.timeout(12_000), headers: {
          'Authorization': 'Bearer ' + session.bearerToken,
          'Accept': 'application/json'
        }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return json?.status === 'success'
        ? guardFullBrokerPositionRows(json?.data) : null;
    } catch {
      return null;
    }
  }

  public async getPositions(): Promise<any> {
    if (!this.isConnected || !this.accessToken) return [];

    try {
      const res = await fetch('https://api.upstox.com/v2/portfolio/short-term-positions', {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (res.ok) {
        const json: any = await res.json();
        return json.data || [];
      }
    } catch (err: any) {
      console.error('[UPSTOX PROVIDER] Read-only positions unavailable');
    }
    return [];
  }

  public async placeOrder(params: any): Promise<any> {
    // A staging demo must NEVER promote a direct provider call into a live
    // Upstox POST, even if credentials are injected after server startup.
    if((process.env.PAPER_STAGING_MODE==='1'||process.env.PAPER_RC_LOCKED==='1'))
      throw new Error('PAPER_STAGING_BROKER_ORDER_DISABLED');
    // Automated tests must use an injected fake broker. Never reach real Upstox orders.
    if (process.env.NODE_ENV === 'test') {
      throw new Error('REAL_UPSTOX_ORDER_DISABLED_IN_TEST');
    }
    const session=this.captureRiskReadIdentity();
    if(!session)throw Error('BROKER_ORDER_IDENTITY_UNAVAILABLE');
    if(params?.expectedBrokerIdentity!==undefined){
      const expected=params.expectedBrokerIdentity;
      if(!expected||expected.accountId!==session.accountId||expected.authEpoch!==session.authEpoch)
        throw Error('BROKER_ORDER_IDENTITY_CHANGED_BEFORE_DISPATCH');
    }

    try {
      const body = {
        quantity: params.quantity,
        product: params.product === 'MIS' ? 'I' : 'D',
        validity: 'DAY',
        price: params.price || 0,
        tag: params.tag || 'delta_chain',
        instrument_token: params.instrumentToken || params.tradingsymbol || params.symbol,
        order_type: params.orderType || 'MARKET',
        transaction_type: params.transactionType || params.action || 'BUY',
        disclosed_quantity: 0,
        trigger_price: 0,
        is_amo: false
      };

      const res = await fetch('https://api.upstox.com/v2/order/place', {
        method: 'POST',
        signal:AbortSignal.timeout(12000),redirect:'error',
        headers: {
          'Authorization': `Bearer ${session.bearerToken}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify(body)
      });

      const json: any = await res.json();
      // A rotated identity or unexpected HTTP status after POST is UNKNOWN.
      // Do not interpret a response from the previous session as a new fill.
      if(!this.currentRiskReadIdentity(session))throw Error('BROKER_SESSION_CHANGED_ORDER_OUTCOME_UNKNOWN');
      if (res.ok&&json.status === 'success') {
        return json.data;
      } else {
        const err: any = new Error('BROKER_ORDER_RESPONSE_NOT_CONFIRMED');
        // Only an explicit broker-side terminal error is evidence of rejection.
        // Timeouts, rate limits and unexpected gateway failures have UNKNOWN outcome.
        err.isBrokerRejection = res.status >= 400 && res.status < 500 &&
          ![408, 409, 425, 429].includes(res.status) &&
          Array.isArray(json.errors) && json.errors.length > 0;
        err.httpStatus = res.status;
        throw err;
      }
    } catch (err: any) {
      console.error('[UPSTOX PROVIDER] Order acknowledgement unconfirmed or rejected.');
      throw err;
    }
  }

  /** Read-only exact option identity under the same pinned broker account.
   * No nearest-expiry substitution or practice fallback. */
  /** Account-pinned native Greek observation. Untimed and unit-unverified:
   * deliberately not a GreekMark or an executable-risk input. */
  public async getNativeGreekObservation(scope:NativeGreekScope):Promise<NativeGreekBatch|null>{
    if(!validNativeGreekScope(scope))return null;
    const frozen={...scope,instrumentKeys:[...scope.instrumentKeys]};
    const session=this.captureRiskReadIdentity();
    if(!session||session.accountId!==frozen.accountId||session.authEpoch!==frozen.authEpoch)return null;
    const start=Date.now();
    try{
      const res=await fetch('https://api.upstox.com/v3/market-quote/option-greek?instrument_key='+encodeURIComponent(frozen.instrumentKeys.join(',')),{
        headers:{Authorization:'Bearer '+session.bearerToken,Accept:'application/json'},
        signal:AbortSignal.timeout(12000),redirect:'error'});
      if(!res.ok||!this.currentRiskReadIdentity(session))return null;
      const raw=await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return parseNativeGreekObservation(frozen,raw,start,Date.now());
    }catch{return null;}
  }

  public async getExactListedOptionEvidence(request:ListedOptionRequest):Promise<ListedOptionEvidence|null>{
    if(!validListedOptionRequest(request))return null;
    const frozen={...request,identity:{...request.identity}};
    const session=this.captureRiskReadIdentity();
    if(!session||session.accountId!==frozen.identity.accountId||session.authEpoch!==frozen.identity.authEpoch)return null;
    const start=Date.now();
    try{
      const res=await fetch('https://api.upstox.com/v2/option/contract?instrument_key='+encodeURIComponent(underlyingKeys[frozen.underlying]),{
        headers:{Authorization:'Bearer '+session.bearerToken,Accept:'application/json'},signal:AbortSignal.timeout(5000)});
      if(!res.ok)return null;
      const data=await res.json();
      if(data?.status!=='success'||!this.currentRiskReadIdentity(session))return null;
      return verifyExactListedOption(frozen,data.data,start,Date.now());
    }catch{return null;}
  }

  /** Listed, exchange-authoritative option contracts for one underlying.
   * Live EMA entry must never use a formatted trading symbol as instrument_key.
   */
  public async getOptionContracts(underlyingKey: string): Promise<any[]> {
    const session=this.captureRiskReadIdentity();
    if (!session || typeof underlyingKey!=='string'||underlyingKey.length>128) {
      throw new Error('UPSTOX_CONTRACT_LOOKUP_DISCONNECTED');
    }
    const url = `https://api.upstox.com/v2/option/contract?instrument_key=${encodeURIComponent(underlyingKey)}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5000),redirect:'error',
      headers: { 'Authorization': `Bearer ${session.bearerToken}`, 'Accept': 'application/json' }
    });
    if (!res.ok) throw new Error(`UPSTOX_CONTRACT_LOOKUP_HTTP_${res.status}`);
    const json: any = await res.json();
    if (!this.currentRiskReadIdentity(session)||json?.status !== 'success' || !Array.isArray(json?.data)||json.data.length>20000) {
      throw new Error('UPSTOX_CONTRACT_LOOKUP_INVALID_RESPONSE');
    }
    return json.data;
  }

  /**
   * Research-only broker option-chain snapshot for a verified listed expiry.
   * This is a GET; it cannot place, modify or cancel any Upstox order.
   * WARNING: API chain does not include a verified exchange snapshot age.
   */
  public async getAdaptiveOptionChain(underlyingKey: string, expiryDate: string): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if (!session || !exactCivilDate(expiryDate)) return null;
    const permittedKeys = new Set([
      'NSE_INDEX|Nifty 50', 'NSE_INDEX|Nifty Bank', 'BSE_INDEX|SENSEX'
    ]);
    if (!permittedKeys.has(underlyingKey)) return null;
    try {
      const url = 'https://api.upstox.com/v2/option/chain?instrument_key=' +
        encodeURIComponent(underlyingKey) + '&expiry_date=' + encodeURIComponent(expiryDate);
      const res = await fetch(url, {
        headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),redirect:'error'
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      return this.currentRiskReadIdentity(session)&&json?.status === 'success' && Array.isArray(json?.data)&&json.data.length<=20000 ? json.data : null;
    } catch (err: any) {
      console.warn('[EMA ADAPTIVE] Read-only option-chain snapshot unavailable.');
      return null;
    }
  }

  /**
   * Adapter-declared Upstox D5 option depth + LTP, NOT a native stop ACK,
   * protected exchange order or guaranteed executable best-bid volume.
   */
  public async getLiveOptionQuote(instrumentKey: string): Promise<{
    price:number;exchangeTimestamp:string;instrumentKey:string;
    source:'UPSTOX_FULL_MARKET_QUOTE_V3_LTP';
    bookSource:'UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5';
    snapshotTimestamp:string;
    bestBidPrice:number;bestBidQuantity:number;
    bestAskPrice:number;bestAskQuantity:number;
  } | null> {
    const session=this.captureRiskReadIdentity();
    if (!session || !/^(?:NSE_FO|BSE_FO)\|[A-Za-z0-9_-]{1,240}$/.test(instrumentKey))
      return null;
    try {
      const url = 'https://api.upstox.com/v3/market-quote/quotes?instrument_key=' +
        encodeURIComponent(instrumentKey);
      const res = await fetch(url, {
        signal:AbortSignal.timeout(12_000),redirect:'error',
        headers: { 'Authorization': 'Bearer ' + session.bearerToken, 'Accept': 'application/json' }
      });
      if (!res.ok) return null;
      const payload: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      if (payload?.status !== 'success' || !payload?.data ||
          typeof payload.data!=='object'||Array.isArray(payload.data))
        return null;
      const quotes: any[] = Object.values(payload.data);
      // Duplicate matching instrument rows in the response are ambiguous.
      const matching=quotes.filter(q=>q?.instrument_token===instrumentKey);
      if(matching.length!==1)return null;
      const quote=matching[0];
      const price=quote?.last_price;
      const timestamp=Number(quote?.last_trade_time);
      const now=Date.now();
      if(typeof price!=='number'||!Number.isFinite(price)||price<=0||
         !Number.isSafeInteger(timestamp)||timestamp<946684800000||
         timestamp>=4102444800000||
         timestamp>now+5000||now-timestamp>30000)return null;
      // Full quote V3: timestamp is the quote SNAPSHOT, unlike
      // last_trade_time (which is the most recent executed trade).
      const snapshot=parseStrictQuoteSnapshotTime(quote?.timestamp);
      if(snapshot===null||snapshot>now+3000||now-snapshot>10_000||
         timestamp>snapshot+2000)return null;
      const bids=quote?.depth?.buy,asks=quote?.depth?.sell;
      if(!Array.isArray(bids)||!Array.isArray(asks)||
         bids.length<1||asks.length<1||bids.length>5||asks.length>5)
        return null;
      const bestBid=bids[0],bestAsk=asks[0];
      if(typeof bestBid?.price!=='number'||
         typeof bestAsk?.price!=='number'||
         !Number.isFinite(bestBid.price)||
         !Number.isFinite(bestAsk.price)||
         bestBid.price<=0||bestAsk.price<=0||
         bestBid.price>bestAsk.price||
         typeof bestBid.quantity!=='number'||
         typeof bestAsk.quantity!=='number'||
         !Number.isSafeInteger(bestBid.quantity)||
         !Number.isSafeInteger(bestAsk.quantity)||
         bestBid.quantity<=0||bestAsk.quantity<=0)return null;
      if(!this.currentRiskReadIdentity(session))return null;
      return {price,exchangeTimestamp:new Date(timestamp).toISOString(),
        instrumentKey,source:'UPSTOX_FULL_MARKET_QUOTE_V3_LTP',
        bookSource:'UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5',
        snapshotTimestamp:new Date(snapshot).toISOString(),
        bestBidPrice:bestBid.price,bestBidQuantity:bestBid.quantity,
        bestAskPrice:bestAsk.price,bestAskQuantity:bestAsk.quantity};
    } catch {
      console.warn('[UPSTOX] Exact live option last-trade quote unavailable');
      return null;
    }
  }

  /**
   * Authoritative CURRENT-DAY broker order book; returns null on any error.
   * Never interpret transport failure as an empty exchange order book.
   */
  /** Broker ACTIVE GTT rules are separate from normal exchange orders.
   * Null means unavailable/ambiguous: real MARKET SELL must fail closed.
   */
  public async getGttOrders(): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if(!session)return null;
    try {
      const res = await fetch('https://api.upstox.com/v3/order/gtt', {
        signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return json?.status === 'success'
        ? guardFullBrokerGttList(json?.data) : null;
    } catch (err: any) {
      console.warn('[UPSTOX] Read-only GTT order state unavailable');
      return null;
    }
  }

  /** Phase92: broker-native GTT details by its exact ID (read-only).
   * This API cannot retrieve completed GTTs. Null is UNKNOWN, not absent.
   */
  public async getGttOrderDetails(gttId: string): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if (!session ||
        !/^GTT-[A-Za-z0-9-]{1,240}$/.test(gttId)) return null;
    try {
      const url = 'https://api.upstox.com/v3/order/gtt?gtt_order_id=' +
        encodeURIComponent(gttId);
      const res = await fetch(url, {
        signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return json?.status === 'success'
        ? guardExactBrokerGttGet(json?.data,gttId) : null;
    } catch { return null; }
  }

  /** Phase92: read exact generated child exchange order details, never write.
   * Null on API error or missing order; never fabricate an ACK or fill.
   */
  public async getOrderDetails(orderId: string): Promise<any | null> {
    const session=this.captureRiskReadIdentity();
    if (!session ||
        !/^[A-Za-z0-9-]{1,128}$/.test(orderId)) return null;
    try {
      const url = 'https://api.upstox.com/v2/order/details?order_id=' +
        encodeURIComponent(orderId);
      const res = await fetch(url, {
        signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      // A syntactically valid HTTP 200 with data:{} is NOT a native
      // order ACK. Validate the exact requested order before exposing
      // the record to read-only GTT child/SELL reconciliation.
      const row: any = json?.data;
      return json?.status === 'success' && row &&
        !Array.isArray(row) && typeof row === 'object' &&
        row.order_id === orderId &&
        typeof row.instrument_token === 'string' &&
        row.instrument_token.length > 0 &&
        ['I', 'D', 'CO', 'MTF'].includes(row.product) &&
        ['BUY', 'SELL'].includes(row.transaction_type) &&
        ['MARKET', 'LIMIT', 'SL', 'SL-M'].includes(row.order_type) &&
        typeof row.status === 'string' && row.status.length > 0 &&
        Number.isSafeInteger(row.quantity) && row.quantity > 0 &&
        Number.isSafeInteger(row.filled_quantity) &&
        row.filled_quantity >= 0 &&
        Number.isSafeInteger(row.pending_quantity) &&
        row.pending_quantity >= 0 &&
        row.filled_quantity + row.pending_quantity <= row.quantity
        ? row : null;
    } catch { return null; }
  }

  public async getOrderBook(): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if(!session)return null;
    try {
      const res = await fetch('https://api.upstox.com/v2/order/retrieve-all', {
        signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' }
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return json?.status === 'success'
        ? guardFullBrokerOrderBook(json?.data) : null;
    } catch (err: any) {
      console.warn('[UPSTOX] Read-only order book unavailable');
      return null;
    }
  }

  /**
   * Phase104: full-account F&O trade HISTORY by date range and page.
   * Distinct from the current-day order book. F&O history does not give
   * authenticated order_id/instrument_token linkage for a specific option;
   * the read-only validator must match trade ID + option contract fields.
   * No broker order or local DB changes.
   */
  public async getHistoricalFoTradesPage(
    startDate:string,endDate:string,pageNumber:number,pageSize:number
  ):Promise<unknown|null>{
    const session=this.captureRiskReadIdentity();
    const date=/^\d{4}-\d{2}-\d{2}$/;
    if(!session||
       !date.test(startDate)||!date.test(endDate)||
       !Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>20||
       !Number.isSafeInteger(pageSize)||pageSize!==1000)
      return null;
    try{
      const params=new URLSearchParams({
        segment:'FO',start_date:startDate,end_date:endDate,
        page_number:String(pageNumber),page_size:String(pageSize)
      });
      const res=await fetch(
        'https://api.upstox.com/v2/charges/historical-trades?'+params.toString(),
        {signal:AbortSignal.timeout(12_000), headers:{Authorization:'Bearer '+session.bearerToken,
          Accept:'application/json'}}
      );
      if(!res.ok)return null;
      const payload:unknown=await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      if(!payload||typeof payload!=='object'||Array.isArray(payload))
        return null;
      const reply=payload as Record<string,unknown>;
      return reply.status==='success'&&Array.isArray(reply.data)&&
        reply.meta_data&&typeof reply.meta_data==='object'
        ?payload:null;
    }catch{return null;}
  }

  /** Individual broker-reported current-day order executions.
   * Refuse malformed IDs and unavailable sources; NEVER coerce to [].
   * A broker trade ID/order ID is sensitive and must not enter logs.
   */
  public async getOrderTrades(orderId: string): Promise<any[] | null> {
    const session=this.captureRiskReadIdentity();
    if (!session ||
        !/^[A-Za-z0-9-]{1,128}$/.test(orderId)) return null;
    try {
      const res = await fetch(
        'https://api.upstox.com/v2/order/trades?order_id=' + encodeURIComponent(orderId),
        { signal:AbortSignal.timeout(12_000), headers: { Authorization: 'Bearer ' + session.bearerToken, Accept: 'application/json' } }
      );
      if (!res.ok) return null;
      const json: any = await res.json();
      if(!this.currentRiskReadIdentity(session))return null;
      return json?.status === 'success'
        ? guardExactBrokerOrderTrades(json?.data,orderId) : null;
    } catch {
      // No order IDs, bearer token, user details or raw broker error in logs.
      console.warn('[UPSTOX] Read-only order trades unavailable');
      return null;
    }
  }

  /** Read-only evidence for a durable, previously submitted intent.
   * Caller must independently authenticate ownership of the persisted intent.
   * No order POST, retry, offset or position closure is authorized.
   */
  public async getBrokerCapitalReleaseReview(expectedAccount:string,expectedEpoch:number,intent:OrderIntentEvidence):Promise<ReleaseReview>{
    const unknown:ReleaseReview={status:'UNKNOWN',reason:'ACCOUNT_SESSION_OR_READS_UNAVAILABLE',capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false};
    const session=this.captureRiskReadIdentity();
    if(!session||session.accountId!==expectedAccount||session.authEpoch!==expectedEpoch||!validOrderIntent(intent))return unknown;
    const frozen={...intent};const startedAt=Date.now();
    try{
      const [detail,trades,positions,orders,gtt]=await Promise.all([this.getOrderDetails(frozen.orderId),this.getOrderTrades(frozen.orderId),
        this.getVerifiedNrmlPositionRows(),this.getOrderBook(),this.getGttOrders()]);
      if(!this.currentRiskReadIdentity(session))return unknown;
      const receivedAt=Date.now();
      return assessBrokerCapitalReleaseReview({accountId:session.accountId,authEpoch:session.authEpoch,intent:frozen,
        startedAt,receivedAt,detail,trades,positions,orders,gtt},expectedAccount,expectedEpoch,receivedAt);
    }catch{return unknown;}
  }

  public async getVerifiedOrderReconciliation(intent: OrderIntentEvidence): Promise<OrderEvidence> {
    const frozen={...intent};
    const unavailable=()=>reconcileOrderEvidence(frozen,null,null);
    if(!validOrderIntent(frozen))return unavailable();
    const session=this.captureRiskReadIdentity();
    if(!session)return unavailable();
    const start=Date.now();
    try {
      const [detail,trades]=await Promise.all([
        this.getOrderDetails(frozen.orderId),this.getOrderTrades(frozen.orderId)
      ]);
      if(!this.currentRiskReadIdentity(session)||Date.now()-start>15000||Date.now()<start)return unavailable();
      return reconcileOrderEvidence(frozen,detail,trades);
    }catch{return unavailable();}
  }

  public async getOrderHistory(orderId: string): Promise<any[]> {
    if (!this.isConnected || !this.accessToken) return [];

    try {
      const res = await fetch(`https://api.upstox.com/v2/order/history?order_id=${encodeURIComponent(orderId)}`, {
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Accept': 'application/json'
        }
      });

      if (res.ok) {
        const json: any = await res.json();
        return Array.isArray(json.data) ? json.data : (json.data ? [json.data] : []);
      }
    } catch (err: any) {
      console.error('[UPSTOX PROVIDER] Read-only order history unavailable');
    }
    return [];
  }

  public async getOrderMargins(orders: Array<{ instrument_key?: string; quantity: number; transaction_type: string; product?: string }>): Promise<any> {
    if (!this.isConnected || !this.accessToken) return null;

    try {
      const instruments = orders.map(o => ({
        instrument_key: o.instrument_key || 'NSE_INDEX|Nifty 50',
        quantity: o.quantity,
        transaction_type: o.transaction_type,
        product: o.product === 'MIS' ? 'I' : 'D'
      }));

      const res = await fetch('https://api.upstox.com/v2/charges/margin', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ instruments })
      });

      if (res.ok) {
        const json: any = await res.json();
        return json.data;
      }
    } catch (err: any) {
      console.error('[UPSTOX PROVIDER] getOrderMargins error:', err.message || err);
    }
    return null;
  }
}

