import type {FixedAlertCandidate,FixedAlertQuote,ConfirmedAlertTiming} from './phase79FixedAlertReplay.js';

/** Offline quote-response sensitivity only: no orders, fills or settled P&L. */
export type PartialReplayPolicy={originalLots:number;armCumulativePercent:number;targetCumulativePercent:number};
export function validPartialReplayPolicy(p:PartialReplayPolicy):boolean{
 return !!p&&Object.keys(p).length===3&&Number.isInteger(p.originalLots)&&p.originalLots>=2&&p.originalLots<=20&&
  Number.isInteger(p.armCumulativePercent)&&Number.isInteger(p.targetCumulativePercent)&&p.armCumulativePercent>0&&
  p.armCumulativePercent<p.targetCumulativePercent&&p.targetCumulativePercent<100;
}
type Status='ENTRY_DEPTH_MISSING'|'NO_ELIGIBLE_BID'|'OBSERVATION_ENDED'|'GIVEBACK_REVIEW'|'RESPONSE_MISSING'|'RESPONSE_ILLIQUID'|'RESPONSE_RISK_REVIEW';
type Stage={tier:'ARM'|'TARGET';lots:number;observedBid:number;responseBid:number;delaySeconds:number};
export type PartialReplayResult={status:Status;modeledResidualLots:number|null;stages:Stage[]};
const day=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
export function replayPartialProfit(candidate:FixedAlertCandidate,policy:PartialReplayPolicy,timing:ConfirmedAlertTiming,
 entryAsk:number,entryAskQty:number,quotes:readonly FixedAlertQuote[],minDepthPerLot:number):PartialReplayResult{
 const stages:Stage[]=[];
 if(entryAskQty<minDepthPerLot*policy.originalLots)return {status:'ENTRY_DEPTH_MISSING',modeledResidualLots:null,stages};
 const book:FixedAlertQuote[]=[];
 for(const q of quotes){if(book.at(-1)?.available===q.available)book[book.length-1]=q;else book.push(q);}
 let residual=policy.originalLots,peak=entryAsk,pending:FixedAlertQuote|null=null,seen=false;
 const finish=(status:Status):PartialReplayResult=>({status,modeledResidualLots:residual,stages});
 for(let i=0;i<book.length;i++){
  const q=book[i];
  if(q.bid<=0||q.bidQty<minDepthPerLot*residual){pending=null;continue;}
  seen=true;
  if(peak-entryAsk>=candidate.armPoints&&q.bid<=peak-candidate.givebackPoints)return finish('GIVEBACK_REVIEW');
  if(q.bid-entryAsk<candidate.armPoints||q.bid<=peak)pending=null;
  else if(!pending)pending=q;
  else {
   const dt=(q.available-pending.available)/1000,de=(q.event-pending.event)/1000;
   if(day(q.event)!==day(pending.event)||dt>timing.maximumConfirmSeconds||de>timing.maximumConfirmSeconds||q.bid<pending.bid)pending=q;
   else if(dt>=timing.minimumConfirmSeconds&&de>=timing.minimumConfirmSeconds){peak=Math.max(peak,Math.min(pending.bid,q.bid));pending=null;}
  }
  const gain=Math.min(peak,q.bid)-entryAsk;
  if(gain<candidate.armPoints)continue;
  const tier=gain>=candidate.targetPoints?'TARGET':'ARM';
  const pct=tier==='TARGET'?policy.targetCumulativePercent:policy.armCumulativePercent;
  const lots=Math.min(residual-1,Math.floor(policy.originalLots*pct/100)-(policy.originalLots-residual));
  if(lots<=0)continue;
  // First bounded post-alert observation only. Do not skip a thin or adverse response.
  let matched=false;
  for(let j=i+1;j<book.length;j++){
   const r=book[j],delay=(r.available-q.available)/1000;
   if(day(r.event)!==day(q.event)||delay>timing.maximumResponseSeconds)break;
   if(r.bid>0&&r.bidQty>=minDepthPerLot*residual&&r.bid<=peak-candidate.givebackPoints)return finish('RESPONSE_RISK_REVIEW');
   if(r.event<=q.event||r.event<q.available+timing.minimumResponseSeconds*1000||delay<timing.minimumResponseSeconds)continue;
   if(r.bid<=0||r.bidQty<minDepthPerLot*residual)return finish('RESPONSE_ILLIQUID');
   if(r.bid-entryAsk<(tier==='TARGET'?candidate.targetPoints:candidate.armPoints))return finish('RESPONSE_RISK_REVIEW');
   stages.push({tier,lots,observedBid:q.bid,responseBid:r.bid,delaySeconds:delay});
   residual-=lots;pending=null;i=j;matched=true;break;
  }
  if(!matched)return finish('RESPONSE_MISSING');
 }
 return finish(seen?'OBSERVATION_ENDED':'NO_ELIGIBLE_BID');
}
export const emptyPartialReplay=()=>({originalPairs:0,missingAsk:0,entryDepthMissing:0,noEligibleBid:0,observedPairs:0,givebackReview:0,responseMissing:0,responseIlliquid:0,responseRiskReview:0,armStagePairs:0,targetStagePairs:0,modeledReductionLots:0,modeledResidualLots:0});
export function recordPartialReplay(a:ReturnType<typeof emptyPartialReplay>,r:PartialReplayResult|null){
 a.originalPairs++;
 if(!r){a.missingAsk++;return;}
 if(r.status==='ENTRY_DEPTH_MISSING'){a.entryDepthMissing++;return;}
 if(r.status==='NO_ELIGIBLE_BID')a.noEligibleBid++;else a.observedPairs++;
 if(r.status==='GIVEBACK_REVIEW')a.givebackReview++;
 if(r.status==='RESPONSE_MISSING')a.responseMissing++;
 if(r.status==='RESPONSE_ILLIQUID')a.responseIlliquid++;
 if(r.status==='RESPONSE_RISK_REVIEW')a.responseRiskReview++;
 if(r.stages.some(s=>s.tier==='ARM'))a.armStagePairs++;
 if(r.stages.some(s=>s.tier==='TARGET'))a.targetStagePairs++;
 a.modeledReductionLots+=r.stages.reduce((n,s)=>n+s.lots,0);
 a.modeledResidualLots+=r.modeledResidualLots!;
}
export function summarizePartialReplay(a:ReturnType<typeof emptyPartialReplay>){
 return {...a,quoteResponsesAreNotFills:true as const,executionAuthorized:false as const,actualProfitabilityProven:false as const};
}
