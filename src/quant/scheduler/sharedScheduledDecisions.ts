import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';

type Row={slot:number;token:string;state:'RUNNING'|'RETURNED'|'FAILED';started_ms:number;finished_ms:number|null};
type Result={status:'RETURNED'|'FAILED'|'ACTIVE_REVIEW_REQUIRED'|'ALREADY_ATTEMPTED'|'UNAVAILABLE';orderAuthorized:false};
const result=(status:Result['status']):Result=>({status,orderAuthorized:false});
const clockValid=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000;
const slot=(n:number)=>Math.floor(n/60000);
const read=(db:Database.Database)=>db.prepare('SELECT slot,token,state,started_ms,finished_ms FROM quant_decision_scheduler_guard_v1 WHERE id=1').get() as Row|undefined;
const valid=(r:Row,now:number)=>Number.isSafeInteger(r.slot)&&r.slot===slot(r.started_ms)&&clockValid(r.started_ms)&&r.started_ms<=now&&
 typeof r.token==='string'&&/^[0-9a-f-]{36}$/.test(r.token)&&
 (r.state==='RUNNING'?r.finished_ms===null:['RETURNED','FAILED'].includes(r.state)&&r.finished_ms!==null&&clockValid(r.finished_ms)&&r.finished_ms>=r.started_ms&&r.finished_ms<=now);
/** Shared-SQLite background candidate evaluation only, not order dispatch.
 * A committed RUNNING marker excludes competing workers across minute slots.
 * No transaction is held across await. Ambiguous interruptions retain the
 * marker indefinitely for operational review; there is no automatic takeover.
 * A known settled callback can be followed by another minute's attempt.
 * RETURNED certifies only callback return, not decision correctness or fills. */
export async function runSharedScheduledDecisions(db:Database.Database,work:()=>Promise<void>,clock:()=>number=Date.now):Promise<Result>{
 try{
  const start=clock();
  if(!clockValid(start)||typeof work!=='function'||db.inTransaction)return result('UNAVAILABLE');
  const token=randomUUID(),minute=slot(start);
  const claim=db.transaction(()=>{
   db.exec(`CREATE TABLE IF NOT EXISTS quant_decision_scheduler_guard_v1(
    id INTEGER PRIMARY KEY CHECK(id=1),slot INTEGER NOT NULL,token TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('RUNNING','RETURNED','FAILED')),
    started_ms INTEGER NOT NULL,finished_ms INTEGER)`);
   const old=read(db);
   if(old){
    if(!valid(old,start))throw Error('DECISION_GUARD_INVALID');
    if(old.state==='RUNNING')return 'ACTIVE_REVIEW_REQUIRED' as const;
    if(old.slot>=minute)return 'ALREADY_ATTEMPTED' as const;
   }
   const w=db.prepare(`INSERT INTO quant_decision_scheduler_guard_v1 VALUES(1,?,?,'RUNNING',?,NULL)
    ON CONFLICT(id) DO UPDATE SET slot=excluded.slot,token=excluded.token,state='RUNNING',started_ms=excluded.started_ms,finished_ms=NULL`).run(minute,token,start);
   const saved=read(db);
   if(w.changes!==1||!saved||!valid(saved,start)||saved.slot!==minute||saved.token!==token||saved.state!=='RUNNING'||saved.started_ms!==start)throw Error('DECISION_CLAIM_UNCONFIRMED');
   return 'CLAIMED' as const;
  }).immediate();
  if(claim!=='CLAIMED')return result(claim);
  let outcome:'RETURNED'|'FAILED'='RETURNED';
  try{await work();}catch{outcome='FAILED';}
  const end=clock();
  if(!clockValid(end)||end<start||db.inTransaction)return result('UNAVAILABLE');
  return db.transaction(()=>{
   const old=read(db);
   if(!old||!valid(old,end)||old.slot!==minute||old.token!==token||old.state!=='RUNNING'||old.started_ms!==start)return result('UNAVAILABLE');
   const w=db.prepare("UPDATE quant_decision_scheduler_guard_v1 SET state=?,finished_ms=? WHERE id=1 AND token=? AND state='RUNNING'").run(outcome,end,token);
   const saved=read(db);
   if(w.changes!==1||!saved||!valid(saved,end)||saved.slot!==minute||saved.token!==token||saved.state!==outcome||saved.started_ms!==start||saved.finished_ms!==end)throw Error('DECISION_COMPLETION_UNCONFIRMED');
   return result(outcome);
  }).immediate();
 }catch{return result('UNAVAILABLE');}
}
/** Read-only operational diagnostic; never clear an active claim or imply
 * that a process is dead merely because its marker is old. */
export function inspectSharedScheduledDecisions(db:Database.Database,now:number){
 const base={orderAuthorized:false as const,automaticTakeoverAuthorized:false as const};
 try{
  if(!clockValid(now))return {...base,status:'UNKNOWN' as const,startedAt:null};
  return db.transaction(()=>{
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quant_decision_scheduler_guard_v1'").get())return {...base,status:'EMPTY' as const,startedAt:null};
   const r=read(db);
   if(!r)return {...base,status:'EMPTY' as const,startedAt:null};
   if(!valid(r,now))return {...base,status:'UNKNOWN' as const,startedAt:null};
   return {...base,status:r.state==='RUNNING'?'ACTIVE_REVIEW_REQUIRED' as const:r.state,startedAt:r.started_ms};
  })();
 }catch{return {...base,status:'UNKNOWN' as const,startedAt:null};}
}
