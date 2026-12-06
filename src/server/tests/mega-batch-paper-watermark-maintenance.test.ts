import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {pruneOrphanPaperMarkWatermarks,ORPHAN_WATERMARK_RETENTION_MS,WATERMARK_MAINTENANCE_PAGE_SIZE} from '../engine/paperMarkWatermarkMaintenance.js';
const now=Date.parse('2026-12-06T12:00:00Z');
const opened='2026-11-01T10:00:00Z';
const old=now-ORPHAN_WATERMARK_RETENTION_MS-1;
function fixture(){
 const db=new Database(':memory:');
 db.exec("CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT); CREATE TABLE manual_paper_mark_watermark_v1(owner_id TEXT NOT NULL,position_id TEXT NOT NULL,opened_at TEXT NOT NULL,received_ms INTEGER NOT NULL,PRIMARY KEY(owner_id,position_id,opened_at)); CREATE TABLE paper_receipt_fixture(id TEXT PRIMARY KEY); INSERT INTO paper_receipt_fixture VALUES('keep')");
 return db;
}
function mark(db:Database.Database,id:string,received=old,owner='owner-a',at=opened){
 db.prepare('INSERT INTO manual_paper_mark_watermark_v1 VALUES(?,?,?,?)').run(owner,id,at,received);
}
test('orphan watermark maintenance preserves active, closed, reused IDs, recent and invalid evidence',()=>{
 const db=fixture();try{
  for(const [id,status,owner] of [['active','OPEN','owner-a'],['closed','CLOSED','owner-a'],['reused','OPEN','owner-b']])
   db.prepare('INSERT INTO paper_positions VALUES(?,?,?)').run(id,owner,status);
  for(const id of ['active','closed','reused','orphan'])mark(db,id);
  mark(db,'recent',now-1000);mark(db,'bad',old,'GLOBAL');mark(db,'future',now+1);mark(db,'chronology',Date.parse(opened)-1);
  const result=pruneOrphanPaperMarkWatermarks(db,null,now);
  assert.deepEqual(result,{status:'OK',nextCursor:null,scanned:8,deleted:1});
  assert.deepEqual(db.prepare('SELECT position_id FROM manual_paper_mark_watermark_v1 ORDER BY position_id').pluck().all(),['active','bad','chronology','closed','future','recent','reused']);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),3);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_receipt_fixture').pluck().get(),1);
 }finally{db.close();}
});
test('orphan watermark maintenance traverses bounded pages even when previous cursor row was deleted',()=>{
 const db=fixture();try{
  for(let i=0;i<205;i++)mark(db,'leg-'+i);
  const a=pruneOrphanPaperMarkWatermarks(db,null,now);
  assert.equal(a.scanned,WATERMARK_MAINTENANCE_PAGE_SIZE);assert.equal(a.deleted,100);assert.equal(a.nextCursor,100);
  const b=pruneOrphanPaperMarkWatermarks(db,a.nextCursor,now);
  assert.equal(b.deleted,100);assert.equal(b.nextCursor,200);
  const c=pruneOrphanPaperMarkWatermarks(db,b.nextCursor,now);
  assert.equal(c.deleted,5);assert.equal(c.nextCursor,null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_mark_watermark_v1').pluck().get(),0);
 }finally{db.close();}
});
test('unconfirmed orphan watermark deletion rolls back earlier deletions in the page',()=>{
 const db=fixture();try{
  mark(db,'first');mark(db,'second');
  db.exec("CREATE TRIGGER ignore_second BEFORE DELETE ON manual_paper_mark_watermark_v1 WHEN OLD.position_id='second' BEGIN SELECT RAISE(IGNORE); END");
  assert.equal(pruneOrphanPaperMarkWatermarks(db,null,now).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_mark_watermark_v1').pluck().get(),2);
 }finally{db.close();}
});
test('missing watermark table is a harmless empty maintenance cycle and invalid clock is rejected',()=>{
 const db=new Database(':memory:');try{
  assert.deepEqual(pruneOrphanPaperMarkWatermarks(db,null,now),{status:'OK',nextCursor:null,scanned:0,deleted:0});
  assert.equal(pruneOrphanPaperMarkWatermarks(db,null,NaN).status,'UNAVAILABLE');
  assert.equal(pruneOrphanPaperMarkWatermarks(db,-1,now).status,'UNAVAILABLE');
 }finally{db.close();}
});
