import {analyzeAdaptiveRegime,type AdaptiveRegime} from './adaptiveMarketRegime.js';
import type {DeclaredTradingSession} from './adaptiveSessionIntegrity.js';
type Candle={timestamp:string;availableAt:string;open:number;high:number;low:number;close:number;isClosed:true};
export type RegimeContext={source:'HYPOTHETICAL_UNDERLYING_CANDLES';indexKey:string;maximumAgeMinutes:number;candles:Candle[]};
const exact=(x:unknown,keys:string[]):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const ts=(v:unknown)=>{
 if(typeof v!=='string')return NaN;
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|([+-])(\d\d):(\d\d))$/.exec(v);
 if(!m)return NaN;
 const t=Date.parse(v),h=Number(m[5]??0),min=Number(m[6]??0);
 if(!Number.isFinite(t)||t<946684800000||t>=4102444800000||h>14||min>59||(h===14&&min!==0))return NaN;
 const offset=m[3]==='Z'?0:(m[4]==='+'?1:-1)*(h*60+min);
 return new Date(t+offset*60000).toISOString().slice(0,23)===m[1]+'.'+(m[2]??'').padEnd(3,'0')?t:NaN;
};
const day=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
const slot=(t:number)=>(t+19800000)%86400000/900000-37;
export function validRegimeContext(x:unknown):x is RegimeContext{
 return exact(x,['source','indexKey','maximumAgeMinutes','candles'])&&x.source==='HYPOTHETICAL_UNDERLYING_CANDLES'&&
 typeof x.indexKey==='string'&&/^(NSE_INDEX|BSE_INDEX)\|[A-Za-z0-9 _-]{1,80}$/.test(x.indexKey)&&
 Number.isSafeInteger(x.maximumAgeMinutes)&&x.maximumAgeMinutes>=1&&x.maximumAgeMinutes<=120&&Array.isArray(x.candles)&&x.candles.length<=450;
}
export type PositionRegimeReview={status:'EVIDENCE_UNAVAILABLE'|'ALIGNED_TREND_REVIEW'|'OPPOSITE_TREND_REVIEW'|'SIDEWAYS_REVIEW'|'VOLATILITY_SHOCK_REVIEW'|'TRANSITION_REVIEW';regime:AdaptiveRegime|null;reason:string;indexKey:string;maximumAgeMinutes:number;suppliedCandles:number;latestClosedAt:string|null;optionType:'CE'|'PE';marketAuthenticated:false;contractMappingVerified:false;orderAuthorized:false;automaticExit:false};
/** Read-only context, no claim that the supplied index is the option underlying. */
export function reviewPositionRegime(x:RegimeContext,asOf:string,sessions:DeclaredTradingSession[],optionType:'CE'|'PE'):PositionRegimeReview{
 const base:PositionRegimeReview={status:'EVIDENCE_UNAVAILABLE',regime:null,reason:'INSUFFICIENT_CANDLES',indexKey:x.indexKey,maximumAgeMinutes:x.maximumAgeMinutes,suppliedCandles:x.candles.length,latestClosedAt:null,optionType,marketAuthenticated:false,contractMappingVerified:false,orderAuthorized:false,automaticExit:false};
 const fail=(reason:string):PositionRegimeReview=>({...base,reason});
 const now=ts(asOf);
 if(!Number.isFinite(now)||x.candles.length<100)return base;
 let previous=-Infinity,priorDay='',priorSlot=-1,first=true;
 for(const c of x.candles){
  if(!exact(c,['timestamp','availableAt','open','high','low','close','isClosed'])||c.isClosed!==true||
   ![c.open,c.high,c.low,c.close].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=1e7)||
   c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high))return fail('INVALID_CANDLE');
  const start=ts(c.timestamp),available=ts(c.availableAt),end=start+900000;
  if(!Number.isFinite(start)||!Number.isFinite(available)||start<=previous||end>available||available>now)return fail('NONCAUSAL_CANDLE');
  const d=day(start),n=slot(start);
  if(!Number.isInteger(n)||n<0||n>24)return fail('INVALID_SESSION_SLOT');
  // Complete preceding days; reject missing slots rather than compressing the series.
  if(d!==priorDay){if((!first&&priorSlot!==24)||n!==0)return fail('INCOMPLETE_CANDLE_SESSION');}
  else if(n!==priorSlot+1)return fail('INCOMPLETE_CANDLE_SESSION');
  const declared=sessions.find(s=>s.sessionDate===d);
  if(declared&&(start<ts(declared.openAt)||end>ts(declared.closeAt)))return fail('OUTSIDE_DECLARED_SESSION');
  previous=start;priorDay=d;priorSlot=n;first=false;
 }
 const latestEnd=previous+900000;
 const active=sessions.find(s=>s.sessionDate===day(now)&&now>=ts(s.openAt)&&now<ts(s.closeAt));
 if(!active||priorDay!==active.sessionDate||latestEnd>now||now-latestEnd>x.maximumAgeMinutes*60000)return fail('STALE_OR_OUTSIDE_CURRENT_SESSION');
 const result=analyzeAdaptiveRegime(x.candles,new Date(now));
 const r=result.regime;
 const status=r==='TREND_UP'||r==='TREND_DOWN'?((r==='TREND_UP')===(optionType==='CE')?'ALIGNED_TREND_REVIEW':'OPPOSITE_TREND_REVIEW'):r==='SIDEWAYS'?'SIDEWAYS_REVIEW':r==='VOLATILE'?'VOLATILITY_SHOCK_REVIEW':r==='TRANSITION'?'TRANSITION_REVIEW':'EVIDENCE_UNAVAILABLE';
 return {...base,status,regime:r,reason:status==='EVIDENCE_UNAVAILABLE'?'CLASSIFIER_UNAVAILABLE':'HYPOTHETICAL_CONTEXT_ONLY',latestClosedAt:new Date(latestEnd).toISOString()};
}
