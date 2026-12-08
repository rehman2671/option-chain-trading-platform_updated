/** Explicit cumulative hypothetical exit-review policy; no execution authority. */
export type PartialProfitPolicy={armCumulativePercent:number;targetCumulativePercent:number};
export function validPartialProfitPolicy(x:unknown):x is PartialProfitPolicy{
 if(!x||typeof x!=='object'||Array.isArray(x))return false;
 const p=x as Record<string,unknown>;
 return Object.keys(p).length===2&&Object.hasOwn(p,'armCumulativePercent')&&Object.hasOwn(p,'targetCumulativePercent')&&
  typeof p.armCumulativePercent==='number'&&typeof p.targetCumulativePercent==='number'&&
  Number.isSafeInteger(p.armCumulativePercent)&&Number.isSafeInteger(p.targetCumulativePercent)&&
  p.armCumulativePercent>=1&&p.targetCumulativePercent<=99&&p.armCumulativePercent<p.targetCumulativePercent;
}
export function parsePartialProfitPolicy(arm:string,target:string):PartialProfitPolicy|null{
 if(!/^\d{1,2}$/.test(arm)||!/^\d{1,2}$/.test(target))return null;
 const p={armCumulativePercent:Number(arm),targetCumulativePercent:Number(target)};
 return validPartialProfitPolicy(p)?p:null;
}
export const partialProfitStatuses=['READY_FOR_OPERATOR_REVIEW','RECONCILIATION_OR_PENDING_REVIEW','RISK_ALERT_REVIEW_FIRST','MARK_OR_CONFIRMATION_UNAVAILABLE','GAIN_THRESHOLD_NOT_MET','NO_ADDITIONAL_WHOLE_LOT'] as const;
export type PartialProfitPreview={status:typeof partialProfitStatuses[number];tier:'ARM'|'TARGET'|null;openingLots:number;remainingLots:number;alreadyExitedLots:number;lotSize:number;reviewLots:number;reviewUnits:number;residualLotsAfterReview:number;indicativeGrossProfitINR:number|null;orderAuthorized:false;fillAssumed:false};
type Input={policy:PartialProfitPolicy;lotSize:number;openingQuantity:number;remainingQuantity:number;lifecycleStatus:string;pendingQuantity:number;markInSession:boolean;currentBid:number|null;entryAsk:number;confirmedGain:number|null;trail:number|null;armGain:number;targetGain:number;alerts:readonly string[]};
export function previewPartialProfit(i:Input):PartialProfitPreview{
 const openingLots=i.openingQuantity/i.lotSize,remainingLots=i.remainingQuantity/i.lotSize,alreadyExitedLots=openingLots-remainingLots;
 const base:PartialProfitPreview={status:'MARK_OR_CONFIRMATION_UNAVAILABLE',tier:null,openingLots,remainingLots,alreadyExitedLots,lotSize:i.lotSize,reviewLots:0,reviewUnits:0,residualLotsAfterReview:remainingLots,indicativeGrossProfitINR:null,orderAuthorized:false,fillAssumed:false};
 if(i.lifecycleStatus!=='RECONCILED_PAPER_HOLD'||i.pendingQuantity!==0)return {...base,status:'RECONCILIATION_OR_PENDING_REVIEW'};
 if(i.alerts.some(a=>a!=='TARGET_MARK_REVIEW_NOT_EXIT'))return {...base,status:'RISK_ALERT_REVIEW_FIRST'};
 if(!i.markInSession||i.currentBid===null||i.confirmedGain===null||i.trail===null||i.currentBid<=i.trail)return base;
 // Require current and confirmed gain, not merely an earlier spike. Reported
 // confirmed gain is rounded to 2 decimals; conservatively subtract half a tick
 // of that display precision before comparing, unless exact raw gain supplied.
 const gain=Math.min(i.currentBid-i.entryAsk,i.confirmedGain);
 const tier=gain>=i.targetGain?'TARGET':gain>=i.armGain?'ARM':null;
 if(!tier)return {...base,status:'GAIN_THRESHOLD_NOT_MET'};
 const pct=tier==='TARGET'?i.policy.targetCumulativePercent:i.policy.armCumulativePercent;
 // Cumulative original-position allowance, not a percentage of the shrinking
 // residual. Prior exits count even across restart/withdrawal. Keep one lot.
 const allowed=Math.min(openingLots-1,Math.floor(openingLots*pct/100));
 const reviewLots=Math.max(0,Math.min(remainingLots-1,allowed-alreadyExitedLots));
 if(reviewLots===0)return {...base,tier,status:'NO_ADDITIONAL_WHOLE_LOT'};
 const reviewUnits=reviewLots*i.lotSize;
 return {...base,tier,status:'READY_FOR_OPERATOR_REVIEW',reviewLots,reviewUnits,residualLotsAfterReview:remainingLots-reviewLots,
  indicativeGrossProfitINR:(Math.floor(i.currentBid*100)-Math.ceil(i.entryAsk*100))*reviewUnits/100};
}
