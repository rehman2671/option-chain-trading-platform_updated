import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readPaperPortfolioEvidence,buildPaperPortfolioLedger,closeOwnedPaperGroup} from '../engine/paperPortfolioIntegrity.js';
import {modeledPaperAdmissionAvailable} from '../engine/paperAdmissionSnapshot.js';
function fixture(){
 const db=new Database(':memory:');
 db.exec('CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT,symbol TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,lot_size INTEGER,entry_price REAL,current_price REAL,pnl REAL,strategy_group_id TEXT,closed_at TEXT,exit_price REAL,close_reason TEXT)');
 return db;
}
function insert(db:Database.Database,id:string,owner:string,group:string|null,status='OPEN',pnl=0,action='BUY',mark=110){
 db.prepare('INSERT INTO paper_positions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,status,'NIFTY',25000,'CE',action,50,50,100,mark,pnl,group,null,null,null);
}
test('portfolio ledger includes all bounded owner history, counts full groups, and agrees with conservative admission',async()=>{
 const db=fixture();
 try{
  insert(db,'old','a','partial','OPEN',500);
  insert(db,'closed-part','a','partial','CLOSED',50);
  insert(db,'loss-one','a','loss','CLOSED',-20);
  insert(db,'loss-two','a','loss','CLOSED',5);
  for(let i=0;i<201;i++)insert(db,'history-'+i,'a','history','CLOSED',1);
  insert(db,'unrelated','b','partial','OPEN',-900000);
  const e=readPaperPortfolioEvidence(db,'a'),ledger=await buildPaperPortfolioLedger(e,1000000);
  assert.equal(e.snapshot.rows.length,205);
  assert.deepEqual(e.groups.get('partial'),{open:1,closed:1,pnl:550});
  assert.equal(ledger.realizedPnl,236);
  assert.equal(ledger.unrealizedPnl,500);
  assert.equal(ledger.usedMargin,6160);
  assert.equal(ledger.availableMargin,994076);
  assert.equal(ledger.availableMargin,await modeledPaperAdmissionAvailable(e.snapshot,1000000));
  assert.equal(ledger.winCount,1);assert.equal(ledger.lossCount,1);
 }finally{db.close();}
});
test('group close finds older legs independently of pagination and isolates owners, including zero mark',()=>{
 const db=fixture();
 try{
  insert(db,'old-a','a','g','OPEN',999,'BUY',0);
  insert(db,'old-b','a','g','OPEN',999,'SELL',80);
  for(let i=0;i<205;i++)insert(db,'other-'+i,'a','other','CLOSED');
  insert(db,'another-owner','b','g');
  const settled=closeOwnedPaperGroup(db,'a','g','operator close');
  assert.deepEqual(settled.map(x=>[x.row.id,x.exitPrice,x.pnl]),[['old-a',0,-5000],['old-b',80,1000]]);
  assert.equal(db.prepare("SELECT status FROM paper_positions WHERE id='another-owner'").pluck().get(),'OPEN');
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE user_id='a' AND strategy_group_id='g' AND status='CLOSED'").pluck().get(),2);
  assert.equal(closeOwnedPaperGroup(db,'a','g','operator close').length,0);
  insert(db,'legacy','a',null);
  assert.equal(closeOwnedPaperGroup(db,'a','legacy','operator close').length,1);
 }finally{db.close();}
});
test('group close rejects malformed leg before any write and verifies readback atomically',()=>{
 const db=fixture();
 try{
  insert(db,'a','a','g');insert(db,'b','a','g','OPEN',0,'BAD');
  assert.throws(()=>closeOwnedPaperGroup(db,'a','g','operator close'),/INVALID_LEG/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE status='OPEN'").pluck().get(),2);
  db.prepare("UPDATE paper_positions SET action='BUY' WHERE id='b'").run();
  db.exec("CREATE TRIGGER tamper AFTER UPDATE OF status ON paper_positions WHEN NEW.id='b' BEGIN UPDATE paper_positions SET pnl=123456 WHERE id='a'; END");
  assert.throws(()=>closeOwnedPaperGroup(db,'a','g','operator close'),/WRITE_UNCONFIRMED/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE status='OPEN' AND pnl=0").pluck().get(),2);
  assert.throws(()=>closeOwnedPaperGroup(db,'GLOBAL','g','operator close'),/INVALID_REQUEST/);
 }finally{db.close();}
});
test('oversized owner ledger fails closed without preventing a bounded exact group close',()=>{
 const db=fixture();
 try{
  insert(db,'old','a','close-me');
  db.transaction(()=>{for(let i=0;i<1000;i++)insert(db,'history-'+i,'a','history','CLOSED');})();
  assert.throws(()=>readPaperPortfolioEvidence(db,'a'),/HISTORY_LIMIT/);
  assert.equal(closeOwnedPaperGroup(db,'a','close-me','operator close').length,1);
 }finally{db.close();}
});
