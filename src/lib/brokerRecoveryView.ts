export interface RecoveryItemView{
 intentId:string;intentState:string|null;filledQuantity:number|null;reservedPaise:number|null;reservationState:string|null;
 disposition:'RECONCILIATION_REQUIRED'|'TERMINAL_REVIEW_REQUIRED'|'ORPHAN_REVIEW_REQUIRED';
}
export type NativeReceiptRecoveryStatus='EMPTY'|'LOCAL_RECEIPT_MATCHED'|'LEGACY_RECEIPT_MISSING'|'REVIEW_REQUIRED'|'UNKNOWN';
export type TerminalReceiptRecoveryStatus='EMPTY'|'LOCAL_RECEIPTS_LINKED'|'LEGACY_RECEIPT_MISSING'|'REVIEW_REQUIRED'|'UNKNOWN';
export type ReservationEvidenceView={status:'UNKNOWN';heldPaise:null;unknownPaise:null;totalPaise:null;count:null}|{status:'LOCAL_RESERVATION_EVIDENCE';heldPaise:number;unknownPaise:number;totalPaise:number;count:number};
const journalIssues=['RESERVATION_MISSING','INTENT_MISSING','INVALID_INTENT','INVALID_RESERVATION','CANDIDATE_MISMATCH','CANDIDATE_MISSING'] as const;
type JournalIssue=typeof journalIssues[number];
export type JournalIntegrityView={status:'EMPTY'|'LOCAL_JOURNALS_CONSISTENT'|'REVIEW_REQUIRED'|'UNKNOWN';items:{intentId:string;issues:JournalIssue[]}[];reservedPaise:number|null};
export interface RecoveryView{reservationEvidence:ReservationEvidenceView;journalIntegrity:JournalIntegrityView;terminalReceiptStatus:TerminalReceiptRecoveryStatus;linkedTerminalIntentIds:string[];status:'EMPTY'|'UNKNOWN'|'REVIEW_REQUIRED';items:RecoveryItemView[];nativeReceiptStatus:NativeReceiptRecoveryStatus}
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const states=['CLAIMED_UNRESOLVED','ACKNOWLEDGED','PARTIAL_OPEN','FILLED','TERMINAL_PARTIAL','TERMINAL_NO_FILL'];
const stateOrNull=(v:unknown):v is string|null=>v===null||typeof v==='string'&&states.includes(v);
const terminal=(v:string|null)=>v==='FILLED'||v==='TERMINAL_PARTIAL'||v==='TERMINAL_NO_FILL';
function coherent(r:RecoveryItemView):boolean{
 const hasIntent=r.intentState!==null,hasReservation=r.reservationState!==null;
 if(hasReservation!==(r.reservedPaise!==null)||(!hasIntent&&!hasReservation))return false;
 if(!hasIntent||r.intentState==='CLAIMED_UNRESOLVED'){
  if(r.filledQuantity!==null)return false;
 }else if(r.filledQuantity===null||
   ((r.intentState==='ACKNOWLEDGED'||r.intentState==='TERMINAL_NO_FILL')?r.filledQuantity!==0:r.filledQuantity<=0))return false;
 if(!hasIntent||!hasReservation)return r.disposition==='ORPHAN_REVIEW_REQUIRED';
 if(r.intentState!=='CLAIMED_UNRESOLVED'&&r.reservationState!=='UNKNOWN')return false;
 return r.disposition===(terminal(r.intentState)?'TERMINAL_REVIEW_REQUIRED':'RECONCILIATION_REQUIRED');
}
/** UI affordances only; server must independently reauthenticate and revalidate. */
export function recoveryActionEligibility(r:RecoveryItemView,view?:RecoveryView){
 const reconcile=coherent(r)&&r.disposition!=='ORPHAN_REVIEW_REQUIRED';
 return {reconcile,capitalReview:reconcile&&(view?.linkedTerminalIntentIds.includes(r.intentId)===true)&&r.intentState==='TERMINAL_NO_FILL'&&r.filledQuantity===0&&r.reservationState==='UNKNOWN'};
}
const qty=(v:unknown):v is number|null=>v===null||(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0);
export function parseRecoveryResponse(raw:unknown):RecoveryView|null{
 if(!object(raw)||raw.orderAuthorized!==false||raw.capitalReleaseAuthorized!==false||
  (raw.status!=='EMPTY'&&raw.status!=='UNKNOWN'&&raw.status!=='REVIEW_REQUIRED')||
  !Array.isArray(raw.items)||raw.items.length>500)return null;
 if((raw.status==='REVIEW_REQUIRED')!==(raw.items.length>0))return null;
 const items:RecoveryItemView[]=[];
 const seen=new Set<string>();let total=0n;
 for(const r of raw.items){
  if(!object(r)||typeof r.intentId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(r.intentId)||
   !stateOrNull(r.intentState)||!qty(r.filledQuantity)||!qty(r.reservedPaise)||r.reservedPaise===0||
   (r.reservationState!==null&&r.reservationState!=='HELD'&&r.reservationState!=='UNKNOWN')||
   (r.disposition!=='RECONCILIATION_REQUIRED'&&r.disposition!=='TERMINAL_REVIEW_REQUIRED'&&r.disposition!=='ORPHAN_REVIEW_REQUIRED'))return null;
  const item:RecoveryItemView={intentId:r.intentId,intentState:r.intentState,filledQuantity:r.filledQuantity,
   reservedPaise:r.reservedPaise,reservationState:r.reservationState===null?null:String(r.reservationState),disposition:r.disposition};
  if(seen.has(item.intentId)||!coherent(item))return null;
  seen.add(item.intentId);
  total+=BigInt(item.reservedPaise??0);
  if(total>BigInt(Number.MAX_SAFE_INTEGER))return null;
  items.push(item);
 }
 let nativeReceiptStatus:NativeReceiptRecoveryStatus='UNKNOWN';
 if(raw.nativeReceiptRecovery!==undefined){
  const d=raw.nativeReceiptRecovery;
  if(!object(d)||d.orderAuthorized!==false||d.capitalReleaseAuthorized!==false||d.retryAuthorized!==false||d.accountFlatCertified!==false)return null;
  if(d.status!=='EMPTY'&&d.status!=='LOCAL_RECEIPT_MATCHED'&&d.status!=='LEGACY_RECEIPT_MISSING'&&d.status!=='REVIEW_REQUIRED'&&d.status!=='UNKNOWN')return null;
  nativeReceiptStatus=d.status;
 }
 let terminalReceiptStatus:TerminalReceiptRecoveryStatus='UNKNOWN';
 let linkedTerminalIntentIds:string[]=[];
 if(raw.terminalReceiptRecovery!==undefined){
  const d=raw.terminalReceiptRecovery;
  if(!object(d)||d.orderAuthorized!==false||d.capitalReleaseAuthorized!==false||d.retryAuthorized!==false||d.accountFlatCertified!==false||
    !Array.isArray(d.linkedIntentIds)||d.linkedIntentIds.length>500)return null;
  if(d.status!=='EMPTY'&&d.status!=='LOCAL_RECEIPTS_LINKED'&&d.status!=='LEGACY_RECEIPT_MISSING'&&d.status!=='REVIEW_REQUIRED'&&d.status!=='UNKNOWN')return null;
  const linked=new Set<string>();
  for(const id of d.linkedIntentIds){
   if(typeof id!=='string'||linked.has(id)||!items.some(r=>r.intentId===id&&terminal(r.intentState)))return null;
   linked.add(id);
  }
  const terminalCount=items.filter(r=>terminal(r.intentState)).length;
  if((d.status==='EMPTY'&&(terminalCount!==0||linked.size!==0))||
    (d.status==='LOCAL_RECEIPTS_LINKED'&&(terminalCount===0||linked.size!==terminalCount))||
    (d.status==='LEGACY_RECEIPT_MISSING'&&linked.size>=terminalCount)||
    ((d.status==='UNKNOWN'||d.status==='REVIEW_REQUIRED')&&linked.size!==0))return null;
  terminalReceiptStatus=d.status;linkedTerminalIntentIds=[...linked];
 }
 let reservationEvidence:ReservationEvidenceView={status:'UNKNOWN',heldPaise:null,unknownPaise:null,totalPaise:null,count:null};
 if(raw.reservationEvidence!==undefined){
  const d=raw.reservationEvidence;
  if(!object(d)||d.orderAuthorized!==false||d.capitalReleaseAuthorized!==false||d.retryAuthorized!==false||d.brokerMarginPaise!==null)return null;
  if(d.status==='UNKNOWN'){
   if([d.heldPaise,d.unknownPaise,d.totalPaise,d.count].some(v=>v!==null))return null;
  }else if(d.status==='LOCAL_RESERVATION_EVIDENCE'){
   const {heldPaise,unknownPaise,totalPaise,count}=d;
   if(!qty(heldPaise)||heldPaise===null||!qty(unknownPaise)||unknownPaise===null||!qty(totalPaise)||totalPaise===null||!qty(count)||count===null||count>500||
    BigInt(heldPaise)+BigInt(unknownPaise)!==BigInt(totalPaise)||(count===0)!==(totalPaise===0)||totalPaise<count)return null;
   if(raw.status!=='UNKNOWN'){
    const reservations=items.filter(r=>r.reservationState!==null);
    const sumHeld=reservations.filter(r=>r.reservationState==='HELD').reduce((n,r)=>n+BigInt(r.reservedPaise!),0n);
    if(count!==reservations.length||BigInt(totalPaise)!==total||BigInt(heldPaise)!==sumHeld)return null;
   }
   reservationEvidence={status:d.status,heldPaise,unknownPaise,totalPaise,count};
  }else return null;
 }
 let journalIntegrity:JournalIntegrityView={status:'UNKNOWN',items:[],reservedPaise:null};
 if(raw.journalIntegrity!==undefined){
  const d=raw.journalIntegrity;
  if(!object(d)||d.orderAuthorized!==false||d.capitalReleaseAuthorized!==false||d.retryAuthorized!==false||d.accountFlatCertified!==false||
   !Array.isArray(d.items)||d.items.length>500||!qty(d.reservedPaise))return null;
  if(d.status!=='EMPTY'&&d.status!=='LOCAL_JOURNALS_CONSISTENT'&&d.status!=='REVIEW_REQUIRED'&&d.status!=='UNKNOWN')return null;
  const entries:JournalIntegrityView['items']=[],ids=new Set<string>();
  for(const row of d.items){
   if(!object(row)||typeof row.intentId!=='string'||!/^[A-Za-z0-9:_-]{1,128}$/.test(row.intentId)||ids.has(row.intentId)||
    !Array.isArray(row.issues)||row.issues.length>journalIssues.length||new Set(row.issues).size!==row.issues.length||
    row.issues.some(v=>!journalIssues.includes(v as JournalIssue)))return null;
   const issues=row.issues as JournalIssue[];
   if(issues.includes('CANDIDATE_MISSING')&&issues.includes('CANDIDATE_MISMATCH'))return null;
   if(raw.status!=='UNKNOWN'){
    const item=items.find(r=>r.intentId===row.intentId);
    if(!item){if(!issues.includes('INTENT_MISSING')||!issues.includes('RESERVATION_MISSING'))return null;}
    else if(issues.includes('INTENT_MISSING')!==(item.intentState===null)||issues.includes('RESERVATION_MISSING')!==(item.reservationState===null))return null;
   }
   ids.add(row.intentId);entries.push({intentId:row.intentId,issues:[...issues]});
  }
  const hasIssues=entries.some(r=>r.issues.length>0);
  if(d.status==='UNKNOWN'?(entries.length!==0||d.reservedPaise!==null):
   d.status==='EMPTY'?(entries.length!==0||d.reservedPaise!==0):
   d.status==='REVIEW_REQUIRED'?(!hasIssues||d.reservedPaise!==null):
   (entries.length===0||hasIssues||d.reservedPaise===null))return null;
  if(d.status!=='UNKNOWN'&&raw.status!=='UNKNOWN'&&items.some(r=>!ids.has(r.intentId)))return null;
  if(d.status==='EMPTY'||d.status==='LOCAL_JOURNALS_CONSISTENT'){
   if(raw.status!=='UNKNOWN'&&BigInt(d.reservedPaise!)!==total)return null;
   if(reservationEvidence.status==='LOCAL_RESERVATION_EVIDENCE'&&d.reservedPaise!==reservationEvidence.totalPaise)return null;
  }
  journalIntegrity={status:d.status,items:entries,reservedPaise:d.reservedPaise};
 }
 return {status:raw.status,items,nativeReceiptStatus,terminalReceiptStatus,linkedTerminalIntentIds,reservationEvidence,journalIntegrity};
}

export function parseRecoveryAction(raw:unknown,kind:'reconcile'|'capital-review'):{status:string;message:string}|null{
 if(!object(raw)||raw.orderAuthorized!==false||raw.capitalReleaseAuthorized!==false||raw.retryAuthorized!==false||raw.accountFlatCertified!==false)return null;
 if(kind==='reconcile'){
  if(raw.status==='RECORDED'||raw.status==='REPLAY')return {status:raw.status,message:'Local order evidence recorded or already present. All capital retained.'};
  if(raw.status==='UNKNOWN')return {status:raw.status,message:'Order evidence unresolved. Capital retained; no retry.'};
 }else{
  if(raw.recordedAt!==null&&(typeof raw.recordedAt!=='number'||!Number.isSafeInteger(raw.recordedAt)||raw.recordedAt<=0))return null;
  if(raw.status==='REVIEW_REQUIRED'&&raw.recordedAt!==null)return {status:raw.status,message:'Native zero-fill review recorded. Independent reconciliation still required; capital retained.'};
  if(raw.status==='BLOCKED'&&raw.recordedAt!==null)return {status:raw.status,message:'Broker exposure or order evidence blocks release review. Capital retained.'};
  if(raw.status==='UNKNOWN')return {status:raw.status,message:'Capital review unavailable or inconclusive. Capital retained.'};
 }
 return null;
}
