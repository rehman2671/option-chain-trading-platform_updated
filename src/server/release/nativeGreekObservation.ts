/** Native REST observation only. Upstox V3 Option Greeks API:
 * https://upstox.com/developer/api-documentation/option-greek/
 * No documented Greek observation timestamp or exact sensitivity units.
 * Never substitute local request time for exchange time, or cast this
 * result to normalized GreekMark. No risk or dispatch authorization. */
export interface NativeGreekScope{accountId:string;authEpoch:number;instrumentKeys:readonly string[]}
export interface NativeGreekObservation{
 instrumentKey:string;delta:number;gamma:number;theta:number;vega:number;iv:number;
}
export interface NativeGreekBatch{
 source:'UPSTOX_REST_GREEKS_UNTIMED';accountId:string;authEpoch:number;
 requestStartedAt:number;receivedAt:number;observations:NativeGreekObservation[];
 exchangeObservedAt:null;exchangeTimestampVerified:false;normalizationVerified:false;
 riskInputAuthorized:false;orderAuthorized:false;
}
type Row=Record<string,unknown>;
const object=(v:unknown):v is Row=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const clock=(v:number)=>Number.isSafeInteger(v)&&v>=946684800000&&v<4102444800000;
export function validNativeGreekScope(s:NativeGreekScope):boolean{
 return !!s&&typeof s.accountId==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(s.accountId)&&
 Number.isSafeInteger(s.authEpoch)&&s.authEpoch>0&&Array.isArray(s.instrumentKeys)&&
 s.instrumentKeys.length>0&&s.instrumentKeys.length<=50&&
 s.instrumentKeys.every(k=>typeof k==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(k))&&
 new Set(s.instrumentKeys).size===s.instrumentKeys.length;
}
/** Exact complete key-set coverage, not exchange-certified positions or Greeks.
 * A valid zero is preserved; missing/malformed fields never become zero. */
export function parseNativeGreekObservation(s:NativeGreekScope,raw:unknown,start:number,end:number):NativeGreekBatch|null{
 if(!validNativeGreekScope(s)||!clock(start)||!clock(end)||end<start||end-start>15000||
 !object(raw)||raw.status!=='success'||!object(raw.data))return null;
 const rows=Object.values(raw.data);
 if(rows.length!==s.instrumentKeys.length)return null;
 const wanted=new Set(s.instrumentKeys),seen=new Map<string,NativeGreekObservation>();
 for(const row of rows){
  if(!object(row)||typeof row.instrument_token!=='string'||!wanted.has(row.instrument_token)||seen.has(row.instrument_token)||
   !finite(row.delta)||Math.abs(row.delta)>1||!finite(row.gamma)||row.gamma<0||
   !finite(row.theta)||!finite(row.vega)||row.vega<0||!finite(row.iv)||row.iv<0)return null;
  seen.set(row.instrument_token,{instrumentKey:row.instrument_token,delta:row.delta,gamma:row.gamma,theta:row.theta,vega:row.vega,iv:row.iv});
 }
 return {source:'UPSTOX_REST_GREEKS_UNTIMED',accountId:s.accountId,authEpoch:s.authEpoch,requestStartedAt:start,receivedAt:end,
 observations:s.instrumentKeys.map(k=>seen.get(k)!),exchangeObservedAt:null,exchangeTimestampVerified:false,normalizationVerified:false,
 riskInputAuthorized:false,orderAuthorized:false};
}
