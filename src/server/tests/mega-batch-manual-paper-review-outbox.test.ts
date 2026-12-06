import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type {PaperPosition} from '../../types.js';
import {enqueueManualPaperReview,deliverManualPaperReviews,PAPER_REVIEW_DELIVERY_LIMIT} from '../engine/manualPaperReviewOutbox.js';
const opened='2026-12-01T10:00:00+05:30',closed='2026-12-06T10:00:00+05:30';
const pos:PaperPosition={id:'leg',userId:'owner-a',symbol:'NIFTY',strategyName:'paper',strikePrice:25000,type:'CE',action:'BUY',quantity:50,lotSize:50,entryPrice:100,currentPrice:75,pnl:-1250,pnlPercent:-25,status:'OPEN',openedAt:opened,expiry:'2026-12-24',stopLoss:80,targetPrice:130};
function fixture(){
 const db=new Database(':memory:');
 db.exec('CREATE TABLE quant_trade_reviews(trade_id TEXT PRIMARY KEY,symbol TEXT,strategy_name TEXT,entry_time TEXT,exit_time TEXT,exit_reason TEXT,gross_pnl REAL)');
 return db;
}
function seed(db:Database.Database,id='leg'){
 db.transaction(()=>enqueueManualPaperReview(db,{...pos,id},75,-1250,'Stop Loss Hit',closed)).immediate();
}
function writer(db:Database.Database){
 return (p:{id:string;symbol:string;strategyName:string;openedAt:string},_exit:number,pnl:number,reason:string,at:string)=>{
  db.prepare('INSERT INTO quant_trade_reviews VALUES(?,?,?,?,?,?,?)').run('REV_'+p.id,p.symbol,p.strategyName,p.openedAt,at,reason,pnl);
 };
}
test('pending simulated review survives failed delivery and is recovered once with matching readback',()=>{
 const db=fixture();try{
  seed(db);let calls=0;
  assert.equal(deliverManualPaperReviews(db,null,()=>{calls++;throw Error('unavailable')}).pending,1);
  assert.equal(db.prepare('SELECT state FROM manual_paper_review_outbox_v1').pluck().get(),'PENDING');
  assert.equal(deliverManualPaperReviews(db,null,(...args)=>{calls++;writer(db)(...args)}).matched,1);
  assert.equal(deliverManualPaperReviews(db,null,()=>{calls++;}).scanned,0);
  assert.equal(calls,2);assert.equal(db.prepare('SELECT COUNT(*) FROM quant_trade_reviews').pluck().get(),1);
 }finally{db.close();}
});
test('matching preexisting local review is recognized and a conflicting review is never overwritten',()=>{
 const db=fixture();try{
  seed(db,'same');seed(db,'conflict');
  writer(db)({...pos,id:'same'},75,-1250,'Stop Loss Hit',closed);
  writer(db)({...pos,id:'conflict'},75,999,'Stop Loss Hit',closed);
  let calls=0;const r=deliverManualPaperReviews(db,null,()=>{calls++;});
  assert.equal(r.matched,1);assert.equal(r.pending,1);assert.equal(calls,0);
  assert.equal(db.prepare("SELECT gross_pnl FROM quant_trade_reviews WHERE trade_id='REV_conflict'").pluck().get(),999);
 }finally{db.close();}
});
test('unconfirmed delivery receipt rolls back a newly inserted review',()=>{
 const db=fixture();try{
  seed(db);db.exec("CREATE TRIGGER ignore_delivery BEFORE UPDATE ON manual_paper_review_outbox_v1 BEGIN SELECT RAISE(IGNORE); END");
  assert.equal(deliverManualPaperReviews(db,null,writer(db)).pending,1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM quant_trade_reviews').pluck().get(),0);
  assert.equal(db.prepare('SELECT state FROM manual_paper_review_outbox_v1').pluck().get(),'PENDING');
 }finally{db.close();}
});
test('bounded review recovery advances past failed receipts and wraps at end',()=>{
 const db=fixture();try{
  for(let i=0;i<PAPER_REVIEW_DELIVERY_LIMIT+1;i++)seed(db,'leg-'+i);
  const a=deliverManualPaperReviews(db,null,()=>{});
  assert.equal(a.scanned,PAPER_REVIEW_DELIVERY_LIMIT);assert.equal(a.pending,PAPER_REVIEW_DELIVERY_LIMIT);assert.equal(a.nextCursor,PAPER_REVIEW_DELIVERY_LIMIT);
  const b=deliverManualPaperReviews(db,a.nextCursor,writer(db));
  assert.equal(b.matched,1);assert.equal(b.nextCursor,null);
  assert.equal(deliverManualPaperReviews(db,null,writer(db)).matched,PAPER_REVIEW_DELIVERY_LIMIT);
 }finally{db.close();}
});
