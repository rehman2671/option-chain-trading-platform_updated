import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runSharedPaperMaintenanceTick,type PaperMaintenanceCursor} from '../engine/sharedPaperMaintenanceTick.js';
const now=Date.parse('2026-12-06T10:00:00Z');
test('shared maintenance coordinates independent connections and persists cursors across reopen',()=>{
 const dir=mkdtempSync(join(tmpdir(),'paper-maintenance-'));const path=join(dir,'shared.db');
 const a=new Database(path);let b=new Database(path);
 try{
  a.exec('CREATE TABLE effect(n INTEGER)');
  assert.equal(runSharedPaperMaintenanceTick(a,now,c=>{a.prepare('INSERT INTO effect VALUES(1)').run();return {...c,mtmCursor:'leg-a',reviewCursor:3,backfillCursor:4,watermarkCursor:5,lastWatermarkMs:now};}).status,'COMMITTED');
  assert.equal(runSharedPaperMaintenanceTick(b,now+4999,()=>{throw Error('must not run')}).status,'SKIPPED');
  b.close();b=new Database(path);
  assert.equal(runSharedPaperMaintenanceTick(b,now+5000,c=>{
   assert.deepEqual(c,{mtmCursor:'leg-a',reviewCursor:3,backfillCursor:4,watermarkCursor:5,lastWatermarkMs:now});
   b.prepare('INSERT INTO effect VALUES(2)').run();return {...c,mtmCursor:null};
  }).status,'COMMITTED');
  assert.equal(a.prepare('SELECT COUNT(*) FROM effect').pluck().get(),2);
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});
test('shared maintenance rolls back callback effects and cursor on exception',()=>{
 const db=new Database(':memory:');
 try{db.exec('CREATE TABLE effect(n INTEGER)');
  assert.equal(runSharedPaperMaintenanceTick(db,now,()=>{db.exec('INSERT INTO effect VALUES(1)');throw Error('failure')}).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM effect').pluck().get(),0);
  assert.equal(runSharedPaperMaintenanceTick(db,now,c=>c).status,'COMMITTED');
 }finally{db.close();}
});
test('shared maintenance refuses invalid cursor and rolls back effect',()=>{
 const db=new Database(':memory:');try{
  db.exec('CREATE TABLE effect(n INTEGER)');
  assert.equal(runSharedPaperMaintenanceTick(db,now,c=>{db.exec('INSERT INTO effect VALUES(1)');return {...c,reviewCursor:-1}}).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM effect').pluck().get(),0);
 }finally{db.close();}
});
test('shared maintenance denies clock rollback and corrupted checkpoint without invoking work',()=>{
 const db=new Database(':memory:');try{
  runSharedPaperMaintenanceTick(db,now,c=>c);
  let called=0;const work=(c:PaperMaintenanceCursor)=>{called++;return c};
  assert.equal(runSharedPaperMaintenanceTick(db,now-1,work).status,'UNAVAILABLE');
  db.exec('UPDATE paper_maintenance_checkpoint_v1 SET review_cursor=-1');
  assert.equal(runSharedPaperMaintenanceTick(db,now+5000,work).status,'UNAVAILABLE');
  assert.equal(called,0);
 }finally{db.close();}
});
test('shared maintenance unconfirmed checkpoint update rolls back all effects',()=>{
 const db=new Database(':memory:');try{
  runSharedPaperMaintenanceTick(db,now,c=>c);
  db.exec('CREATE TABLE effect(n INTEGER); CREATE TRIGGER ignore_checkpoint BEFORE UPDATE ON paper_maintenance_checkpoint_v1 BEGIN SELECT RAISE(IGNORE); END');
  assert.equal(runSharedPaperMaintenanceTick(db,now+5000,c=>{db.exec('INSERT INTO effect VALUES(1)');return {...c,mtmCursor:'next'}}).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM effect').pluck().get(),0);
  assert.equal(db.prepare('SELECT last_tick_ms FROM paper_maintenance_checkpoint_v1').pluck().get(),now);
 }finally{db.close();}
});
test('shared maintenance rejects callback checkpoint mutation and backwards maintenance clock',()=>{
 const db=new Database(':memory:');try{
  runSharedPaperMaintenanceTick(db,now,c=>({...c,lastWatermarkMs:now}));
  assert.equal(runSharedPaperMaintenanceTick(db,now+5000,c=>{db.exec('UPDATE paper_maintenance_checkpoint_v1 SET review_cursor=2');return c}).status,'UNAVAILABLE');
  assert.equal(runSharedPaperMaintenanceTick(db,now+5000,c=>({...c,lastWatermarkMs:0})).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT review_cursor FROM paper_maintenance_checkpoint_v1').pluck().get(),null);
 }finally{db.close();}
});
