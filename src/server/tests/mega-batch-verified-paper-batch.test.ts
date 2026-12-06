import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type {PaperPosition} from '../../types.js';
import {insertVerifiedPaperBatch} from '../engine/verifiedPaperBatch.js';
function fixture(){
 const db=new Database(':memory:');
 db.exec(`CREATE TABLE paper_positions(id TEXT PRIMARY KEY,strategy_group_id TEXT,leg_label TEXT,symbol TEXT,strategy_name TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,lot_size INTEGER,entry_price REAL,current_price REAL,pnl REAL,stop_loss REAL,target_price REAL,status TEXT,opened_at TEXT,closed_at TEXT,exit_price REAL,close_reason TEXT,expiry TEXT,user_id TEXT)`);
 return db;
}
const leg=(id:string):PaperPosition=>({id,strategyGroupId:'group',legLabel:'Buy CE',symbol:'NIFTY',strategyName:'test',strikePrice:25000,type:'CE',action:'BUY',quantity:50,lotSize:50,entryPrice:100,currentPrice:100,pnl:0,pnlPercent:0,status:'OPEN',openedAt:'2026-12-01T09:30:00+05:30',expiry:'2026-12-10'});
test('verified paper batch preserves exact legs, rejects duplicate and wildcard owner',()=>{
 const db=fixture();
 try{
  insertVerifiedPaperBatch(db,'owner-a',[leg('a'),{...leg('b'),type:'PE',action:'SELL'}]);
  const saved=db.prepare("SELECT id,user_id,option_type,action,strategy_group_id,expiry FROM paper_positions ORDER BY id").all();
  assert.deepEqual(saved,[{id:'a',user_id:'owner-a',option_type:'CE',action:'BUY',strategy_group_id:'group',expiry:'2026-12-10'},{id:'b',user_id:'owner-a',option_type:'PE',action:'SELL',strategy_group_id:'group',expiry:'2026-12-10'}]);
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-b',[leg('a')]),/DUPLICATE/);
  assert.throws(()=>insertVerifiedPaperBatch(db,'GLOBAL',[leg('c')]),/INVALID_PAPER_BATCH/);
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-a',[leg('c'),leg('c')]),/INVALID_PAPER_BATCH_DUPLICATE_ID/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),2);
 }finally{db.close();}
});
test('later leg trigger changing first leg rolls back the entire new batch',()=>{
 const db=fixture();
 try{
  db.exec("CREATE TRIGGER alter_first AFTER INSERT ON paper_positions WHEN NEW.id='b' BEGIN UPDATE paper_positions SET action='SELL' WHERE id='a'; END");
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-a',[leg('a'),leg('b')]),/UNCONFIRMED/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),0);
 }finally{db.close();}
});
test('admission rejects any mutation of prior owner ledger and preserves existing position',()=>{
 const db=fixture();
 try{
  insertVerifiedPaperBatch(db,'owner-a',[leg('prior')]);
  db.exec("CREATE TRIGGER alter_prior AFTER INSERT ON paper_positions WHEN NEW.id='new' BEGIN UPDATE paper_positions SET current_price=1 WHERE id='prior'; END");
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-a',[leg('new')]),/PRIOR_LEDGER_CHANGED/);
  assert.equal(db.prepare('SELECT current_price FROM paper_positions WHERE id=?').pluck().get('prior'),100);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),1);
 }finally{db.close();}
});
test('invalid lots or nonzero opening pnl cannot enter the atomic batch',()=>{
 const db=fixture();
 try{
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-a',[leg('a'),{...leg('b'),quantity:51}]),/INVALID_OR_DUPLICATE/);
  assert.throws(()=>insertVerifiedPaperBatch(db,'owner-a',[{...leg('a'),pnl:1}]),/INVALID_OR_DUPLICATE/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),0);
 }finally{db.close();}
});
