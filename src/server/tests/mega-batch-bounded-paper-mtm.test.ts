import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readBoundedPaperMtmPage,GLOBAL_PAPER_MTM_PAGE_SIZE} from '../engine/boundedPaperMtmPage.js';
function fixture(n:number){
 const db=new Database(':memory:');
 db.exec('CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT,strategy_group_id TEXT,leg_label TEXT,symbol TEXT,strategy_name TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,lot_size INTEGER,entry_price REAL,current_price REAL,pnl REAL,stop_loss REAL,target_price REAL,opened_at TEXT,expiry TEXT)');
 const insert=db.prepare("INSERT INTO paper_positions VALUES(?,?,'OPEN','group',NULL,'NIFTY','paper',25000,'CE','SELL',50,50,100,80,1000,130,60,'2026-12-01T10:00:00+05:30','2026-12-24')");
 for(let i=0;i<n;i++)insert.run('leg-'+String(i).padStart(5,'0'),i%2?'owner-b':'owner-a');
 return db;
}
test('global MTM scan uses stable bounded pages and wraps at end',()=>{
 const db=fixture(205);try{
 const one=readBoundedPaperMtmPage(db,null,null);
 assert.equal(one.positions.length,GLOBAL_PAPER_MTM_PAGE_SIZE);assert.equal(one.nextCursor,'leg-00099');
 const two=readBoundedPaperMtmPage(db,null,one.nextCursor);
 const three=readBoundedPaperMtmPage(db,null,two.nextCursor);
 assert.equal(three.positions.length,5);assert.equal(three.nextCursor,null);assert.equal(three.complete,true);
 assert.equal(new Set([...one.positions,...two.positions,...three.positions].map(p=>p.id)).size,205);
 assert.equal(one.positions[0].pnlPercent,20);
 }finally{db.close();}
});
test('owner refresh never traverses another owner or accepts wildcard or global cursor',()=>{
 const db=fixture(205);try{
 const owner=readBoundedPaperMtmPage(db,'owner-a',null);
 assert.equal(owner.positions.length,103);assert.ok(owner.positions.every(p=>p.userId==='owner-a'));
 assert.equal(owner.nextCursor,null);
 assert.throws(()=>readBoundedPaperMtmPage(db,'GLOBAL',null),/OWNER_INVALID/);
 assert.throws(()=>readBoundedPaperMtmPage(db,'owner-a','leg-00001'),/OWNER_CURSOR_INVALID/);
 }finally{db.close();}
});
test('closed and malformed rows cannot stall the global cursor and deleted cursor remains usable',()=>{
 const db=fixture(205);try{
 db.prepare("UPDATE paper_positions SET user_id='GLOBAL' WHERE id='leg-00099'").run();
 const first=readBoundedPaperMtmPage(db,null,null);
 assert.equal(first.positions.length,99);assert.equal(first.nextCursor,'leg-00099');
 db.prepare('DELETE FROM paper_positions WHERE id=?').run(first.nextCursor);
 db.prepare("UPDATE paper_positions SET status='CLOSED' WHERE id='leg-00100'").run();
 const next=readBoundedPaperMtmPage(db,null,first.nextCursor);
 assert.equal(next.positions[0].id,'leg-00101');
 assert.equal(next.positions.length,100);
 }finally{db.close();}
});
test('oversized legacy owner refresh is explicitly incomplete and bounded',()=>{
 const db=fixture(2002);try{
 const page=readBoundedPaperMtmPage(db,'owner-a',null);
 assert.equal(page.positions.length,1000);assert.equal(page.complete,false);assert.equal(page.nextCursor,null);
 }finally{db.close();}
});
