import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {paperId,paperReason,validManualPaperLeg} from './paperManualMutation.js';
import {commitUnchangedPaperAdmission} from './paperAdmissionSnapshot.js';

const MAX_RECEIPTS=10000;
export const validPaperRequestKey=(key:unknown):key is string=>typeof key==='string'&&/^[A-Za-z0-9_-]{16,96}$/.test(key);
const validOwner=(owner:string)=>paperId(owner)&&owner!=='GLOBAL';
export function initPaperAdmissionReceipts(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS paper_admission_receipts_v1(
 owner TEXT NOT NULL, request_key TEXT NOT NULL, request_hash TEXT NOT NULL,
 group_id TEXT NOT NULL, position_ids TEXT NOT NULL, accepted_at TEXT NOT NULL,
 PRIMARY KEY(owner,request_key));`);
}
/** Hash only fields that determine the legacy manual paper admission. */
export function paperAdmissionRequestHash(symbol:unknown,name:unknown,legs:unknown){
 if(!Array.isArray(legs)||legs.length<1||legs.length>20||!legs.every(validManualPaperLeg)||
 (symbol!==undefined&&(typeof symbol!=='string'||!/^[A-Z0-9:_-]{1,40}$/.test(symbol)))||
 (name!==undefined&&!paperReason(name)))throw Error('PAPER_REQUEST_INVALID');
 return createHash('sha256').update(JSON.stringify([symbol||'NIFTY',name||(legs.length===1?`Single ${legs[0].type}`:`Multi-Leg Strategy (${legs.length} legs)`),legs.map(l=>[
 l.action,l.type,Number(l.strikePrice),Number(l.quantity),Number(l.lotSize),Number(l.currentLtp),
 l.expiry||'CURRENT',l.legLabel||l.customLabel||`${l.action} ${l.type} ${l.strikePrice}`,l.product||'NRML'
 ])])).digest('hex');
}
type Receipt={requestKey:string;requestHash:string;strategyGroupId:string;positionIds:string[];acceptedAt:string;status:'HISTORICAL_PAPER_ADMISSION'};
export function readPaperAdmissionReceipt(db:Database.Database,owner:string,key:string):Receipt|null{
 if(!validOwner(owner)||!validPaperRequestKey(key))throw Error('PAPER_RECEIPT_INVALID_IDENTITY');
 const r=db.prepare('SELECT request_hash,group_id,position_ids,accepted_at FROM paper_admission_receipts_v1 WHERE owner=? AND request_key=?').get(owner,key) as {request_hash:string;group_id:string;position_ids:string;accepted_at:string}|undefined;
 if(!r)return null;
 const ids:unknown=JSON.parse(r.position_ids);
 if(!/^[a-f0-9]{64}$/.test(r.request_hash)||!paperId(r.group_id)||!Array.isArray(ids)||ids.length<1||ids.length>20||!ids.every(paperId)||new Set(ids).size!==ids.length||
 typeof r.accepted_at!=='string'||!Number.isFinite(Date.parse(r.accepted_at)))throw Error('PAPER_RECEIPT_CORRUPT');
 return {requestKey:key,requestHash:r.request_hash,strategyGroupId:r.group_id,positionIds:ids,acceptedAt:r.accepted_at,status:'HISTORICAL_PAPER_ADMISSION'};
}
export function checkPaperAdmissionReceipt(db:Database.Database,owner:string,key:string,hash:string){
 const r=readPaperAdmissionReceipt(db,owner,key);
 if(r&&r.requestHash!==hash)throw Error('PAPER_REQUEST_KEY_CONFLICT');
 return r;
}
/** Exact receipt and paper positions commit together, even across SQLite connections. */
export function commitPaperAdmissionWithReceipt(db:Database.Database,owner:string,key:string,hash:string,ledgerDigest:string,groupId:string,ids:string[],write:()=>void){
 if(!validOwner(owner)||!validPaperRequestKey(key)||!/^[a-f0-9]{64}$/.test(hash)||!paperId(groupId)||
 !Array.isArray(ids)||ids.length<1||ids.length>20||!ids.every(paperId)||new Set(ids).size!==ids.length)throw Error('PAPER_RECEIPT_INVALID_REQUEST');
 return db.transaction(()=>{
  const existing=checkPaperAdmissionReceipt(db,owner,key,hash);
  if(existing)return {receipt:existing,replayed:true};
  const count=db.prepare('SELECT COUNT(*) FROM paper_admission_receipts_v1 WHERE owner=?').pluck().get(owner) as number;
  if(!Number.isSafeInteger(count)||count>=MAX_RECEIPTS)throw Error('PAPER_RECEIPT_CAPACITY');
  return commitUnchangedPaperAdmission(db,owner,ledgerDigest,ids.length,()=>{
   write();
   const position=db.prepare('SELECT user_id,status,strategy_group_id FROM paper_positions WHERE id=?');
   for(const id of ids){
    const saved=position.get(id) as {user_id:string;status:string;strategy_group_id:string}|undefined;
    if(!saved||saved.user_id!==owner||saved.status!=='OPEN'||saved.strategy_group_id!==groupId)throw Error('PAPER_RECEIPT_POSITION_UNCONFIRMED');
   }
   const acceptedAt=new Date().toISOString();
   if(db.prepare('INSERT INTO paper_admission_receipts_v1(owner,request_key,request_hash,group_id,position_ids,accepted_at) VALUES(?,?,?,?,?,?)').run(owner,key,hash,groupId,JSON.stringify(ids),acceptedAt).changes!==1)throw Error('PAPER_RECEIPT_WRITE_UNCONFIRMED');
   const receipt=readPaperAdmissionReceipt(db,owner,key);
   if(!receipt||receipt.requestHash!==hash||receipt.strategyGroupId!==groupId||receipt.acceptedAt!==acceptedAt||JSON.stringify(receipt.positionIds)!==JSON.stringify(ids))throw Error('PAPER_RECEIPT_WRITE_UNCONFIRMED');
   return {receipt,replayed:false};
  });
 }).immediate();
}
