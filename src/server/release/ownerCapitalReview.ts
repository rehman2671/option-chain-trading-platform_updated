import type Database from 'better-sqlite3';
import {fingerprintRecoveryCandidateEvidence} from './nativeCandidateEvidenceReceipt.js';
import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal,type NativeConnectionIdentity} from './serverBrokerOwnerBinding.js';
import {validOrderIntent,type OrderIntentEvidence} from './brokerOrderReconciliationEvidence.js';
import {fingerprintTerminalReceiptScope,validStoredIntentState} from './durableOrderIntentLedger.js';
import {fingerprintOwnerAccountJournal} from './entryPreparationJournal.js';
import type {ReleaseReview} from './brokerCapitalReleaseReview.js';
export interface OwnerCapitalReviewProvider{
 getLiveConnectionStatus:()=>{isConnected:boolean;userId?:string};
 getBrokerAuthEpoch:()=>number;
 getBrokerCapitalReleaseReview:(account:string,epoch:number,intent:OrderIntentEvidence)=>Promise<ReleaseReview>;
}
export type OwnerCapitalReview={status:'REVIEW_REQUIRED'|'BLOCKED'|'UNKNOWN'|'DENIED';reason:string;recordedAt:number|null;
 capitalReleaseAuthorized:false;retryAuthorized:false;accountFlatCertified:false;orderAuthorized:false};
const out=(status:OwnerCapitalReview['status'],reason:string,recordedAt:number|null=null):OwnerCapitalReview=>
 ({status,reason,recordedAt,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false,orderAuthorized:false});
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
function connection(p:OwnerCapitalReviewProvider):NativeConnectionIdentity{
 const s=p.getLiveConnectionStatus();return {isConnected:s.isConnected,userId:s.userId,authEpoch:p.getBrokerAuthEpoch()};
}
type Target={account:string;epoch:number;owner:string;intent:OrderIntentEvidence;observedAt:number;amount:number;reservationState:string;reservationCreatedAt:number;accountFingerprint:string;candidateFingerprint:string;terminalFingerprint:string;};
function target(db:Database.Database,p:VerifiedPrincipal,c:NativeConnectionIdentity,intentId:string,now:number):Target|null{
 const user=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 const b=resolveServerBrokerOwnerBinding(p,user?.session_version??null,c,process.env.BROKER_PREPARATION_OWNER_MAP,now);
 if(!b)return null;
 const r=db.prepare(`SELECT i.*,r.amount_paise,r.state AS reservation_state,r.created_at AS reservation_created_at FROM execution_intent_v1 i
 JOIN capital_reservation_v1 r ON r.account_scope=i.account_scope AND r.intent_id=i.intent_id AND r.owner_id=i.owner_id
 WHERE i.account_scope=? AND i.owner_id=? AND i.intent_id=?`).get(b.accountId,b.ownerId,intentId) as any;
 if(!r||!validStoredIntentState(r,now)||!Number.isSafeInteger(r.reservation_created_at)||r.reservation_created_at<=0||r.reservation_created_at>r.observed_at||r.state!=='TERMINAL_NO_FILL'||r.terminal!==1||r.filled_quantity!==0||
  !Number.isSafeInteger(r.amount_paise)||r.amount_paise<=0||r.reservation_state!=='UNKNOWN'||
  !Number.isSafeInteger(r.observed_at)||r.observed_at<=0||r.observed_at>now)return null;
 const intent:OrderIntentEvidence={orderId:r.broker_order_id,instrumentKey:r.instrument_key,product:r.product,side:r.side,quantity:r.quantity,tag:r.tag};
 if(!validOrderIntent(intent))return null;
 const accountFingerprint=fingerprintOwnerAccountJournal(db,b.accountId,b.ownerId,now);
 const candidateFingerprint=fingerprintRecoveryCandidateEvidence(db,b.accountId,b.ownerId);
 const terminalFingerprint=fingerprintTerminalReceiptScope(db,b.accountId,b.ownerId,now,{requireIntent:intentId});
 if(!accountFingerprint||!candidateFingerprint||!terminalFingerprint)return null;
 return {account:b.accountId,epoch:b.authEpoch,owner:b.ownerId,intent,observedAt:r.observed_at,amount:r.amount_paise,reservationState:r.reservation_state,reservationCreatedAt:r.reservation_created_at,accountFingerprint,candidateFingerprint,terminalFingerprint};
}
export function initOwnerCapitalReview(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS owner_capital_review_v1(
 account_scope TEXT NOT NULL,owner_id TEXT NOT NULL,intent_id TEXT NOT NULL,
 session_version INTEGER NOT NULL,auth_epoch INTEGER NOT NULL,order_id TEXT NOT NULL,
 intent_observed_at INTEGER NOT NULL,reserved_paise INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('REVIEW_REQUIRED','BLOCKED','UNKNOWN')),
 recorded_at INTEGER NOT NULL,PRIMARY KEY(account_scope,intent_id))`);
}
type ReviewRow={account_scope:string;owner_id:string;intent_id:string;session_version:number;auth_epoch:number;order_id:string;intent_observed_at:number;reserved_paise:number;status:'REVIEW_REQUIRED'|'BLOCKED'|'UNKNOWN';recorded_at:number};
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
/** Bounded local review metadata only. Old session versions remain historical,
 * but malformed, foreign-owner and future-dated rows are never overwritten. */
function reviewScope(db:Database.Database,account:string,owner:string,now:number):ReviewRow[]|null{
 const rows=db.prepare('SELECT * FROM owner_capital_review_v1 WHERE account_scope=? ORDER BY intent_id LIMIT 501').all(account) as ReviewRow[];
 if(rows.length>500||rows.some(r=>r.account_scope!==account||r.owner_id!==owner||!id(r.intent_id)||
  !Number.isSafeInteger(r.session_version)||r.session_version<0||!positive(r.auth_epoch)||
  typeof r.order_id!=='string'||!/^[A-Za-z0-9-]{1,128}$/.test(r.order_id)||
  !positive(r.intent_observed_at)||!positive(r.reserved_paise)||!positive(r.recorded_at)||
  r.recorded_at<r.intent_observed_at||r.recorded_at>now||!['REVIEW_REQUIRED','BLOCKED','UNKNOWN'].includes(r.status)))return null;
 return rows;
}
/** Latest review only; no authority to mutate reservations, retry or certify flatness.
 * Bind server-derived owner and exact durable terminal no-fill identity before
 * native read, then recheck unchanged target and active session inside SQLite.
 * Even a successful review is non-atomic native evidence, not release approval. */
export async function reviewOwnerCapital(db:Database.Database,principal:VerifiedPrincipal,provider:OwnerCapitalReviewProvider,intentId:string,clock:()=>number=Date.now):Promise<OwnerCapitalReview>{
 if(!principal||!id(principal.userId)||!id(intentId)||!provider)return out('DENIED','INVALID_REVIEW_REQUEST');
 try{
  const start=clock();
  if(!Number.isSafeInteger(start)||start<=0)return out('UNKNOWN','REVIEW_CLOCK_INVALID');
  const initial=db.transaction(()=>target(db,principal,connection(provider),intentId,start))();
  if(!initial)return out('DENIED','TERMINAL_NO_FILL_TARGET_UNAVAILABLE');
  const originalReviews=reviewScope(db,initial.account,initial.owner,start);
  if(!originalReviews)return out('UNKNOWN','REVIEW_METADATA_UNAVAILABLE');
  const originalSelected=originalReviews.find(r=>r.intent_id===intentId);
  if(originalSelected&&(originalSelected.order_id!==initial.intent.orderId||originalSelected.intent_observed_at!==initial.observedAt||originalSelected.reserved_paise!==initial.amount))
   return out('UNKNOWN','REVIEW_METADATA_IDENTITY_CONFLICT');
  const review=await provider.getBrokerCapitalReleaseReview(initial.account,initial.epoch,{...initial.intent});
  const now=clock();
  if(!Number.isSafeInteger(now)||now<start||now-start>15000)return out('UNKNOWN','REVIEW_EVIDENCE_STALE');
  if(!review||!['REVIEW_REQUIRED','BLOCKED','UNKNOWN'].includes(review.status)||review.capitalReleaseAuthorized!==false||
   review.retryAuthorized!==false||review.accountFlatCertified!==false)return out('UNKNOWN','REVIEW_RESPONSE_INVALID');
  return db.transaction(()=>{
   const current=target(db,principal,connection(provider),intentId,now);
   if(!current||JSON.stringify(initial)!==JSON.stringify(current))return out('DENIED','REVIEW_TARGET_OR_SESSION_CHANGED');
   const currentReviews=reviewScope(db,initial.account,initial.owner,now);
   if(!currentReviews||JSON.stringify(currentReviews)!==JSON.stringify(originalReviews))return out('DENIED','REVIEW_METADATA_CHANGED');
   if(!originalSelected&&currentReviews.length>=500)return out('UNKNOWN','REVIEW_METADATA_CAPACITY');
   const previous=db.prepare('SELECT owner_id,recorded_at FROM owner_capital_review_v1 WHERE account_scope=? AND intent_id=?').get(initial.account,intentId) as {owner_id:string;recorded_at:number}|undefined;
   if(previous&&(previous.owner_id!==initial.owner||!Number.isSafeInteger(previous.recorded_at)||previous.recorded_at<=0||previous.recorded_at>=now))return out('UNKNOWN','REVIEW_CLOCK_OR_OWNER_CONFLICT');
   const w=db.prepare(`INSERT INTO owner_capital_review_v1 VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(account_scope,intent_id) DO UPDATE SET session_version=excluded.session_version,auth_epoch=excluded.auth_epoch,
    order_id=excluded.order_id,intent_observed_at=excluded.intent_observed_at,reserved_paise=excluded.reserved_paise,
    status=excluded.status,recorded_at=excluded.recorded_at`).run(initial.account,initial.owner,intentId,principal.sessionVersion,initial.epoch,
    initial.intent.orderId,initial.observedAt,initial.amount,review.status,now);
   const saved=db.prepare('SELECT * FROM owner_capital_review_v1 WHERE account_scope=? AND intent_id=?').get(initial.account,intentId) as any;
   if(w.changes!==1||!saved||saved.owner_id!==initial.owner||saved.session_version!==principal.sessionVersion||
     saved.auth_epoch!==initial.epoch||saved.order_id!==initial.intent.orderId||saved.intent_observed_at!==initial.observedAt||
     saved.reserved_paise!==initial.amount||saved.status!==review.status||saved.recorded_at!==now)throw Error('REVIEW_WRITE_UNCONFIRMED');
   const final=target(db,principal,connection(provider),intentId,now);
   if(!final||JSON.stringify(initial)!==JSON.stringify(final))throw Error('REVIEW_ACCOUNT_OR_SESSION_CHANGED');
   const finalReviews=reviewScope(db,initial.account,initial.owner,now);
   const expectedReviews:ReviewRow[]=[...originalReviews.filter(r=>r.intent_id!==intentId),{
    account_scope:initial.account,owner_id:initial.owner,intent_id:intentId,session_version:principal.sessionVersion,auth_epoch:initial.epoch,
    order_id:initial.intent.orderId,intent_observed_at:initial.observedAt,reserved_paise:initial.amount,status:review.status,recorded_at:now
   }].sort((a,b)=>a.intent_id<b.intent_id?-1:a.intent_id>b.intent_id?1:0) as ReviewRow[];
   if(!finalReviews||JSON.stringify(finalReviews)!==JSON.stringify(expectedReviews))throw Error('REVIEW_SCOPE_READBACK_UNCONFIRMED');
   return out(review.status,review.status==='REVIEW_REQUIRED'?'INDEPENDENT_RECONCILIATION_REQUIRED':review.status==='BLOCKED'?'BROKER_EXPOSURE_OR_ORDER_BLOCKED':'BROKER_EVIDENCE_UNAVAILABLE',now);
  }).immediate();
 }catch{return out('UNKNOWN','REVIEW_UNAVAILABLE_CAPITAL_RETAINED');}
}
