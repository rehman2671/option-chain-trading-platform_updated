import type {OptionChainSnapshot,PaperPosition} from '../../types.js';
import {paperPremium} from './paperManualMutation.js';

const MAX_CACHE_AGE_MS=15000;
const civil=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const isOption=(p:PaperPosition)=>p.strikePrice>0;
export function manualPaperSnapshotExpiry(p:PaperPosition):string|undefined|null{
 // Undefined selects the symbol's normal cache ONLY for legacy spot legs.
 // CURRENT is not a durable option identity and must not follow a rolling expiry.
 if(!Number.isFinite(p.strikePrice)||p.strikePrice<0)return null;
 return isOption(p)?civil(p.expiry)?p.expiry:null:undefined;
}
export type ModeledPaperMark={currentPrice:number;pnl:number;source:'PRACTICE_MODELED'|'UNTIMED_CHAIN_INDICATIVE'|'SPOT_INDICATIVE';autoCloseReason:'Stop Loss Hit'|'Target Hit'|null};
/** A fresh cache receipt is not a fresh exchange quote. Untimed live chain
 * marks can update indicative paper P&L, never trigger automatic settlement.
 * Missing/ambiguous/expired identities and stale caches produce no mutation. */
export function deriveManualPaperMark(p:PaperPosition,snapshot:OptionChainSnapshot|null|undefined,now:number):ModeledPaperMark|null{
 const expiry=manualPaperSnapshotExpiry(p);
 if(expiry===null||!snapshot||snapshot.symbol!==p.symbol||p.status!=='OPEN'||
 !Number.isSafeInteger(now)||now<=0||!paperPremium(p.entryPrice)||p.entryPrice===0||
 !Number.isSafeInteger(p.quantity)||p.quantity<=0||p.quantity>1000000||!['BUY','SELL'].includes(p.action))return null;
 const received=Date.parse(snapshot.timestamp);
 if(!Number.isFinite(received)||received>now||now-received>MAX_CACHE_AGE_MS)return null;
 const practice=snapshot.providerMode==='PRACTICE';
 if(!practice&&snapshot.providerMode!=='LIVE')return null;
 let currentPrice:number,source:ModeledPaperMark['source'];
 if(isOption(p)){
  if(snapshot.selectedExpiry!==expiry||new Date(now+19800000).toISOString().slice(0,10)>expiry!||!['CE','PE'].includes(p.type))return null;
  const rows=snapshot.strikes.filter(r=>r.strikePrice===p.strikePrice);
  if(rows.length!==1)return null;
  const c=p.type==='CE'?rows[0].ce:rows[0].pe;
  if(!c||c.type!==p.type||c.strikePrice!==p.strikePrice||c.available!==true||c.ltpAvailable!==true||!paperPremium(c.ltp)||c.ltp===0||
   (practice?c.quoteSource!=='PRACTICE':c.quoteSource!=='UPSTOX_CHAIN_UNTIMED'||snapshot.isBrokerConnected!==true))return null;
  currentPrice=c.ltp;source=practice?'PRACTICE_MODELED':'UNTIMED_CHAIN_INDICATIVE';
 }else{
  if(!paperPremium(snapshot.spotPrice)||snapshot.spotPrice===0||(!practice&&(snapshot.isSpotLive!==true||snapshot.isBrokerConnected!==true)))return null;
  currentPrice=snapshot.spotPrice;source=practice?'PRACTICE_MODELED':'SPOT_INDICATIVE';
 }
 const pnl=Number(((p.action==='BUY'?1:-1)*(currentPrice-p.entryPrice)*p.quantity).toFixed(2));
 if(!Number.isFinite(pnl)||Math.abs(pnl)>Number.MAX_SAFE_INTEGER/100)return null;
 let autoCloseReason:ModeledPaperMark['autoCloseReason']=null;
 if(source==='PRACTICE_MODELED'){
  const stop=p.stopLoss,target=p.targetPrice;
  if(paperPremium(stop)&&stop>0&&(!isOption(p)||stop<p.entryPrice*3.5)&&(p.action==='BUY'?currentPrice<=stop:currentPrice>=stop))autoCloseReason='Stop Loss Hit';
  else if(paperPremium(target)&&target>0&&(!isOption(p)||target<p.entryPrice*10)&&(p.action==='BUY'?currentPrice>=target:currentPrice<=target))autoCloseReason='Target Hit';
 }
 return {currentPrice,pnl,source,autoCloseReason};
}
