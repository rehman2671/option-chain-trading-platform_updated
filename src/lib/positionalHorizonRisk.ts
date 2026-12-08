/** Descriptive comparison of independent simulated scenarios, not a funded
 * portfolio, recommendation, optimization or estimated return. */
export const reviewHorizons=['1W','2W','4W','8W'] as const;
type Horizon=typeof reviewHorizons[number];
export type HorizonRiskInput={horizon:string;remainingQuantity:number;remainingPremiumCostPaise:number;priority:string;declaredSessionsRemaining:number|null;remainingDeclaredMinutes:number|null;stressedLossPaise:number|null};
export type HorizonRiskRow={horizon:Horizon;openScenarios:number;reviewRequiredCount:number;expiryRiskCount:number;expiredResidualCount:number;remainingPremiumCostPaise:number;residualDebitShareBps:number|null;knownStressCount:number;unknownStressCount:number;knownStressedLossPaise:number;completeStressedLossPaise:number|null;minimumDeclaredSessions:number|null;minimumDeclaredMinutes:number|null;unknownCalendarCount:number};
export function summarizeHorizonRisk(rows:readonly HorizonRiskInput[]):HorizonRiskRow[]|null{
 if(!Array.isArray(rows)||rows.length>100)return null;
 const natural=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
 const priorities=['EXPIRED_RESIDUAL','EXPIRY_NEAR','RECONCILIATION','PROTECTION','EXIT_REVIEW','CLOSED_REVIEW','HOLD','CLOSED'];
 for(const r of rows){
  if(!r||!reviewHorizons.some(h=>h===r.horizon)||!natural(r.remainingQuantity)||!natural(r.remainingPremiumCostPaise)||
   (r.remainingQuantity===0)!==(r.remainingPremiumCostPaise===0)||!priorities.includes(r.priority)||
   (r.remainingQuantity===0)!==['CLOSED','CLOSED_REVIEW'].includes(r.priority)||
   !(r.declaredSessionsRemaining===null||natural(r.declaredSessionsRemaining)&&r.declaredSessionsRemaining<=120)||
   !(r.remainingDeclaredMinutes===null||natural(r.remainingDeclaredMinutes)&&r.remainingDeclaredMinutes<=172800)||
   (r.declaredSessionsRemaining===null)!==(r.remainingDeclaredMinutes===null)||
   !(r.stressedLossPaise===null||natural(r.stressedLossPaise)&&r.stressedLossPaise<=r.remainingPremiumCostPaise))return null;
 }
 const total=rows.reduce((sum,r)=>sum+BigInt(r.remainingPremiumCostPaise),0n);
 if(total>BigInt(Number.MAX_SAFE_INTEGER))return null;
 return reviewHorizons.map(horizon=>{
  const active=rows.filter(r=>r.horizon===horizon&&r.remainingQuantity>0);
  const debit=active.reduce((sum,r)=>sum+r.remainingPremiumCostPaise,0);
  const known=active.filter(r=>r.stressedLossPaise!==null);
  const knownLoss=known.reduce((sum,r)=>sum+r.stressedLossPaise!,0);
  const knownCalendar=active.filter(r=>r.declaredSessionsRemaining!==null);
  return {horizon,openScenarios:active.length,reviewRequiredCount:active.filter(r=>r.priority!=='HOLD').length,
   expiryRiskCount:active.filter(r=>['EXPIRY_NEAR','EXPIRED_RESIDUAL'].includes(r.priority)).length,
   expiredResidualCount:active.filter(r=>r.priority==='EXPIRED_RESIDUAL').length,remainingPremiumCostPaise:debit,
   residualDebitShareBps:total===0n?null:Number(BigInt(debit)*10000n/total),
   knownStressCount:known.length,unknownStressCount:active.length-known.length,knownStressedLossPaise:knownLoss,
   completeStressedLossPaise:known.length===active.length?knownLoss:null,
   minimumDeclaredSessions:knownCalendar.length?Math.min(...knownCalendar.map(r=>r.declaredSessionsRemaining!)):null,
   minimumDeclaredMinutes:knownCalendar.length?Math.min(...knownCalendar.map(r=>r.remainingDeclaredMinutes!)):null,
   unknownCalendarCount:active.length-knownCalendar.length};
 });
}
