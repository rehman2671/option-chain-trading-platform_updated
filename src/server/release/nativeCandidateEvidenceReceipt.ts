import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';

/** Local evidence receipt. Hashes bind the observed evidence to the original
 * candidate; they are not a signed historical archive, external timestamp,
 * broker acknowledgment, or protection from privileged database rewriting. */
type Row={account_scope:string;intent_id:string;owner_id:string;auth_epoch:number;session_version:number;
 candidate_hash:string;equity_hash:string;greek_hash:string;prepared_at:number;receipt_hash:string};
type State={status:'EMPTY'}|{status:'RECORDED';row:Row};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const hex=(x:unknown)=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const receiptHash=(r:Omit<Row,'receipt_hash'>)=>hash(['native-candidate-evidence-v1',r.account_scope,r.intent_id,r.owner_id,
 r.auth_epoch,r.session_version,r.candidate_hash,r.equity_hash,r.greek_hash,r.prepared_at]);
export function initNativeCandidateEvidenceReceipt(db:Database.Database):void{
 db.exec(`CREATE TABLE IF NOT EXISTS native_candidate_evidence_v1(
 account_scope TEXT NOT NULL PRIMARY KEY,intent_id TEXT NOT NULL,owner_id TEXT NOT NULL,
 auth_epoch INTEGER NOT NULL,session_version INTEGER NOT NULL,candidate_hash TEXT NOT NULL,
 equity_hash TEXT NOT NULL,greek_hash TEXT NOT NULL,prepared_at INTEGER NOT NULL,receipt_hash TEXT NOT NULL)`);
}
const candidates=(db:Database.Database,account:string)=>db.prepare('SELECT * FROM candidate_preparation_v1 WHERE account_scope=? LIMIT 2').all(account) as Record<string,unknown>[];
/** Native preparation intentionally refuses preexisting legacy claims without
 * an original evidence receipt; never backfill using new evidence on replay. */
export function readNativeCandidateEvidence(db:Database.Database,account:string,owner:string,now:number):State|null{
 try{
  if(!id(account)||!id(owner)||!Number.isSafeInteger(now)||now<=0)return null;
  const rows=candidates(db,account);
  const receipts=db.prepare('SELECT * FROM native_candidate_evidence_v1 WHERE account_scope=? LIMIT 2').all(account) as Row[];
  if(rows.length===0&&receipts.length===0)return {status:'EMPTY'};
  if(rows.length!==1||receipts.length!==1)return null;
  const c=rows[0],r=receipts[0];
  if(r.account_scope!==account||r.owner_id!==owner||c.owner_id!==owner||c.account_scope!==account||
   !id(r.intent_id)||r.intent_id!==c.intent_id||!Number.isSafeInteger(r.auth_epoch)||r.auth_epoch<=0||r.auth_epoch!==c.auth_epoch||
   !Number.isSafeInteger(r.session_version)||r.session_version<0||r.session_version!==c.session_version||
   !Number.isSafeInteger(r.prepared_at)||r.prepared_at<=0||r.prepared_at>now||
   typeof c.observed_at!=='number'||!Number.isSafeInteger(c.observed_at)||c.observed_at<=0||c.observed_at>r.prepared_at||
   ![r.candidate_hash,r.equity_hash,r.greek_hash,r.receipt_hash].every(hex)||r.candidate_hash!==hash(c)||r.receipt_hash!==receiptHash(r))return null;
  return {status:'RECORDED',row:r};
 }catch{return null;}
}
/** Only within the coordinator's outer transaction after PREPARED. Throws
 * on any failure so all candidate/intent/reservation writes roll back. */
export function writeNativeCandidateEvidence(db:Database.Database,account:string,owner:string,intent:string,
 epoch:number,session:number,equity:string,greek:string,now:number):void{
 if(!db.inTransaction||!hex(equity)||!hex(greek))throw Error('NATIVE_EVIDENCE_WRITE_CONTEXT_INVALID');
 const rows=candidates(db,account);
 if(rows.length!==1||rows[0].intent_id!==intent||rows[0].owner_id!==owner||rows[0].auth_epoch!==epoch||rows[0].session_version!==session)
  throw Error('NATIVE_EVIDENCE_CANDIDATE_MISMATCH');
 const fields:Omit<Row,'receipt_hash'>={account_scope:account,intent_id:intent,owner_id:owner,auth_epoch:epoch,session_version:session,
  candidate_hash:hash(rows[0]),equity_hash:equity,greek_hash:greek,prepared_at:now};
 const row:Row={...fields,receipt_hash:receiptHash(fields)};
 const saved=db.prepare('INSERT INTO native_candidate_evidence_v1(account_scope,intent_id,owner_id,auth_epoch,session_version,candidate_hash,equity_hash,greek_hash,prepared_at,receipt_hash) VALUES(?,?,?,?,?,?,?,?,?,?)').run(...Object.values(row));
 const actual=readNativeCandidateEvidence(db,account,owner,now);
 if(saved.changes!==1||actual?.status!=='RECORDED'||JSON.stringify(actual.row)!==JSON.stringify(row))throw Error('NATIVE_EVIDENCE_RECEIPT_UNCONFIRMED');
}

export type NativeReceiptRecoveryStatus='EMPTY'|'LOCAL_RECEIPT_MATCHED'|'LEGACY_RECEIPT_MISSING'|'REVIEW_REQUIRED'|'UNKNOWN';
/** Owner-bound local diagnostic only. Do not expose raw account IDs, signatures,
 * hashes or receipt rows to the browser. Legacy candidates remain reviewable;
 * never infer account flatness, successful dispatch, or release eligibility. */
export function inspectNativeReceiptRecovery(db:Database.Database,account:string,owner:string,now:number){
 const out=(status:NativeReceiptRecoveryStatus)=>({status,orderAuthorized:false as const,capitalReleaseAuthorized:false as const,
  retryAuthorized:false as const,accountFlatCertified:false as const});
 if(!id(account)||!id(owner)||owner==='GLOBAL'||!Number.isSafeInteger(now)||now<=0)return out('UNKNOWN');
 try{return db.transaction(()=>{
  const rows=candidates(db,account);
  const receipts=db.prepare('SELECT owner_id FROM native_candidate_evidence_v1 WHERE account_scope=? LIMIT 2').all(account) as {owner_id:string}[];
  if(rows.some(r=>r.owner_id!==owner)||receipts.some(r=>r.owner_id!==owner))return out('UNKNOWN');
  const state=readNativeCandidateEvidence(db,account,owner,now);
  if(state?.status==='EMPTY')return out('EMPTY');
  if(state?.status==='RECORDED')return out('LOCAL_RECEIPT_MATCHED');
  if(rows.length===1&&receipts.length===0)return out('LEGACY_RECEIPT_MISSING');
  return out('REVIEW_REQUIRED');
 })();}catch{return out('UNKNOWN');}
}

/** Compare-only snapshot for non-dispatch recovery. Missing legacy rows and
 * stable corrupt evidence remain reviewable, never certified. Schema/read
 * failure, mixed owner or excessive cardinality fails closed. */
export function fingerprintRecoveryCandidateEvidence(db:Database.Database,account:string,owner:string):string|null{
 if(!id(account)||!id(owner)||owner==='GLOBAL')return null;
 try{return db.transaction(()=>{
  const read=(table:'candidate_preparation_v1'|'native_candidate_evidence_v1')=>
   db.prepare('SELECT * FROM '+table+' WHERE account_scope=? ORDER BY intent_id LIMIT 501').all(account) as Record<string,unknown>[];
  const candidates=read('candidate_preparation_v1'),receipts=read('native_candidate_evidence_v1');
  if(candidates.length>500||receipts.length>1||[...candidates,...receipts].some(r=>r.account_scope!==account||r.owner_id!==owner||!id(r.intent_id)))return null;
  return hash(['recovery-candidate-snapshot-v1',account,owner,candidates,receipts]);
 })();}catch{return null;}
}
