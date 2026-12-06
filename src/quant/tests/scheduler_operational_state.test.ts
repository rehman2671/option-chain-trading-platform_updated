import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {inspectSchedulerOperationalState} from '../scheduler/schedulerOperationalState.js';
import {runSharedScheduledDecisions} from '../scheduler/sharedScheduledDecisions.js';
import {runDurableScheduledResearch} from '../scheduler/durableScheduledResearch.js';
import {runDurableHourlyCalibration} from '../scheduler/durableHourlyCalibration.js';
import type {CalibrationReport} from '../learning/calibrationEngine.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
const report:CalibrationReport={asOf:new Date(now).toISOString(),overallBrierScore:0.2,reliabilityStatus:'INSUFFICIENT_DATA',maxCalibrationErrorPct:0,meanCalibrationErrorPct:0,totalObservations:1,bins:[],recommendations:[]};
test('empty scheduler diagnostic creates no tables and grants no authority',()=>{
 const db=new Database(':memory:');try{
  const s=inspectSchedulerOperationalState(db,now);
  assert.equal(s.status,'LOCAL_STATUS_AVAILABLE');assert.equal(s.daily.status,'EMPTY');assert.equal(s.hourly.status,'EMPTY');assert.equal(s.decisions.status,'EMPTY');
  assert.equal(s.orderAuthorized,false);assert.equal(s.automaticTakeoverAuthorized,false);assert.equal(s.recoveryAuthorized,false);
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").pluck().get(),0);
 }finally{db.close();}
});
test('ambiguous daily claim reports review without exposing token or cycle id',()=>{
 const db=new Database(':memory:');try{
  runDurableScheduledResearch(db,'2026-12-07',()=>{throw Error('interrupted')},()=>now);
  const s=inspectSchedulerOperationalState(db,now);
  assert.equal(s.status,'REVIEW_REQUIRED');assert.equal(s.daily.status,'ACTIVE_REVIEW_REQUIRED');
  assert.equal(s.daily.claimedAt,now);assert.equal(s.daily.completedAt,null);
  assert.equal(JSON.stringify(s).includes('token'),false);assert.equal(JSON.stringify(s).includes('cycle_id'),false);
  assert.equal(inspectSchedulerOperationalState(db,now+86400000).daily.status,'EMPTY');
  assert.equal(db.prepare('SELECT state FROM quant_daily_scheduler_claim_v1').pluck().get(),'CLAIMED');
 }finally{db.close();}
});
test('hourly checkpoint status is current-hour only and does not expose model scores',()=>{
 const db=new Database(':memory:');try{
  runDurableHourlyCalibration(db,'2026-12-07_10',()=>report,()=>now);
  const s=inspectSchedulerOperationalState(db,now);
  assert.deepEqual(s.hourly,{status:'RECORDED',recordedAt:now});
  assert.equal(inspectSchedulerOperationalState(db,now+3600000).hourly.status,'EMPTY');
 }finally{db.close();}
});
test('in-flight async work remains review required regardless of age',async()=>{
 const db=new Database(':memory:');let release!:()=>void;
 try{
  const gate=new Promise<void>(r=>{release=r});
  const work=runSharedScheduledDecisions(db,()=>gate,()=>now);
  const s=inspectSchedulerOperationalState(db,now+86400000);
  assert.equal(s.status,'REVIEW_REQUIRED');assert.equal(s.decisions.status,'ACTIVE_REVIEW_REQUIRED');
  assert.equal(s.recoveryAuthorized,false);
  release();await work;
  assert.equal(inspectSchedulerOperationalState(db,now).decisions.status,'RETURNED');
 }finally{release?.();db.close();}
});
test('corrupt checkpoint is unknown, not a recoverable or healthy state',()=>{
 const db=new Database(':memory:');try{
  runDurableHourlyCalibration(db,'2026-12-07_10',()=>report,()=>now);
  db.exec("UPDATE quant_hourly_calibration_v1 SET score=9");
  const s=inspectSchedulerOperationalState(db,now);
  assert.equal(s.status,'UNKNOWN');assert.equal(s.hourly.status,'UNKNOWN');assert.equal(s.recoveryAuthorized,false);
  assert.equal(db.prepare('SELECT score FROM quant_hourly_calibration_v1').pluck().get(),9);
 }finally{db.close();}
});
test('invalid clock and unavailable storage fail closed',()=>{
 const db=new Database(':memory:');
 assert.equal(inspectSchedulerOperationalState(db,NaN).status,'UNKNOWN');
 db.close();
 assert.equal(inspectSchedulerOperationalState(db,now).status,'UNKNOWN');
});
