import type {DeclaredTradingSession} from './adaptiveSessionIntegrity.js';
import type {Phase76PaperQuote} from './adaptivePhase76NrmlPaperRiskMonitor.js';
import type {PaperReconciliationReport,PositionalPaperPolicy} from './adaptivePositionalPaperJournal.js';
export type OvernightStressReview={
 status:'REFERENCE_UNAVAILABLE'|'NO_NEXT_DECLARED_SESSION'|'PROTECTION_OR_EXIT_REVIEW'|'STRESS_LIMIT_EXCEEDED'|'STRESS_WITHIN_LIMIT_REVIEW_ONLY';
 referenceAt:string|null;referenceBid:number|null;nextSessionAt:string|null;calendarGapDays:number|null;
 baseGapPercent:number;compoundedGapPercent:number|null;stressedBid:number|null;stressedLossINR:number|null;
 fullResidualDebitINR:number;maximumStressedLossINR:number;protectionEvidenceCurrent:boolean;
 referenceIsExecutable:false;calendarAuthenticated:false;orderAuthorized:false;automaticExit:false;
};
type Input={asOf:string;expiry:string;sessions:DeclaredTradingSession[];quote:Phase76PaperQuote|undefined;lotSize:number;entryAsk:number;policy:PositionalPaperPolicy;report:PaperReconciliationReport};
const ts=(s:string)=>Date.parse(s);
const dayMs=86400000;
const round=(v:number)=>Number(v.toFixed(2));
/** Calendar-gap sensitivity only: repeat the explicitly configured one-day
 * haircut for each calendar date step. Not a probability or gap forecast. */
export function reviewOvernightStress(i:Input):OvernightStressReview{
 const now=ts(i.asOf),remaining=i.report.paperRemainingQuantity;
 const referenceSession=i.sessions.filter(s=>ts(s.openAt)<=now&&s.sessionDate<=i.expiry).at(-1);
 const next=referenceSession&&i.sessions.find(s=>s.sessionDate>referenceSession.sessionDate&&s.sessionDate<=i.expiry);
 const protectionEvidenceCurrent=!!i.report.lastSimulatedProtectionId&&!i.report.reasons.some(r=>[
  'MOCK_BROKER_RECONCILIATION_MISSING_OR_STALE','MOCK_BROKER_POSITION_QUANTITY_MISMATCH',
  'POTENTIALLY_DUPLICATE_SIMULATED_SELL_PENDING','SIMULATED_NATIVE_PROTECTION_UNCONFIRMED_OR_CANCEL_PENDING'
 ].includes(r));
 const base:OvernightStressReview={status:'REFERENCE_UNAVAILABLE',referenceAt:null,referenceBid:null,nextSessionAt:next?.openAt??null,
  calendarGapDays:null,baseGapPercent:i.policy.overnightGapStressPercent,compoundedGapPercent:null,stressedBid:null,stressedLossINR:null,
  fullResidualDebitINR:Math.ceil(i.entryAsk*100)*remaining/100,maximumStressedLossINR:i.policy.maximumStressedLossINR,protectionEvidenceCurrent,
  referenceIsExecutable:false,calendarAuthenticated:false,orderAuthorized:false,automaticExit:false};
 if(!referenceSession||!next)return {...base,status:'NO_NEXT_DECLARED_SESSION'};
 const days=(ts(next.sessionDate+'T00:00:00Z')-ts(referenceSession.sessionDate+'T00:00:00Z'))/dayMs;
 if(!Number.isSafeInteger(days)||days<1)return base;
 const gap=100*(1-Math.pow(1-i.policy.overnightGapStressPercent/100,days));
 const schedule={...base,calendarGapDays:days,compoundedGapPercent:round(gap)};
 const q=i.quote,anchor=Math.min(now,ts(referenceSession.closeAt));
 if(!q||q.bestBidPremiumPoints===null||q.displayedBestBidDepthLots*i.lotSize<remaining||
  ts(q.observedAt)<ts(referenceSession.openAt)||ts(q.observedAt)>=ts(referenceSession.closeAt)||
  ts(q.observedAt)>anchor||ts(q.receivedAt)>now||ts(q.receivedAt)<ts(q.observedAt)||
  ts(q.receivedAt)>ts(referenceSession.closeAt)||anchor-ts(q.observedAt)>i.policy.maxQuoteAgeMinutes*60000||
  ts(q.receivedAt)-ts(q.observedAt)>i.policy.maxQuoteAgeMinutes*60000)return schedule;
 const stressedBid=Math.floor(q.bestBidPremiumPoints*(1-gap/100)*100)/100;
 const loss=Math.max(0,(Math.ceil(i.entryAsk*100)-Math.round(stressedBid*100))*remaining/100);
 const blocked=!protectionEvidenceCurrent||i.report.openExitRequestQuantity>0||i.report.status==='INVALID_JOURNAL'||
 i.report.reasons.some(r=>r==='EXPIRED_RESIDUAL_REQUIRES_SETTLEMENT_REVIEW'||r==='EXPIRY_TRADING_SESSIONS_NEAR_OR_PASSED'||r==='OBSERVED_BID_AT_OR_BELOW_SIMULATED_STOP_REVIEW_ONLY');
 return {...schedule,referenceAt:q.observedAt,referenceBid:q.bestBidPremiumPoints,stressedBid,stressedLossINR:loss,
  status:blocked?'PROTECTION_OR_EXIT_REVIEW':loss>i.policy.maximumStressedLossINR?'STRESS_LIMIT_EXCEEDED':'STRESS_WITHIN_LIMIT_REVIEW_ONLY'};
}
