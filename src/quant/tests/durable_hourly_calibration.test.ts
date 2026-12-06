import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDurableHourlyCalibration} from '../scheduler/durableHourlyCalibration.js';
import type {CalibrationReport} from '../learning/calibrationEngine.js';
const now=Date.parse('2026-12-07T10:00:00+05:30'),key='2026-12-07_10';
const report=(ms=now):CalibrationReport=>({asOf:new Date(ms).toISOString(),overallBrierScore:0.2,reliabilityStatus:'INSUFFICIENT_DATA',maxCalibrationErrorPct:0,meanCalibrationErrorPct:0,totalObservations:1,bins:[],recommendations:[]});
test('hourly calibration is computed once across shared connections and reopen',()=>{
 const dir=mkdtempSync(join(tmpdir(),'quant-hourly-'));const path=join(dir,'db');const a=new Database(path);let b=new Database(path);
 try{
  assert.equal(runDurableHourlyCalibration(a,key,()=>report(),()=>now).status,'COMPUTED');
  b.close();b=new Database(path);
  const r=runDurableHourlyCalibration(b,key,()=>{throw Error('must not compute')},()=>now+1000);
  assert.deepEqual(r,{status:'EXISTING',summary:{asOf:report().asOf,overallBrierScore:0.2,reliabilityStatus:'INSUFFICIENT_DATA'}});
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});
test('hourly calibration validates clock, IST hour and next-hour independence',()=>{
 const db=new Database(':memory:');try{
  assert.equal(runDurableHourlyCalibration(db,'2026-12-07_11',()=>report(),()=>now).status,'UNAVAILABLE');
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>NaN).status,'UNAVAILABLE');
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>now).status,'COMPUTED');
  const next=now+3600000;
  assert.equal(runDurableHourlyCalibration(db,'2026-12-07_11',()=>report(next),()=>next).status,'COMPUTED');
 }finally{db.close();}
});
test('invalid or stale calibration cannot produce a checkpoint',()=>{
 const db=new Database(':memory:');try{
  for(const r of [{...report(),overallBrierScore:NaN},{...report(),overallBrierScore:1.01},report(now-1),report(now+1)]){
   assert.equal(runDurableHourlyCalibration(db,key,()=>r,()=>now).status,'UNAVAILABLE');
  }
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>now).status,'COMPUTED');
 }finally{db.close();}
});
test('corrupt persisted calibration and clock rollback fail closed',()=>{
 const db=new Database(':memory:');try{
  runDurableHourlyCalibration(db,key,()=>report(),()=>now);
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>now-1).status,'UNAVAILABLE');
  db.exec("UPDATE quant_hourly_calibration_v1 SET reliability='INVALID'");
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>now+1).status,'UNAVAILABLE');
 }finally{db.close();}
});
test('failed calibration readback rolls back checkpoint and permits later read-only retry',()=>{
 const db=new Database(':memory:');try{
  runDurableHourlyCalibration(db,key,()=>report(),()=>now);
  db.exec("CREATE TRIGGER alter_calibration AFTER INSERT ON quant_hourly_calibration_v1 BEGIN UPDATE quant_hourly_calibration_v1 SET score=0.9 WHERE hour_key=NEW.hour_key; END");
  const next=now+3600000;
  assert.equal(runDurableHourlyCalibration(db,'2026-12-07_11',()=>report(next),()=>next).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM quant_hourly_calibration_v1').pluck().get(),1);
  db.exec('DROP TRIGGER alter_calibration');
  assert.equal(runDurableHourlyCalibration(db,'2026-12-07_11',()=>report(next),()=>next).status,'COMPUTED');
 }finally{db.close();}
});
test('nested transaction and callback failure cannot certify calibration',()=>{
 const db=new Database(':memory:');try{
  assert.equal(db.transaction(()=>runDurableHourlyCalibration(db,key,()=>report(),()=>now))().status,'UNAVAILABLE');
  assert.equal(runDurableHourlyCalibration(db,key,()=>{throw Error('failed')},()=>now).status,'UNAVAILABLE');
  assert.equal(runDurableHourlyCalibration(db,key,()=>report(),()=>now).status,'COMPUTED');
 }finally{db.close();}
});
