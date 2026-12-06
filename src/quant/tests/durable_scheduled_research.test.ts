import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDurableScheduledResearch} from '../scheduler/durableScheduledResearch.js';
import type {DailyResearchCycleSummary} from '../learning/continuousResearch.js';
const day='2026-12-06',now=Date.parse(day+'T10:00:00Z');
const schema=(db:Database.Database)=>db.exec('CREATE TABLE quant_research_cycles(id TEXT PRIMARY KEY,cycle_id TEXT,execution_timestamp TEXT,trades_analyzed_count INTEGER,total_net_pnl_reviewed REAL,win_rate_realized_pct REAL,hypotheses_generated_count INTEGER,top_generated_hypotheses TEXT,regime_performance_summary TEXT,status TEXT)');
const summary=(ms=now):DailyResearchCycleSummary=>({cycleId:'CYCLE-'+ms,executionTimestamp:new Date(ms).toISOString(),tradesAnalyzedCount:0,totalNetPnlReviewed:0,winRateRealizedPct:0,hypothesesGeneratedCount:2,topGeneratedHypotheses:['a','b'],regimePerformanceSummary:{},status:'INSUFFICIENT_DATA',triggerSource:'SCHEDULED'});
const persist=(db:Database.Database,s=summary())=>{db.prepare('INSERT INTO quant_research_cycles VALUES(?,?,?,?,?,?,?,?,?,?)').run(s.cycleId,s.cycleId,s.executionTimestamp,s.tradesAnalyzedCount,s.totalNetPnlReviewed,s.winRateRealizedPct,s.hypothesesGeneratedCount,JSON.stringify(s.topGeneratedHypotheses),JSON.stringify(s.regimePerformanceSummary),s.status);return s;};
test('scheduled research claim coordinates two SQLite connections and survives restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'quant-daily-'));const path=join(dir,'db');const a=new Database(path);let b=new Database(path);
 try{schema(a);let called=0;
  const first=runDurableScheduledResearch(a,day,()=>{assert.equal(runDurableScheduledResearch(b,day,()=>{called++;return summary()},()=>now).status,'ALREADY_CLAIMED');return persist(a)},()=>now);
  assert.equal(first.status,'COMPLETED');assert.equal(called,0);
  b.close();b=new Database(path);
  assert.equal(runDurableScheduledResearch(b,day,()=>{called++;return summary()},()=>now+1).status,'ALREADY_CLAIMED');
  assert.equal(called,0);
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});
test('scheduled research failure leaves claim and prevents automatic replay',()=>{
 const db=new Database(':memory:');try{schema(db);let called=0;
  assert.equal(runDurableScheduledResearch(db,day,()=>{throw Error('interrupted')},()=>now).status,'UNAVAILABLE');
  assert.equal(runDurableScheduledResearch(db,day,()=>{called++;return persist(db)},()=>now+100000).status,'ALREADY_CLAIMED');
  assert.equal(called,0);assert.equal(db.prepare('SELECT state FROM quant_daily_scheduler_claim_v1').pluck().get(),'CLAIMED');
 }finally{db.close();}
});
test('unpersisted or inconsistent summary cannot complete a scheduled claim',()=>{
 for(const mismatch of [false,true]){
  const db=new Database(':memory:');try{schema(db);
   assert.equal(runDurableScheduledResearch(db,day,()=>{const s=summary();if(mismatch)persist(db,{...s,totalNetPnlReviewed:1});return s},()=>now).status,'UNAVAILABLE');
   assert.equal(db.prepare('SELECT state FROM quant_daily_scheduler_claim_v1').pluck().get(),'CLAIMED');
  }finally{db.close();}
 }
});
test('next IST day can claim independently; wrong day and invalid clock do not run',()=>{
 const db=new Database(':memory:');try{schema(db);let called=0;const next=now+86400000;
  assert.equal(runDurableScheduledResearch(db,'2026-12-07',()=>{called++;return summary()},()=>now).status,'UNAVAILABLE');
  assert.equal(runDurableScheduledResearch(db,day,()=>{called++;return summary()},()=>NaN).status,'UNAVAILABLE');
  assert.equal(called,0);
  assert.equal(runDurableScheduledResearch(db,day,()=>persist(db),()=>now).status,'COMPLETED');
  assert.equal(runDurableScheduledResearch(db,'2026-12-07',()=>persist(db,summary(next)),()=>next).status,'COMPLETED');
 }finally{db.close();}
});
test('scheduled claim completion trigger failure cannot falsely certify completion',()=>{
 const db=new Database(':memory:');try{schema(db);
  assert.equal(runDurableScheduledResearch(db,day,()=>{const s=persist(db);db.exec("CREATE TRIGGER ignore_completion BEFORE UPDATE ON quant_daily_scheduler_claim_v1 BEGIN SELECT RAISE(IGNORE); END");return s},()=>now).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT state FROM quant_daily_scheduler_claim_v1').pluck().get(),'CLAIMED');
 }finally{db.close();}
});
test('scheduled research rejects nested transactions and corrupt prior claims',()=>{
 const db=new Database(':memory:');try{schema(db);let called=0;
  const work=()=>{called++;return persist(db)};
  assert.equal(db.transaction(()=>runDurableScheduledResearch(db,day,work,()=>now))().status,'UNAVAILABLE');
  assert.equal(runDurableScheduledResearch(db,day,work,()=>now).status,'COMPLETED');
  db.exec("UPDATE quant_daily_scheduler_claim_v1 SET token='invalid'");
  assert.equal(runDurableScheduledResearch(db,day,work,()=>now+1).status,'UNAVAILABLE');
  assert.equal(called,1);
 }finally{db.close();}
});
