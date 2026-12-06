import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readPaperPortfolioEvidence,buildPaperPortfolioLedger,closeOwnedPaperGroup,closeOwnedPaperLeg,resetOwnedPaperPositions} from '../engine/paperPortfolioIntegrity.js';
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

test('single close uses owner scope, labels hypothetical overrides and computes exact signed P&L',()=>{
 const db=fixture();
 try{
  insert(db,'buy','a','g','OPEN',999,'BUY',0);
  insert(db,'sell','a','g','OPEN',999,'SELL',80);
  insert(db,'foreign','b','g');
  assert.equal(closeOwnedPaperLeg(db,'a','foreign','close'),null);
  const buy=closeOwnedPaperLeg(db,'a','buy','close');
  assert.equal(buy?.source,'STORED_MODELED_MARK');assert.equal(buy?.pnl,-5000);
  const sell=closeOwnedPaperLeg(db,'a','sell','hypothetical',70);
  assert.equal(sell?.source,'CALLER_HYPOTHETICAL_PREMIUM');assert.equal(sell?.pnl,1500);
  assert.equal(closeOwnedPaperLeg(db,'a','sell','repeat'),null);
  assert.throws(()=>closeOwnedPaperLeg(db,'GLOBAL','foreign','close'),/INVALID_REQUEST/);
  assert.equal(db.prepare("SELECT status FROM paper_positions WHERE id='foreign'").pluck().get(),'OPEN');
 }finally{db.close();}
});
test('single settlement readback tampering rolls back the whole close',()=>{
 const db=fixture();
 try{
  insert(db,'leg','a','g');
  db.exec("CREATE TRIGGER alter_close AFTER UPDATE OF status ON paper_positions BEGIN UPDATE paper_positions SET close_reason='tampered' WHERE id=NEW.id; END");
  assert.throws(()=>closeOwnedPaperLeg(db,'a','leg','close'),/WRITE_UNCONFIRMED/);
  assert.equal(db.prepare("SELECT status FROM paper_positions WHERE id='leg'").pluck().get(),'OPEN');
 }finally{db.close();}
});
test('owner reset verifies removal, preserves other account and historical receipts, and rejects wildcard',()=>{
 const db=fixture();
 try{
  insert(db,'one','a','g');insert(db,'two','a','g','CLOSED');insert(db,'other','b','g');
  db.exec("CREATE TABLE paper_admission_receipts_v1(owner TEXT,request_key TEXT); INSERT INTO paper_admission_receipts_v1 VALUES('a','historical')");
  assert.throws(()=>resetOwnedPaperPositions(db,'GLOBAL'),/INVALID_OWNER/);
  assert.equal(resetOwnedPaperPositions(db,'a'),2);
  assert.equal(resetOwnedPaperPositions(db,'a'),0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE user_id='b'").pluck().get(),1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_admission_receipts_v1 WHERE owner='a'").pluck().get(),1);
 }finally{db.close();}
});
test('owner reset rolls back when trigger suppresses a deletion',()=>{
 const db=fixture();
 try{
  insert(db,'one','a','g');insert(db,'two','a','g');
  db.exec("CREATE TRIGGER skip_delete BEFORE DELETE ON paper_positions WHEN OLD.id='two' BEGIN SELECT RAISE(IGNORE); END");
  assert.throws(()=>resetOwnedPaperPositions(db,'a'),/WRITE_UNCONFIRMED/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE user_id='a'").pluck().get(),2);
 }finally{db.close();}
});

function reviewFixture(){
 const db=fixture();
 db.exec("ALTER TABLE paper_positions ADD COLUMN opened_at TEXT NOT NULL DEFAULT '2026-12-01T10:00:00+05:30'; ALTER TABLE paper_positions ADD COLUMN strategy_name TEXT NOT NULL DEFAULT 'paper'; ALTER TABLE paper_positions ADD COLUMN leg_label TEXT; ALTER TABLE paper_positions ADD COLUMN stop_loss REAL");
 return db;
}
function insertReviewLeg(db:Database.Database,id:string,owner:string,group:string,action='BUY'){
 db.prepare("INSERT INTO paper_positions(id,user_id,status,symbol,strike_price,option_type,action,quantity,lot_size,entry_price,current_price,pnl,strategy_group_id) VALUES(?,?,'OPEN','NIFTY',25000,'CE',?,50,50,100,80,0,?)").run(id,owner,action,group);
}
test('authenticated manual single settlement queues exact hypothetical exit receipt, not foreign owner',()=>{
 const db=reviewFixture();try{
  insertReviewLeg(db,'mine','a','g','SELL');insertReviewLeg(db,'foreign','b','g');
  assert.equal(closeOwnedPaperLeg(db,'a','foreign','operator review',70,true),null);
  const closed=closeOwnedPaperLeg(db,'a','mine','operator review',70,true);
  assert.equal(closed?.source,'CALLER_HYPOTHETICAL_PREMIUM');assert.equal(closed?.pnl,1500);
  assert.deepEqual(db.prepare('SELECT owner_id,position_id,exit_price,pnl,reason,state FROM manual_paper_review_outbox_v1').get(),
   {owner_id:'a',position_id:'mine',exit_price:70,pnl:1500,reason:'operator review',state:'PENDING'});
  assert.equal(closeOwnedPaperLeg(db,'a','mine','repeat',70,true),null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_review_outbox_v1').pluck().get(),1);
 }finally{db.close();}
});
test('manual group close persists every modeled review receipt with one closure timestamp',()=>{
 const db=reviewFixture();try{
  insertReviewLeg(db,'leg-a','a','g');insertReviewLeg(db,'leg-b','a','g','SELL');insertReviewLeg(db,'foreign','b','g');
  const closed=closeOwnedPaperGroup(db,'a','g','group review',true);
  assert.equal(closed.length,2);
  const rows=db.prepare('SELECT owner_id,position_id,closed_at,pnl,state FROM manual_paper_review_outbox_v1 ORDER BY position_id').all();
  assert.deepEqual(rows,[{owner_id:'a',position_id:'leg-a',closed_at:closed[0].timestamp,pnl:-1000,state:'PENDING'},
   {owner_id:'a',position_id:'leg-b',closed_at:closed[0].timestamp,pnl:1000,state:'PENDING'}]);
  assert.equal(db.prepare("SELECT status FROM paper_positions WHERE id='foreign'").pluck().get(),'OPEN');
  assert.equal(resetOwnedPaperPositions(db,'a'),2);
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_review_outbox_v1').pluck().get(),2);
 }finally{db.close();}
});
test('later group receipt corruption rolls back all group closes and newly queued receipts',()=>{
 const db=reviewFixture();try{
  insertReviewLeg(db,'setup','a','setup');closeOwnedPaperGroup(db,'a','setup','setup',true);
  insertReviewLeg(db,'leg-a','a','g');insertReviewLeg(db,'leg-b','a','g');
  db.exec("CREATE TRIGGER tamper_review AFTER INSERT ON manual_paper_review_outbox_v1 WHEN NEW.position_id='leg-b' BEGIN UPDATE manual_paper_review_outbox_v1 SET pnl=999 WHERE position_id='leg-a'; END");
  assert.throws(()=>closeOwnedPaperGroup(db,'a','g','operator close',true),/RECEIPT_UNCONFIRMED/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE strategy_group_id='g' AND status='OPEN'").pluck().get(),2);
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_review_outbox_v1').pluck().get(),1);
 }finally{db.close();}
});
test('group close rejects changed immutable leg data rather than certifying partial writeback',()=>{
 const db=reviewFixture();try{
  insertReviewLeg(db,'leg-a','a','g');insertReviewLeg(db,'leg-b','a','g');
  db.exec("CREATE TRIGGER tamper_qty AFTER UPDATE OF status ON paper_positions WHEN NEW.id='leg-b' BEGIN UPDATE paper_positions SET quantity=1 WHERE id='leg-a'; END");
  assert.throws(()=>closeOwnedPaperGroup(db,'a','g','operator close',true),/WRITE_UNCONFIRMED/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM paper_positions WHERE status='OPEN' AND quantity=50").pluck().get(),2);
 }finally{db.close();}
});
