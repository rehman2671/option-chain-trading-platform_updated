import type {HistoricalBar} from './historicalCandleArchive.js';
const DAY=86400000,SLOT=900000,OFFSET=19800000;
export type HistoricalGapReview={status:'OBSERVED_GAPS'|'NO_INTERIOR_GAPS_OBSERVED'|'UNKNOWN';observedBars:number;gapDays:string[];missingInteriorSlots:number;coverageCertified:false};
const unknown=():HistoricalGapReview=>({status:'UNKNOWN',observedBars:0,gapDays:[],missingInteriorSlots:0,coverageCertified:false});
/** Review only interior gaps bounded by two existing 15m observations on the
 * same IST civil day. No holiday calendar, leading/trailing coverage claim,
 * inferred missing sessions, synthetic bars or execution permission. */
export function inspectInterior15mGaps(rows:HistoricalBar[]):HistoricalGapReview{
 if(!Array.isArray(rows)||rows.length<2||rows.length>60000)return unknown();
 let prior=-Infinity,missing=0;const days=new Set<string>();
 for(const r of rows){
  const t=Date.parse(r?.timestamp);
  if(!Number.isSafeInteger(t)||t<946684800000||t>=4102444800000||t<=prior||t%SLOT!==0)return unknown();
  const minute=Math.floor(((t+OFFSET)%DAY)/60000);
  // Restrict to ordinary equity session slots. Other session forms are
  // deliberately not interpreted as missing bars.
  if(minute<555||minute>915)return unknown();
  if(Number.isFinite(prior)&&Math.floor((t+OFFSET)/DAY)===Math.floor((prior+OFFSET)/DAY)){
   const delta=(t-prior)/SLOT-1;
   if(delta>0){missing+=delta;days.add(new Date(t+OFFSET).toISOString().slice(0,10));}
  }
  prior=t;
 }
 return {status:missing?'OBSERVED_GAPS':'NO_INTERIOR_GAPS_OBSERVED',observedBars:rows.length,gapDays:[...days],missingInteriorSlots:missing,coverageCertified:false};
}
