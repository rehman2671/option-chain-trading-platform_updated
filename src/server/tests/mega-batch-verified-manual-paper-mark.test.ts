import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type {PaperPosition,OptionChainSnapshot,OptionContract} from '../../types.js';
import {applyVerifiedManualPaperMark} from '../engine/verifiedManualPaperMark.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
const pos:PaperPosition={id:'leg',userId:'owner-a',symbol:'NIFTY',strategyName:'paper',strikePrice:25000,type:'CE',action:'BUY',quantity:50,lotSize:50,
 entryPrice:100,currentPrice:100,pnl:0,pnlPercent:0,status:'OPEN',openedAt:'2026-12-01T10:00:00+05:30',expiry:'2026-12-24',stopLoss:80,targetPrice:130};
function fixture(){
 const db=new Database(':memory:');
 db.exec("CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,symbol TEXT,expiry TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,entry_price REAL,current_price REAL,pnl REAL,opened_at TEXT,stop_loss REAL,target_price REAL,status TEXT,closed_at TEXT,exit_price REAL,close_reason TEXT)");
 db.prepare("INSERT INTO paper_positions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'OPEN',NULL,NULL,NULL)").run(pos.id,pos.userId,pos.symbol,pos.expiry,pos.strikePrice,pos.type,pos.action,pos.quantity,pos.entryPrice,pos.currentPrice,pos.pnl,pos.openedAt,pos.stopLoss,pos.targetPrice);
 return db;
}
function chain(price:number,mode:'PRACTICE'|'LIVE'='PRACTICE',received=now):OptionChainSnapshot{
 const ce={strikePrice:25000,type:'CE',ltp:price,available:true,ltpAvailable:true,quoteSource:mode==='PRACTICE'?'PRACTICE':'UPSTOX_CHAIN_UNTIMED'} as OptionContract;
 return {symbol:'NIFTY',selectedExpiry:pos.expiry,providerMode:mode,isBrokerConnected:true,timestamp:new Date(received).toISOString(),strikes:[{strikePrice:25000,ce,pe:{...ce,type:'PE'}}]} as OptionChainSnapshot;
}
test('verified MTM persists signed mark and exact close price atomically and repeated old state is skipped',()=>{
 const db=fixture();try{
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(120),now).status,'MARKED');
 const marked={...pos,currentPrice:120,pnl:1000};
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75),now).status,'SKIPPED');
 assert.equal(applyVerifiedManualPaperMark(db,marked,chain(75,'PRACTICE',now+1),now+1).status,'CLOSED');
 assert.deepEqual(db.prepare('SELECT status,current_price,exit_price,pnl,close_reason FROM paper_positions').get(),{status:'CLOSED',current_price:75,exit_price:75,pnl:-1250,close_reason:'Stop Loss Hit'});
 assert.equal(applyVerifiedManualPaperMark(db,marked,chain(75),now).status,'SKIPPED');
 }finally{db.close();}
});
test('verified MTM rejects cross-owner, changed risk thresholds, and pre-entry cache',()=>{
 const db=fixture();try{
 assert.equal(applyVerifiedManualPaperMark(db,{...pos,userId:'owner-b'},chain(75),now).status,'SKIPPED');
 assert.equal(applyVerifiedManualPaperMark(db,{...pos,userId:'GLOBAL'},chain(75),now).status,'SKIPPED');
 db.prepare('UPDATE paper_positions SET stop_loss=70').run();
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75),now).status,'SKIPPED');
 const updated={...pos,stopLoss:70,openedAt:new Date(now+1).toISOString()};
 db.prepare('UPDATE paper_positions SET opened_at=?').run(updated.openedAt);
 assert.equal(applyVerifiedManualPaperMark(db,updated,chain(60),now).status,'SKIPPED');
 assert.equal(db.prepare('SELECT status FROM paper_positions').pluck().get(),'OPEN');
 }finally{db.close();}
});
test('verified MTM rolls back trigger corruption and ignored writes',()=>{
 const db=fixture();try{
 db.exec("CREATE TRIGGER corrupt_mark AFTER UPDATE ON paper_positions BEGIN UPDATE paper_positions SET quantity=1 WHERE id=NEW.id; END");
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75),now).status,'UNAVAILABLE');
 assert.deepEqual(db.prepare('SELECT status,quantity,current_price,pnl FROM paper_positions').get(),{status:'OPEN',quantity:50,current_price:100,pnl:0});
 db.exec("DROP TRIGGER corrupt_mark; CREATE TRIGGER ignore_mark BEFORE UPDATE ON paper_positions BEGIN SELECT RAISE(IGNORE); END");
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(120),now).status,'UNAVAILABLE');
 }finally{db.close();}
});
test('untimed live-chain mark never auto closes even when stop is crossed',()=>{
 const db=fixture();try{
 assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75,'LIVE'),now).status,'MARKED');
 assert.deepEqual(db.prepare('SELECT status,exit_price,current_price,pnl FROM paper_positions').get(),{status:'OPEN',exit_price:null,current_price:75,pnl:-1250});
 }finally{db.close();}
});

test('durable mark watermark rejects equal or older receipts even if a newer mark was unchanged',()=>{
 const db=fixture();try{
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(100),now).status,'SKIPPED');
  assert.equal(db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1').pluck().get(),now);
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75),now+1).status,'SKIPPED');
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75,'PRACTICE',now-1),now+1).status,'SKIPPED');
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75,'PRACTICE',now+1),now+1).status,'CLOSED');
 }finally{db.close();}
});
test('watermark rolls back together with an unconfirmed settlement',()=>{
 const db=fixture();try{
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(100),now).status,'SKIPPED');
  db.exec("CREATE TRIGGER ignore_mark BEFORE UPDATE ON paper_positions BEGIN SELECT RAISE(IGNORE); END");
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75,'PRACTICE',now+1),now+1).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1').pluck().get(),now);
  assert.equal(db.prepare('SELECT status FROM paper_positions').pluck().get(),'OPEN');
 }finally{db.close();}
});

test('verified automatic settlement commits an exact durable pending review receipt',()=>{
 const db=fixture();try{
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75),now).status,'CLOSED');
  assert.deepEqual(db.prepare('SELECT owner_id,position_id,opened_at,closed_at,exit_price,pnl,reason,state FROM manual_paper_review_outbox_v1').get(),
   {owner_id:pos.userId,position_id:pos.id,opened_at:pos.openedAt,closed_at:new Date(now).toISOString(),exit_price:75,pnl:-1250,reason:'Stop Loss Hit',state:'PENDING'});
 }finally{db.close();}
});
test('unconfirmed durable review receipt rolls back automatic settlement and watermark',()=>{
 const db=fixture();try{
  db.exec("CREATE TABLE manual_paper_review_outbox_v1(owner_id TEXT NOT NULL,position_id TEXT NOT NULL,opened_at TEXT NOT NULL,closed_at TEXT NOT NULL,symbol TEXT NOT NULL,strategy_name TEXT NOT NULL,leg_label TEXT NOT NULL,entry_price REAL NOT NULL,stop_loss REAL,exit_price REAL NOT NULL,pnl REAL NOT NULL,reason TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(owner_id,position_id,opened_at)); CREATE TRIGGER ignore_review BEFORE INSERT ON manual_paper_review_outbox_v1 BEGIN SELECT RAISE(IGNORE); END");
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(100),now).status,'SKIPPED');
  assert.equal(applyVerifiedManualPaperMark(db,pos,chain(75,'PRACTICE',now+1),now+1).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT status FROM paper_positions').pluck().get(),'OPEN');
  assert.equal(db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1').pluck().get(),now);
  assert.equal(db.prepare('SELECT COUNT(*) FROM manual_paper_review_outbox_v1').pluck().get(),0);
 }finally{db.close();}
});
