/** Conservative reservations over one owner-only hypothetical journal snapshot.
 * Not a cash ledger: no simulated proceeds are credited and no capital is released. */
export const PAPER_RESERVATION_HORIZONS=['1W','2W','4W','8W'] as const;
export type PaperReservationRowInput={scenarioId:string;horizon:string;revision:number;tailHash:string;lifecycleStatus:string;remainingQuantity:number;simulatedCashFlow:{assumedOpeningDebitPaise:number;remainingPremiumCostPaise:number};horizonRiskInput:{stressedLossPaise:number|null;priority:string}};
const natural=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const activeStatuses=['WAITING_FOR_RECONCILIATION','BLOCKED_PROTECTION','EXIT_REVIEW','RECONCILED_PAPER_HOLD','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'];
export function summarizePaperReservations(items:readonly PaperReservationRowInput[],asOf:string){
 if(!Array.isArray(items)||items.length>100||typeof asOf!=='string'||!Number.isFinite(Date.parse(asOf)))return null;
 const seen=new Set<string>();
 const rows=[];
 for(const i of items){
  if(!i||typeof i.scenarioId!=='string'||!i.scenarioId||seen.has(i.scenarioId)||!PAPER_RESERVATION_HORIZONS.some(h=>h===i.horizon)||
   !natural(i.revision)||i.revision<1||i.revision>256||typeof i.tailHash!=='string'||!/^[a-f0-9]{64}$/.test(i.tailHash)||!natural(i.remainingQuantity)||i.remainingQuantity>1000000||
   !i.simulatedCashFlow||!i.horizonRiskInput)return null;
  seen.add(i.scenarioId);
  const f=i.simulatedCashFlow,r=i.horizonRiskInput;
  const closed=i.lifecycleStatus==='PAPER_CLOSED_RECONCILED',pendingClosed=i.lifecycleStatus==='PAPER_CLOSED_PENDING_RECONCILIATION';
  if(!closed&&!pendingClosed&&!activeStatuses.includes(i.lifecycleStatus)||!natural(f.assumedOpeningDebitPaise)||f.assumedOpeningDebitPaise===0||!natural(f.remainingPremiumCostPaise)||f.remainingPremiumCostPaise>f.assumedOpeningDebitPaise||
   (i.remainingQuantity===0)!==(closed||pendingClosed)||(i.remainingQuantity===0)!==(f.remainingPremiumCostPaise===0)||
   (closed&&r.priority!=='CLOSED')||(pendingClosed&&r.priority!=='CLOSED_REVIEW')||(!closed&&!pendingClosed&&!['EXPIRED_RESIDUAL','EXPIRY_NEAR','RECONCILIATION','PROTECTION','EXIT_REVIEW','HOLD'].includes(r.priority))||
   !(r.stressedLossPaise===null||natural(r.stressedLossPaise)&&r.stressedLossPaise<=f.remainingPremiumCostPaise))return null;
  // Retain original debit until clean reconciliation; never credit simulated sale proceeds.
  const clean=closed||i.lifecycleStatus==='RECONCILED_PAPER_HOLD'&&r.priority==='HOLD';
  const reservedDebitPaise=clean?f.remainingPremiumCostPaise:f.assumedOpeningDebitPaise;
  const unreconciledDebitPaise=reservedDebitPaise-f.remainingPremiumCostPaise;
  const stress=closed?0:!clean||r.stressedLossPaise===null?null:r.stressedLossPaise;
  rows.push({scenarioId:i.scenarioId,horizon:i.horizon,revision:i.revision,tailHash:i.tailHash,reservedDebitPaise,unreconciledDebitPaise,stressLossPaise:stress});
 }
 const aggregate=(r:typeof rows)=>{
  const debit=r.reduce((s,x)=>s+BigInt(x.reservedDebitPaise),0n),unreconciled=r.reduce((s,x)=>s+BigInt(x.unreconciledDebitPaise),0n),known=r.reduce((s,x)=>s+BigInt(x.stressLossPaise??0),0n);
  if([debit,unreconciled,known].some(x=>x>BigInt(Number.MAX_SAFE_INTEGER)))throw Error('RESERVATION_OVERFLOW');
  const unknown=r.filter(x=>x.stressLossPaise===null).length;
  return {reservedDebitPaise:Number(debit),unreconciledDebitPaise:Number(unreconciled),knownStressLossPaise:Number(known),unknownStressCount:unknown,reservedStressLossPaise:unknown?null:Number(known)};
 };
 try{return {source:'OWNER_SCOPED_HYPOTHETICAL_JOURNAL_RESERVATIONS' as const,asOf,scenarioCount:rows.length,...aggregate(rows),
  byHorizon:PAPER_RESERVATION_HORIZONS.map(horizon=>({horizon,...aggregate(rows.filter(r=>r.horizon===horizon))})),
  rows,sharedCapitalLedger:false as const,actualCapitalReserved:false as const,capitalReleaseAuthorized:false as const,orderAuthorized:false as const};}
 catch{return null;}
}
export type PaperReservationSnapshot=NonNullable<ReturnType<typeof summarizePaperReservations>>;
export function reservationSizingInputs(snapshot:PaperReservationSnapshot|null,horizon:string){
 const row=snapshot?.byHorizon.find(r=>r.horizon===horizon);
 return snapshot&&row?{reservedDebitPaise:snapshot.reservedDebitPaise,horizonReservedDebitPaise:row.reservedDebitPaise,reservedStressLossPaise:snapshot.reservedStressLossPaise}:null;
}
