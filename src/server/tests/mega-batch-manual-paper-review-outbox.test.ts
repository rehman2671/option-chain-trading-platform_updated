import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type {PaperPosition} from '../../types.js';
import {enqueueManualPaperReview,deliverManualPaperReviews,inspectOwnerPaperReviewReceipts,readOwnerPaperReviewLedger,PAPER_REVIEW_DELIVERY_LIMIT,backfillOwnerModeledPaperReviews,inspectOwnerModeledReviewCoverage,OWNER_PAPER_REVIEW_BACKFILL_LIMIT} from '../engine/manualPaperReviewOutbox.js';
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

test('ambiguous legacy review ID shared by distinct owners or entry lives stays pending',()=>{
 const db=fixture();try{
  seed(db);
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,userId:'owner-b'},75,-1250,'Stop Loss Hit',closed)).immediate();
  seed(db,'reused');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'reused',openedAt:'2026-12-02T10:00:00+05:30'},75,-1250,'Stop Loss Hit',closed)).immediate();
  seed(db,'unique');
  let calls=0;const result=deliverManualPaperReviews(db,null,(...args)=>{calls++;writer(db)(...args)});
  assert.equal(result.matched,1);assert.equal(result.pending,4);assert.equal(calls,1);
  assert.deepEqual(db.prepare('SELECT trade_id FROM quant_trade_reviews').pluck().all(),['REV_unique']);
 }finally{db.close();}
});
test('owner-local receipt summary contains no other owner data or authorization',()=>{
 const db=fixture();try{
  seed(db,'own');seed(db,'pending');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'foreign',userId:'owner-b'},75,-1250,'Stop Loss Hit',closed)).immediate();
  writer(db)({...pos,id:'own'},75,-1250,'Stop Loss Hit',closed);
  deliverManualPaperReviews(db,null,()=>{});
  const r=inspectOwnerPaperReviewReceipts(db,'owner-a');
  assert.equal(r.status,'LOCAL_RECEIPTS_PRESENT');assert.equal(r.receiptCount,2);assert.equal(r.pendingCount,1);assert.equal(r.matchingLegacyReviewCount,1);
  assert.equal(r.legacyReviewOwnerCertified,false);assert.equal(r.brokerFillVerified,false);assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);
  assert.equal(inspectOwnerPaperReviewReceipts(db,'owner-b').receiptCount,1);
  assert.equal(inspectOwnerPaperReviewReceipts(db,'owner-c').receiptCount,0);
  assert.equal(inspectOwnerPaperReviewReceipts(db,'GLOBAL').status,'UNAVAILABLE');
 }finally{db.close();}
});
test('corrupt owner receipt evidence suppresses summary without affecting other owners',()=>{
 const db=fixture();try{
  seed(db,'own');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'foreign',userId:'owner-b'},75,-1250,'Stop Loss Hit',closed)).immediate();
  db.prepare("UPDATE manual_paper_review_outbox_v1 SET state='UNKNOWN' WHERE owner_id='owner-a'").run();
  const result=inspectOwnerPaperReviewReceipts(db,'owner-a');
  assert.equal(result.status,'UNAVAILABLE');assert.equal(result.receiptCount,null);assert.equal(result.pendingCount,null);
  assert.equal(inspectOwnerPaperReviewReceipts(db,'owner-b').receiptCount,1);
 }finally{db.close();}
});

test('owner ledger uses durable receipt identity rather than ambiguous global review identifiers',()=>{
 const db=fixture();try{
  seed(db,'same');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'same',userId:'owner-b'},90,-500,'Other owner close',closed)).immediate();
  writer(db)({...pos,id:'same'},75,999,'Stop Loss Hit',closed);
  const a=readOwnerPaperReviewLedger(db,'owner-a'),b=readOwnerPaperReviewLedger(db,'owner-b');
  assert.equal(a.status,'LOCAL_LEDGER');assert.equal(a.totalRows,1);assert.equal(a.items?.[0].modeledGrossPnl,-1250);
  assert.equal(b.totalRows,1);assert.equal(b.items?.[0].modeledGrossPnl,-500);
  assert.equal(a.items?.[0].historicalReviewState,'PENDING');
  assert.equal(a.legacyReviewOwnerCertified,false);assert.equal(a.feesVerified,false);assert.equal(a.brokerFillVerified,false);
  assert.equal(a.orderAuthorized,false);assert.equal(a.capitalReleaseAuthorized,false);
  assert.equal(readOwnerPaperReviewLedger(db,'GLOBAL').status,'UNAVAILABLE');
 }finally{db.close();}
});
test('owner receipt ledger sorts recent settlements and paginates stable ties in each snapshot',()=>{
 const db=fixture();try{
  seed(db,'b');seed(db,'a');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'latest'},100,0,'Manual close','2026-12-07T10:00:00+05:30')).immediate();
  const first=readOwnerPaperReviewLedger(db,'owner-a',2,0),last=readOwnerPaperReviewLedger(db,'owner-a',2,2);
  assert.deepEqual(first.items?.map(r=>r.positionId),['latest','a']);assert.equal(first.hasMore,true);assert.equal(first.totalRows,3);
  assert.deepEqual(last.items?.map(r=>r.positionId),['b']);assert.equal(last.hasMore,false);
  assert.deepEqual(readOwnerPaperReviewLedger(db,'owner-a',20,10).items,[]);
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',101,0).status,'UNAVAILABLE');
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',2,-1).status,'UNAVAILABLE');
 }finally{db.close();}
});
test('owner receipt ledger fails closed even when corruption is outside requested page',()=>{
 const db=fixture();try{
  seed(db,'a');seed(db,'z');
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'foreign',userId:'owner-b'},75,-1250,'Stop Loss Hit',closed)).immediate();
  db.prepare("UPDATE manual_paper_review_outbox_v1 SET state='UNKNOWN' WHERE position_id='z'").run();
  const r=readOwnerPaperReviewLedger(db,'owner-a',1,0);
  assert.equal(r.status,'UNAVAILABLE');assert.equal(r.items,null);assert.equal(r.totalRows,null);
  assert.equal(readOwnerPaperReviewLedger(db,'owner-b').totalRows,1);
 }finally{db.close();}
});
test('owner receipt ledger refuses over-cap history without silently truncating',()=>{
 const db=fixture();try{
  db.transaction(()=>{for(let i=0;i<1001;i++)enqueueManualPaperReview(db,{...pos,id:'leg-'+i},75,-1250,'Manual close',closed);}).immediate();
  const r=readOwnerPaperReviewLedger(db,'owner-a',1,0);
  assert.equal(r.status,'UNAVAILABLE');assert.equal(r.items,null);
  assert.deepEqual(readOwnerPaperReviewLedger(db,'owner-b').items,[]);
 }finally{db.close();}
});

test('review ledger snapshot fence detects receipt insertion and keeps foreign-owner changes isolated',()=>{
 const db=fixture();try{
  seed(db,'first');seed(db,'second');
  const a=readOwnerPaperReviewLedger(db,'owner-a',1,0);
  assert.match(a.snapshotHash??'',/^[a-f0-9]{64}$/);
  db.transaction(()=>enqueueManualPaperReview(db,{...pos,id:'foreign',userId:'owner-b'},75,-1250,'Manual close',closed)).immediate();
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',1,1,a.snapshotHash!).status,'LOCAL_LEDGER');
  assert.notEqual(readOwnerPaperReviewLedger(db,'owner-b',1,0).snapshotHash,a.snapshotHash);
  seed(db,'third');
  const stale=readOwnerPaperReviewLedger(db,'owner-a',1,1,a.snapshotHash!);
  assert.equal(stale.status,'SNAPSHOT_CHANGED');assert.equal(stale.items,null);
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',1,0).totalRows,3);
 }finally{db.close();}
});
test('review delivery state or receipt contents changing invalidate ledger navigation snapshot',()=>{
 const db=fixture();try{
  seed(db,'first');seed(db,'second');
  const a=readOwnerPaperReviewLedger(db,'owner-a',1,0);
  deliverManualPaperReviews(db,null,writer(db));
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',1,1,a.snapshotHash!).status,'SNAPSHOT_CHANGED');
  const b=readOwnerPaperReviewLedger(db,'owner-a',1,0);
  db.prepare("UPDATE manual_paper_review_outbox_v1 SET pnl=1 WHERE position_id='second'").run();
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',1,1,b.snapshotHash!).status,'SNAPSHOT_CHANGED');
  assert.equal(readOwnerPaperReviewLedger(db,'owner-a',1,0,'invalid').status,'UNAVAILABLE');
 }finally{db.close();}
});

test('owner modeled backfill isolates identical legacy position IDs and does not touch global reviews',()=>{
 const db=fixture();try{
  seed(db);db.transaction(()=>enqueueManualPaperReview(db,{...pos,userId:'owner-b'},90,-500,'Other close',closed)).immediate();
  writer(db)(pos,75,999,'Conflicting legacy',closed);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').missingCount,1);
  const r=backfillOwnerModeledPaperReviews(db,null);
  assert.equal(r.inserted,2);assert.equal(r.blocked,0);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').matchingCount,1);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-b').matchingCount,1);
  assert.equal(db.prepare('SELECT gross_pnl FROM quant_trade_reviews').pluck().get(),999);
  assert.deepEqual(db.prepare('SELECT pnl FROM owner_modeled_paper_reviews_v1 ORDER BY owner_id').pluck().all(),[-1250,-500]);
  assert.equal(backfillOwnerModeledPaperReviews(db,null).alreadyPresent,2);
 }finally{db.close();}
});
test('owner modeled backfill distinguishes separate entry lifetimes and ignores delivery state changes',()=>{
 const db=fixture();try{
  seed(db);db.transaction(()=>enqueueManualPaperReview(db,{...pos,openedAt:'2026-12-02T10:00:00+05:30'},75,-1250,'Manual close',closed)).immediate();
  assert.equal(backfillOwnerModeledPaperReviews(db,null).inserted,2);
  db.prepare("UPDATE manual_paper_review_outbox_v1 SET state='MATCHING_REVIEW_PRESENT'").run();
  assert.equal(backfillOwnerModeledPaperReviews(db,null).alreadyPresent,2);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').matchingCount,2);
 }finally{db.close();}
});
test('owner modeled backfill blocks conflicts without overwriting and continues unaffected rows',()=>{
 const db=fixture();try{
  seed(db,'first');backfillOwnerModeledPaperReviews(db,null);
  db.prepare("UPDATE owner_modeled_paper_reviews_v1 SET pnl=7").run();seed(db,'second');
  const r=backfillOwnerModeledPaperReviews(db,null);
  assert.equal(r.blocked,1);assert.equal(r.inserted,1);
  assert.equal(db.prepare("SELECT pnl FROM owner_modeled_paper_reviews_v1 WHERE position_id='first'").pluck().get(),7);
  const c=inspectOwnerModeledReviewCoverage(db,'owner-a');
  assert.equal(c.status,'CONFLICT');assert.equal(c.conflictCount,1);assert.equal(c.matchingCount,1);
 }finally{db.close();}
});
test('owner modeled backfill verifies exact writes and rolls back trigger mutation',()=>{
 const db=fixture();try{
  seed(db,'first');backfillOwnerModeledPaperReviews(db,null);seed(db,'second');
  db.exec("CREATE TRIGGER mutate_projection AFTER INSERT ON owner_modeled_paper_reviews_v1 BEGIN UPDATE owner_modeled_paper_reviews_v1 SET pnl=77 WHERE position_id=NEW.position_id; END");
  assert.equal(backfillOwnerModeledPaperReviews(db,null).blocked,1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM owner_modeled_paper_reviews_v1 WHERE position_id='second'").pluck().get(),0);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').missingCount,1);
 }finally{db.close();}
});
test('owner modeled backfill bounds scan, advances past invalid evidence and wraps',()=>{
 const db=fixture();try{
  for(let i=0;i<OWNER_PAPER_REVIEW_BACKFILL_LIMIT+1;i++)seed(db,'leg-'+i);
  db.prepare("UPDATE manual_paper_review_outbox_v1 SET state='INVALID' WHERE position_id='leg-0'").run();
  const a=backfillOwnerModeledPaperReviews(db,null);
  assert.equal(a.scanned,OWNER_PAPER_REVIEW_BACKFILL_LIMIT);assert.equal(a.blocked,1);
  const b=backfillOwnerModeledPaperReviews(db,a.nextCursor);
  assert.equal(b.inserted,1);assert.equal(b.nextCursor,null);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').status,'UNAVAILABLE');
  assert.equal(backfillOwnerModeledPaperReviews(db,-1).status,'UNAVAILABLE');
 }finally{db.close();}
});
test('owner modeled coverage detects orphan projections and refuses global or foreign attribution',()=>{
 const db=fixture();try{
  seed(db);backfillOwnerModeledPaperReviews(db,null);
  db.prepare('DELETE FROM manual_paper_review_outbox_v1').run();
  const r=inspectOwnerModeledReviewCoverage(db,'owner-a');
  assert.equal(r.status,'CONFLICT');assert.equal(r.orphanCount,1);
  assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);
  assert.equal(r.legacyReviewOwnerCertified,false);assert.equal(r.feesVerified,false);assert.equal(r.brokerFillVerified,false);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-b').receiptCount,0);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'GLOBAL').status,'UNAVAILABLE');
 }finally{db.close();}
});
test('owner modeled backfill rejects changed source and retains immutable prior projection',()=>{
 const db=fixture();try{
  seed(db);backfillOwnerModeledPaperReviews(db,null);
  db.prepare('UPDATE manual_paper_review_outbox_v1 SET pnl=5').run();
  assert.equal(backfillOwnerModeledPaperReviews(db,null).blocked,1);
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').conflictCount,1);
  assert.equal(db.prepare('SELECT pnl FROM owner_modeled_paper_reviews_v1').pluck().get(),-1250);
 }finally{db.close();}
});
test('owner modeled coverage reports empty history without creating a table on read',()=>{
 const db=fixture();try{
  assert.equal(inspectOwnerModeledReviewCoverage(db,'owner-a').status,'LOCAL_COVERAGE_COMPLETE');
  assert.equal(backfillOwnerModeledPaperReviews(db,null).scanned,0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name='owner_modeled_paper_reviews_v1'").pluck().get(),0);
 }finally{db.close();}
});
