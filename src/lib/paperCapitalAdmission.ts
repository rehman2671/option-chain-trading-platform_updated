import type {PaperReservationSnapshot} from './paperPortfolioReservations.js';
export type PaperAdmissionPolicy={capitalPaise:number;maximumTotalDebitPaise:number;maximumHorizonDebitPaise:number;maximumPositionDebitPaise:number;maximumFullPremiumLossPaise:number};
const keys=['capitalPaise','maximumTotalDebitPaise','maximumHorizonDebitPaise','maximumPositionDebitPaise','maximumFullPremiumLossPaise'] as const;
export function validPaperAdmissionPolicy(x:unknown):x is PaperAdmissionPolicy{
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==keys.length)return false;
 const p=x as PaperAdmissionPolicy;
 return keys.every(k=>Object.hasOwn(p,k)&&Number.isSafeInteger(p[k])&&p[k]>0&&p[k]<=1e12)&&
 p.maximumTotalDebitPaise<=p.capitalPaise&&p.maximumHorizonDebitPaise<=p.maximumTotalDebitPaise&&p.maximumPositionDebitPaise<=p.maximumHorizonDebitPaise&&p.maximumFullPremiumLossPaise<=p.capitalPaise;
}
/** Hard debit ceiling: assume full loss of every reserved premium, including unknown modeled stress.
 * No quote, forecast, proceeds or broker balance can increase the ceiling. */
export function checkPaperCapitalAdmission(policy:PaperAdmissionPolicy,snapshot:PaperReservationSnapshot|null,horizon:string,newDebitPaise:number){
 if(!validPaperAdmissionPolicy(policy)||!snapshot||!Number.isSafeInteger(newDebitPaise)||newDebitPaise<0||newDebitPaise>1e12)return {allowed:false,reasons:['ADMISSION_EVIDENCE_UNAVAILABLE']};
 const h=snapshot.byHorizon.find(r=>r.horizon===horizon);
 if(!h||!Number.isSafeInteger(snapshot.reservedDebitPaise)||snapshot.reservedDebitPaise<0||!Number.isSafeInteger(h.reservedDebitPaise)||h.reservedDebitPaise<0||h.reservedDebitPaise>snapshot.reservedDebitPaise)return {allowed:false,reasons:['ADMISSION_EVIDENCE_UNAVAILABLE']};
 const total=BigInt(snapshot.reservedDebitPaise)+BigInt(newDebitPaise),bucket=BigInt(h.reservedDebitPaise)+BigInt(newDebitPaise),reasons:string[]=[];
 if(total>BigInt(policy.capitalPaise))reasons.push('CAPITAL_LIMIT');
 if(total>BigInt(policy.maximumTotalDebitPaise))reasons.push('TOTAL_DEBIT_LIMIT');
 if(bucket>BigInt(policy.maximumHorizonDebitPaise)||snapshot.byHorizon.some(r=>r.reservedDebitPaise>policy.maximumHorizonDebitPaise))reasons.push('HORIZON_DEBIT_LIMIT');
 if(newDebitPaise>policy.maximumPositionDebitPaise||snapshot.rows.some(r=>r.reservedDebitPaise>policy.maximumPositionDebitPaise))reasons.push('POSITION_DEBIT_LIMIT');
 if(total>BigInt(policy.maximumFullPremiumLossPaise))reasons.push('FULL_PREMIUM_LOSS_LIMIT');
 return {allowed:reasons.length===0,reasons};
}
