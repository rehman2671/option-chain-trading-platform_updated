import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runSharedScheduledDecisions,inspectSharedScheduledDecisions} from '../scheduler/sharedScheduledDecisions.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
test('shared async guard excludes competing connection across minute boundaries',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'quant-decisions-'));const path=join(dir,'db');const a=new Database(path),b=new Database(path);
 let release!:()=>void;const gate=new Promise<void>(r=>{release=r});
 try{
  let clock=now,called=0;
  const first=runSharedScheduledDecisions(a,async()=>{called++;assert.equal(a.inTransaction,false);await gate},()=>clock);
  assert.equal(inspectSharedScheduledDecisions(b,now).status,'ACTIVE_REVIEW_REQUIRED');
  assert.equal((await runSharedScheduledDecisions(b,async()=>{called++},()=>now+60000)).status,'ACTIVE_REVIEW_REQUIRED');
  clock=now+60000;release();
  assert.equal((await first).status,'RETURNED');
  assert.equal((await runSharedScheduledDecisions(b,async()=>{called++},()=>clock)).status,'RETURNED');
  assert.equal(called,2);
 }finally{release();a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});
test('settled callback does not repeat in same minute across restart',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'quant-decision-restart-'));const path=join(dir,'db');let db=new Database(path);
 try{
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now)).status,'RETURNED');
  db.close();db=new Database(path);
  assert.equal((await runSharedScheduledDecisions(db,async()=>{throw Error('must not run')},()=>now+1)).status,'ALREADY_ATTEMPTED');
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now+60000)).status,'RETURNED');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('known rejected callback cannot retry in same minute but next minute may run',async()=>{
 const db=new Database(':memory:');try{
  assert.equal((await runSharedScheduledDecisions(db,async()=>{throw Error('known failure')},()=>now)).status,'FAILED');
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now+1)).status,'ALREADY_ATTEMPTED');
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now+60000)).status,'RETURNED');
 }finally{db.close();}
});
test('unconfirmed completion retains active marker without automatic takeover',async()=>{
 const db=new Database(':memory:');try{
  const first=await runSharedScheduledDecisions(db,async()=>{db.exec("CREATE TRIGGER ignore_completion BEFORE UPDATE ON quant_decision_scheduler_guard_v1 BEGIN SELECT RAISE(IGNORE); END")},()=>now);
  assert.equal(first.status,'UNAVAILABLE');
  assert.equal(inspectSharedScheduledDecisions(db,now+86400000).status,'ACTIVE_REVIEW_REQUIRED');
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now+86400000)).status,'ACTIVE_REVIEW_REQUIRED');
 }finally{db.close();}
});
test('malformed checkpoint and backwards clock block execution',async()=>{
 const db=new Database(':memory:');try{
  await runSharedScheduledDecisions(db,async()=>{},()=>now);
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now-1)).status,'UNAVAILABLE');
  db.exec("UPDATE quant_decision_scheduler_guard_v1 SET token='bad'");
  assert.equal(inspectSharedScheduledDecisions(db,now+1).status,'UNKNOWN');
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>now+60000)).status,'UNAVAILABLE');
 }finally{db.close();}
});
test('read-only diagnostic and invalid clock do not create a checkpoint',async()=>{
 const db=new Database(':memory:');try{
  const s=inspectSharedScheduledDecisions(db,now);
  assert.equal(s.status,'EMPTY');assert.equal(s.orderAuthorized,false);assert.equal(s.automaticTakeoverAuthorized,false);
  assert.equal((await runSharedScheduledDecisions(db,async()=>{},()=>NaN)).status,'UNAVAILABLE');
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name='quant_decision_scheduler_guard_v1'").pluck().get(),0);
 }finally{db.close();}
});
