import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {reconcileOrderEvidence,type OrderIntentEvidence,type OrderEvidence} from './brokerOrderReconciliationEvidence.js';

/** Isolated persistence primitive: no broker dispatch, retry, capital release or account-flat authority.
 * The future gateway must independently authenticate account/owner and broker evidence. */
export interface DurableIntent {
  accountScope:string; ownerId:string; intentId:string; instrumentKey:string;
  product:'I'|'D'; side:'BUY'|'SELL'; quantity:number; tag:string;
}
type Outcome={status:'CLAIMED'|'REPLAY'|'RECORDED'|'DENIED';reason:string;orderAuthorized:false};
const outcome=(status:Outcome['status'],reason:string):Outcome=>({status,reason,orderAuthorized:false});
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const valid=(i:DurableIntent)=>!!i&&id(i.accountScope)&&id(i.ownerId)&&id(i.intentId)&&
  typeof i.instrumentKey==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]+$/.test(i.instrumentKey)&&
  ['I','D'].includes(i.product)&&['BUY','SELL'].includes(i.side)&&Number.isSafeInteger(i.quantity)&&i.quantity>0&&
  typeof i.tag==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(i.tag);
type Row={owner_id:string;instrument_key:string;product:string;side:string;quantity:number;tag:string;broker_order_id:string|null;state:string;filled_quantity:number|null;terminal:number;observed_at:number};
/** Existing persisted rows must be internally consistent before replay or mutation. */
export function validStoredIntentState(r:{state:string;broker_order_id:string|null;filled_quantity:number|null;terminal:number;quantity:number;observed_at:number},now:number):boolean{
 if(!Number.isSafeInteger(r.quantity)||r.quantity<=0||!Number.isSafeInteger(r.observed_at)||r.observed_at<=0||r.observed_at>now)return false;
 if(r.state==='CLAIMED_UNRESOLVED')return r.broker_order_id===null&&r.filled_quantity===null&&r.terminal===0;
 if(typeof r.broker_order_id!=='string'||!/^[A-Za-z0-9-]{1,128}$/.test(r.broker_order_id)||!Number.isSafeInteger(r.filled_quantity)||r.filled_quantity===null||r.filled_quantity<0||r.filled_quantity>r.quantity)return false;
 const filled=r.filled_quantity;
 switch(r.state){
  case 'ACKNOWLEDGED':return filled===0&&r.terminal===0;
  case 'PARTIAL_OPEN':return filled>0&&filled<r.quantity&&r.terminal===0;
  case 'FILLED':return filled===r.quantity&&r.terminal===1;
  case 'TERMINAL_PARTIAL':return filled>0&&filled<r.quantity&&r.terminal===1;
  case 'TERMINAL_NO_FILL':return filled===0&&r.terminal===1;
  default:return false;
 }
}
const same=(r:Row,i:DurableIntent)=>r.owner_id===i.ownerId&&r.instrument_key===i.instrumentKey&&r.product===i.product&&r.side===i.side&&r.quantity===i.quantity&&r.tag===i.tag;
const read=(db:Database.Database,i:DurableIntent)=>db.prepare('SELECT * FROM execution_intent_v1 WHERE account_scope=? AND intent_id=?').get(i.accountScope,i.intentId) as Row|undefined;
/** Canonical local fingerprint of already validated terminal evidence.
 * Not a signed broker archive; do not infer source completeness or release. */
function terminalFingerprint(i:OrderIntentEvidence,e:OrderEvidence,detail:unknown,trades:unknown):string{
 const d=detail as Record<string,unknown>;
 const rows=(trades as Record<string,unknown>[]).map(t=>[t.trade_id,t.exchange_order_id,t.quantity,Number(t.average_price)])
  .sort((a,b)=>String(a[0])<String(b[0])?-1:String(a[0])>String(b[0])?1:0);
 return createHash('sha256').update(JSON.stringify(['terminal-order-evidence-v1',i.orderId,i.instrumentKey,i.product,i.side,i.quantity,i.tag,
  e.status,e.filledQuantity,e.pendingQuantity,d.exchange_order_id||null,rows])).digest('hex');
}
type TerminalReceipt={owner_id:string;order_id:string;evidence_hash:string;recorded_at:number};
const terminalReceipt=(db:Database.Database,i:DurableIntent)=>db.prepare('SELECT owner_id,order_id,evidence_hash,recorded_at FROM execution_terminal_evidence_v1 WHERE account_scope=? AND intent_id=?').get(i.accountScope,i.intentId) as TerminalReceipt|undefined;
export function initDurableOrderIntentLedger(db:Database.Database):void{
  db.exec(`CREATE TABLE IF NOT EXISTS execution_intent_v1(
    account_scope TEXT NOT NULL,owner_id TEXT NOT NULL,intent_id TEXT NOT NULL,instrument_key TEXT NOT NULL,
    product TEXT NOT NULL,side TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),tag TEXT NOT NULL,
    broker_order_id TEXT,state TEXT NOT NULL,filled_quantity INTEGER,terminal INTEGER NOT NULL DEFAULT 0,
    observed_at INTEGER NOT NULL,PRIMARY KEY(account_scope,intent_id),UNIQUE(account_scope,tag),UNIQUE(account_scope,broker_order_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS execution_terminal_evidence_v1(account_scope TEXT NOT NULL,intent_id TEXT NOT NULL,owner_id TEXT NOT NULL,order_id TEXT NOT NULL,evidence_hash TEXT NOT NULL,recorded_at INTEGER NOT NULL,PRIMARY KEY(account_scope,intent_id))`);
}
export function claimDurableIntent(db:Database.Database,i:DurableIntent,now:number):Outcome{
  if(!valid(i)||!Number.isSafeInteger(now)||now<=0)return outcome('DENIED','INVALID_INTENT');
  try{return db.transaction(()=>{
    const old=read(db,i);
    if(!old&&terminalReceipt(db,i))return outcome('DENIED','ORPHAN_TERMINAL_EVIDENCE');
    if(old)return same(old,i)&&validStoredIntentState(old,now)?outcome('REPLAY','Existing durable intent; never resubmit'):outcome('DENIED','INTENT_CONFLICT');
    const w=db.prepare(`INSERT INTO execution_intent_v1(account_scope,owner_id,intent_id,instrument_key,product,side,quantity,tag,state,observed_at)
      VALUES(?,?,?,?,?,?,?,?,'CLAIMED_UNRESOLVED',?)`).run(i.accountScope,i.ownerId,i.intentId,i.instrumentKey,i.product,i.side,i.quantity,i.tag,now);
    const saved=read(db,i);
    if(w.changes!==1||!saved||!same(saved,i)||saved.state!=='CLAIMED_UNRESOLVED'||saved.observed_at!==now||!validStoredIntentState(saved,now))throw Error('UNCONFIRMED_WRITE');
    return outcome('CLAIMED','Durable unresolved intent; no dispatch authority');
  }).immediate();}catch{return outcome('DENIED','INTENT_STORAGE_OR_IDENTITY_CONFLICT');}
}
/** Record evidence against the immutable intent, with no inferred terminal outcome.
 * A contradiction remains unresolved; callers must obtain new broker evidence. */
export function recordIntentEvidence(db:Database.Database,i:DurableIntent,orderId:string,detail:unknown,trades:unknown,now:number):Outcome{
  if(!valid(i)||typeof orderId!=='string'||!Number.isSafeInteger(now)||now<=0)return outcome('DENIED','INVALID_EVIDENCE_INPUT');
  const expected:OrderIntentEvidence={orderId,instrumentKey:i.instrumentKey,product:i.product,side:i.side,quantity:i.quantity,tag:i.tag};
  const evidence:OrderEvidence=reconcileOrderEvidence(expected,detail,trades);
  if(evidence.status==='UNKNOWN'||evidence.filledQuantity===null)return outcome('DENIED','BROKER_EVIDENCE_UNVERIFIED');
  try{return db.transaction(()=>{
    const old=read(db,i);
    if(!old||!same(old,i)||!validStoredIntentState(old,now)||now<old.observed_at||(old.broker_order_id!==null&&old.broker_order_id!==orderId)||
      (old.filled_quantity!==null&&evidence.filledQuantity!<old.filled_quantity))return outcome('DENIED','INTENT_EVIDENCE_CONFLICT');
    const receipt=terminalReceipt(db,i);
    const fingerprint=evidence.terminal?terminalFingerprint(expected,evidence,detail,trades):null;
    if(old.terminal===1)return old.state===evidence.status&&old.filled_quantity===evidence.filledQuantity&&receipt&&
      receipt.owner_id===i.ownerId&&receipt.order_id===orderId&&receipt.recorded_at===old.observed_at&&receipt.evidence_hash===fingerprint?
      outcome('REPLAY','Original terminal evidence matches'):outcome('DENIED','TERMINAL_EVIDENCE_CONFLICT');
    if(receipt)return outcome('DENIED','ORPHAN_TERMINAL_EVIDENCE');
    const w=db.prepare(`UPDATE execution_intent_v1 SET broker_order_id=?,state=?,filled_quantity=?,terminal=?,observed_at=?
      WHERE account_scope=? AND intent_id=? AND owner_id=? AND terminal=0`).run(orderId,evidence.status,evidence.filledQuantity,evidence.terminal?1:0,now,i.accountScope,i.intentId,i.ownerId);
    const saved=read(db,i);
    if(w.changes!==1||!saved||!same(saved,i)||saved.observed_at!==now||!validStoredIntentState(saved,now)||saved.state!==evidence.status||saved.filled_quantity!==evidence.filledQuantity||saved.broker_order_id!==orderId||saved.terminal!==(evidence.terminal?1:0))throw Error('UNCONFIRMED_EVIDENCE');
    if(fingerprint){
     const w=db.prepare('INSERT INTO execution_terminal_evidence_v1 VALUES(?,?,?,?,?,?)').run(i.accountScope,i.intentId,i.ownerId,orderId,fingerprint,now);
     const actual=terminalReceipt(db,i),final=read(db,i);
     if(w.changes!==1||!actual||actual.owner_id!==i.ownerId||actual.order_id!==orderId||actual.evidence_hash!==fingerprint||
       actual.recorded_at!==now||JSON.stringify(final)!==JSON.stringify(saved))throw Error('UNCONFIRMED_TERMINAL_RECEIPT');
    }else if(terminalReceipt(db,i))throw Error('UNEXPECTED_TERMINAL_RECEIPT');
    return outcome('RECORDED','Local order evidence only; no retry or release authority');
  }).immediate();}catch{return outcome('DENIED','EVIDENCE_STORAGE_OR_IDENTITY_CONFLICT');}
}

/** Compare-only snapshot of original terminal receipt metadata, joined to
 * owner-bound durable intents. Missing legacy receipts remain readable but
 * cannot satisfy requireIntent. No external history or release certification. */
export function fingerprintTerminalReceiptScope(db:Database.Database,account:string,owner:string,now:number,
 options:{excludeIntent?:string;requireIntent?:string}={}):string|null{
 if(!id(account)||!id(owner)||owner==='GLOBAL'||!Number.isSafeInteger(now)||now<=0||
   (options.excludeIntent!==undefined&&!id(options.excludeIntent))||(options.requireIntent!==undefined&&!id(options.requireIntent)))return null;
 try{return db.transaction(()=>{
  const rows=db.prepare(`SELECT t.*,i.owner_id AS intent_owner,i.broker_order_id,i.state,i.terminal,i.filled_quantity,i.quantity,i.observed_at
    FROM execution_terminal_evidence_v1 t LEFT JOIN execution_intent_v1 i
    ON i.account_scope=t.account_scope AND i.intent_id=t.intent_id
    WHERE t.account_scope=? ORDER BY t.intent_id LIMIT 501`).all(account) as (TerminalReceipt&{
      account_scope:string;intent_id:string;intent_owner:string|null;broker_order_id:string|null;state:string;terminal:number;filled_quantity:number|null;quantity:number;observed_at:number})[];
  if(rows.length>500||rows.some(r=>r.account_scope!==account||r.owner_id!==owner||r.intent_owner!==owner||!id(r.intent_id)||
    r.terminal!==1||!validStoredIntentState(r,now)||r.order_id!==r.broker_order_id||
    !/^[a-f0-9]{64}$/.test(r.evidence_hash)||r.recorded_at!==r.observed_at))return null;
  if(options.requireIntent!==undefined&&!rows.some(r=>r.intent_id===options.requireIntent))return null;
  return createHash('sha256').update(JSON.stringify(['terminal-recovery-scope-v1',account,owner,
    rows.filter(r=>r.intent_id!==options.excludeIntent)])).digest('hex');
 })();}catch{return null;}
}

/** Redacted local terminal receipt inventory. Metadata linkage is not proof
 * of the original broker payload or independent account reconciliation. */
export function inspectTerminalReceiptRecovery(db:Database.Database,account:string,owner:string,now:number){
 type Status='EMPTY'|'LOCAL_RECEIPTS_LINKED'|'LEGACY_RECEIPT_MISSING'|'REVIEW_REQUIRED'|'UNKNOWN';
 const out=(status:Status,linkedIntentIds:string[]=[])=>({status,linkedIntentIds,orderAuthorized:false as const,
  capitalReleaseAuthorized:false as const,retryAuthorized:false as const,accountFlatCertified:false as const});
 if(!id(account)||!id(owner)||owner==='GLOBAL'||!Number.isSafeInteger(now)||now<=0)return out('UNKNOWN');
 try{return db.transaction(()=>{
  const intents=db.prepare('SELECT * FROM execution_intent_v1 WHERE account_scope=? ORDER BY intent_id LIMIT 501').all(account) as (Row&{intent_id:string})[];
  const receipts=db.prepare('SELECT intent_id,owner_id FROM execution_terminal_evidence_v1 WHERE account_scope=? ORDER BY intent_id LIMIT 501').all(account) as {intent_id:string;owner_id:string}[];
  if(intents.length>500||receipts.length>500||[...intents,...receipts].some(r=>r.owner_id!==owner||!id(r.intent_id)))return out('UNKNOWN');
  if(intents.some(r=>!validStoredIntentState(r,now))||!fingerprintTerminalReceiptScope(db,account,owner,now))return out('REVIEW_REQUIRED');
  const terminal=intents.filter(r=>r.terminal===1);
  const linked=receipts.map(r=>r.intent_id);
  if(terminal.some(r=>!linked.includes(r.intent_id)))return out('LEGACY_RECEIPT_MISSING',linked);
  return out(terminal.length?'LOCAL_RECEIPTS_LINKED':'EMPTY',linked);
 })();}catch{return out('UNKNOWN');}
}
