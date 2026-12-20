import {checkPaperCapitalAdmission,validPaperAdmissionPolicy,type PaperAdmissionPolicy} from './paperCapitalAdmission.js';
import type {PaperReservationSnapshot} from './paperPortfolioReservations.js';
export function describePaperPortfolioBreach(snapshot:PaperReservationSnapshot|null,stored:{policy:PaperAdmissionPolicy;policyHash:string}|null){
 const flags={orderAuthorized:false as const,automaticExitAuthorized:false as const,capitalReleaseAuthorized:false as const};
 if(!snapshot)return {status:'EVIDENCE_UNAVAILABLE' as const,...flags};
 if(!stored)return {status:'POLICY_NOT_CONFIGURED' as const,...flags};
 if(!validPaperAdmissionPolicy(stored.policy)||!/^[a-f0-9]{64}$/.test(stored.policyHash))return {status:'EVIDENCE_UNAVAILABLE' as const,...flags};
 const p=stored.policy,total=snapshot.reservedDebitPaise;
 const check=checkPaperCapitalAdmission(p,snapshot,'1W',0);
 if(check.reasons.includes('ADMISSION_EVIDENCE_UNAVAILABLE'))return {status:'EVIDENCE_UNAVAILABLE' as const,...flags};
 const limit=(kind:string,id:string,used:number,ceiling:number)=>({kind,id,usedPaise:used,ceilingPaise:ceiling,headroomPaise:Math.max(0,ceiling-used),excessPaise:Math.max(0,used-ceiling)});
 const limits=[limit('CAPITAL','OWNER',total,p.capitalPaise),limit('TOTAL_DEBIT','OWNER',total,p.maximumTotalDebitPaise),limit('FULL_PREMIUM_LOSS','OWNER',total,p.maximumFullPremiumLossPaise),
 ...snapshot.byHorizon.map(r=>limit('HORIZON',r.horizon,r.reservedDebitPaise,p.maximumHorizonDebitPaise)),...snapshot.rows.map(r=>limit('POSITION',r.scenarioId,r.reservedDebitPaise,p.maximumPositionDebitPaise))];
 const breaches=limits.filter(r=>r.excessPaise>0);
 const recovery=snapshot.rows.filter(r=>r.reservedDebitPaise>0&&(breaches.some(b=>b.id==='OWNER'&&b.kind!=='POSITION'||b.kind==='HORIZON'&&b.id===r.horizon||b.kind==='POSITION'&&b.id===r.scenarioId)||r.unreconciledDebitPaise>0||r.stressLossPaise===null)).map(r=>({scenarioId:r.scenarioId,revision:r.revision,tailHash:r.tailHash,horizon:r.horizon,reservedDebitPaise:r.reservedDebitPaise,unreconciledDebitPaise:r.unreconciledDebitPaise,reviewReasons:[...(r.unreconciledDebitPaise>0?['UNRECONCILED_DEBIT']:[]),...(r.stressLossPaise===null?['MODELED_STRESS_UNKNOWN']:[]),...(breaches.length?['PORTFOLIO_BREACH_REVIEW']:[])]}));
 return {status:breaches.length?'BUDGET_BREACHED' as const:'WITHIN_HARD_LIMITS' as const,asOf:snapshot.asOf,policyHash:stored.policyHash,limits,breaches,recovery,unknownStressCount:snapshot.unknownStressCount,newOpeningBlockedByCurrentLimits:!check.allowed,...flags};
}
export type PaperPortfolioBreachReport=ReturnType<typeof describePaperPortfolioBreach>;
