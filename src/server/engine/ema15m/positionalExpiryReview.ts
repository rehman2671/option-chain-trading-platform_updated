import type {DeclaredTradingSession} from './adaptiveSessionIntegrity.js';
import type {PaperReconciliationReport,PositionalPaperPolicy} from './adaptivePositionalPaperJournal.js';
export type ExpiryReview={
 status:'CALENDAR_UNAVAILABLE'|'RESIDUAL_SETTLEMENT_REVIEW'|'FLAT_CLEARANCE_REVIEW'|'CLOSED_RECONCILED'|'EXPIRY_SESSION_REVIEW'|'EXPIRY_NEAR_REVIEW'|'BEFORE_EXPIRY_REVIEW';
 expiry:string;expiryOpenAt:string|null;expiryCloseAt:string|null;remainingDeclaredSessions:number|null;remainingDeclaredMinutes:number|null;
 nextAvailableSessionAt:string|null;activeSession:boolean;remainingUnits:number;pendingExitUnits:number;residualDebitINR:number;
 requiresSettlementEvidence:boolean;calendarAuthenticated:false;settlementVerified:false;automaticRoll:false;automaticExit:false;orderAuthorized:false;realizedPnLINR:null;
};
type Input={asOf:string;expiry:string;sessions:DeclaredTradingSession[];entryAsk:number;policy:PositionalPaperPolicy;report:PaperReconciliationReport};
const ts=(v:string)=>Date.parse(v);
/** Derive remaining actual declared session time, not wall-clock days.
 * Never certify settlement from expiry, a stale mark, or a stop order. */
export function reviewPositionalExpiry(i:Input):ExpiryReview{
 const now=ts(i.asOf),qty=i.report.paperRemainingQuantity;
 const base:ExpiryReview={status:'CALENDAR_UNAVAILABLE',expiry:i.expiry,expiryOpenAt:null,expiryCloseAt:null,remainingDeclaredSessions:null,remainingDeclaredMinutes:null,nextAvailableSessionAt:null,activeSession:false,
  remainingUnits:qty,pendingExitUnits:i.report.openExitRequestQuantity,residualDebitINR:Math.ceil(i.entryAsk*100)*qty/100,requiresSettlementEvidence:false,
  calendarAuthenticated:false,settlementVerified:false,automaticRoll:false,automaticExit:false,orderAuthorized:false,realizedPnLINR:null};
 const expiry=i.sessions.find(s=>s.sessionDate===i.expiry);
 if(!expiry||i.report.declaredTradingSessionsUntilExpiry===null||!Number.isFinite(now))return base;
 const future=i.sessions.filter(s=>s.sessionDate<=i.expiry&&ts(s.closeAt)>now);
 const active=future.some(s=>ts(s.openAt)<=now&&now<ts(s.closeAt));
 const minutes=Math.floor(future.reduce((sum,s)=>sum+Math.max(0,ts(s.closeAt)-Math.max(now,ts(s.openAt))),0)/60000);
 const timing={...base,expiryOpenAt:expiry.openAt,expiryCloseAt:expiry.closeAt,remainingDeclaredSessions:future.length,remainingDeclaredMinutes:minutes,
  nextAvailableSessionAt:future.find(s=>ts(s.openAt)>now)?.openAt??null,activeSession:active};
 if(qty===0)return {...timing,status:i.report.status==='PAPER_CLOSED_RECONCILED'?'CLOSED_RECONCILED':'FLAT_CLEARANCE_REVIEW'};
 if(now>=ts(expiry.closeAt))return {...timing,status:'RESIDUAL_SETTLEMENT_REVIEW',requiresSettlementEvidence:true};
 if(now>=ts(expiry.openAt))return {...timing,status:'EXPIRY_SESSION_REVIEW'};
 if(future.length<=i.policy.minDeclaredSessionsBeforeExpiry)return {...timing,status:'EXPIRY_NEAR_REVIEW'};
 return {...timing,status:'BEFORE_EXPIRY_REVIEW'};
}
