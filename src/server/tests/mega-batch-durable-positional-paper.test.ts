import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initDurablePositionalPaperScenario,createPositionalPaperScenario,appendPositionalPaperScenario,appendPositionalPaperBatch,simulatePendingPositionalExit,reviewStoredPositionalPremiumRisk,readPositionalPaperScenario,listPositionalPaperScenarios} from '../engine/ema15m/durablePositionalPaperScenario.js';
const principal={userId:'owner-a',sessionVersion:2},other={userId:'owner-b',sessionVersion:2};
const id='scenario-a',key='NSE_FO|123';
const at=(min:number)=>new Date(Date.UTC(2026,10,25,4,min)).toISOString();
const now=Date.parse(at(55));
const policy={maxSnapshotAgeMinutes:10,maxQuoteAgeMinutes:10,minDeclaredSessionsBeforeExpiry:2,maximumStressedLossINR:10000,overnightGapStressPercent:25,maxSimulatedFillDelaySeconds:60};
function input(expiry='2026-12-02',horizon='1W'){
 const sessions=[...new Set(['2026-11-25','2026-11-26','2026-11-27',expiry])].sort().map(d=>({sessionDate:d,openAt:d+'T09:15:00+05:30',closeAt:d+'T15:30:00+05:30',sourceRecordId:'SIMULATED_'+d}));
 return {horizon,optionType:'CE',maxPaidDebitPaise:1400000,policy,sessions,opening:{at:at(0),instrumentKey:key,expiry,lotSize:65,quantity:130,entryAsk:100,initialStop:80}};
}
function init(db:Database.Database){
 db.exec("CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER);INSERT OR IGNORE INTO users VALUES('owner-a',1,2),('owner-b',1,2)");
 initDurablePositionalPaperScenario(db);
}
const create=(db:Database.Database,i=input())=>createPositionalPaperScenario(db,principal,id,i,now);
function ok(r:any){assert.equal(r.status,'OK');assert.equal(r.orderAuthorized,false);assert.equal(r.liveExecutionAuthorized,false);assert.equal(r.brokerAuthenticated,false);return r;}
function append(db:Database.Database,previous:any,eventId:string,event:unknown){
 return appendPositionalPaperScenario(db,principal,id,{expectedRevision:previous.revision,expectedTailHash:previous.tailHash,eventId,event},now);
}
function snapshot(scope:string,min:number,qty=130){
 return {kind:'MOCK_BROKER_SNAPSHOT',at:at(min),snapshot:{source:'SIMULATED_BROKER_FIXTURE',checkedAt:at(min),accountScopeId:scope,instrumentKey:key,productType:'NRML',accountView:'COMPLETE',netLongQuantity:qty,netShortQuantity:0,protectionStatus:'ACTIVE_NATIVE_SELL',protectedQuantity:qty,protectionOrderId:'SIMULATED_STOP',stopTrigger:85,unresolvedOtherSellOrders:0}};
}
function quote(min:number,bid=105,qty=130){return {kind:'OPTION_L1_OBSERVED',at:at(min),quote:{observedAt:at(min),instrumentKey:key,bid,ask:bid+1,bidQty:qty,askQty:qty}};}
test('four horizons are separate owner-scoped simulated scenarios with fixed debit and calendar',()=>{
 const db=new Database(':memory:');init(db);
 try{
  for(const [h,expiry] of [['1W','2026-12-02'],['2W','2026-12-09'],['4W','2026-12-23'],['8W','2027-01-20']]){
   const result=ok(createPositionalPaperScenario(db,principal,'fixture-'+h,input(expiry,h),now));
   assert.equal(result.horizon,h);assert.equal(result.revision,1);assert.equal(result.assumedPaidDebitPaise,1300000);
   assert.equal(result.calendarAuthenticated,false);assert.equal(result.report.status,'WAITING_FOR_RECONCILIATION');
  }
  assert.equal((listPositionalPaperScenarios(db,principal,now) as any).items.length,4);
  assert.equal((listPositionalPaperScenarios(db,other,now) as any).items.length,0);
 }finally{db.close();}
});
test('reject wrong horizon, budget, impossible time, missing expiry session and extra credential-shaped fields',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const good=input();
  for(const bad of [{...good,horizon:'8W'},{...good,maxPaidDebitPaise:1},{...good,sessions:good.sessions.slice(0,-1)},
   {...good,opening:{...good.opening,at:'2026-11-31T09:15:00+05:30'}},{...good,opening:{...good.opening,quantity:131}},
   {...good,opening:{...good.opening,accessToken:'fixture'}}])assert.equal(create(db,bad as any).status,'INVALID');
  assert.equal((listPositionalPaperScenarios(db,principal,now) as any).items.length,0);
 }finally{db.close();}
});
test('owner isolation and revision/tail conflict survive restart and revoked session cannot append',()=>{
 const dir=mkdtempSync(join(tmpdir(),'paper-scenario-'));const path=join(dir,'db.sqlite');let db=new Database(path);
 try{
  init(db);const original=ok(create(db));
  const a=ok(append(db,original,'broker',snapshot(original.simulatedScope,10)));
  db.close();db=new Database(path);init(db);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(10),now)).tailHash,a.tailHash);
  assert.equal(readPositionalPaperScenario(db,other,id,at(10),now).status,'DENIED');
  assert.equal(append(db,original,'stale',quote(11)).status,'CONFLICT');
  assert.equal(append(db,a,'broker',quote(11)).status,'CONFLICT');
  db.prepare("UPDATE users SET session_version=3 WHERE id='owner-a'").run();
  assert.equal(append(db,a,'revoked',quote(11)).status,'DENIED');
  assert.equal(readPositionalPaperScenario(db,principal,id,at(10),now).status,'DENIED');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('partial exit requires new simulated reconciliation and post-request depth; no automatic close',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const scope=r.simulatedScope;
  r=ok(append(db,r,'broker',snapshot(scope,10)));r=ok(append(db,r,'quote',quote(11)));
  assert.equal(r.report.status,'RECONCILED_PAPER_HOLD');
  r=ok(append(db,r,'review',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  const fill=(min:number,qmin:number)=>({kind:'SIMULATED_EXIT_FILL',at:at(min),requestId:'exit-a',quantity:65,quoteObservedAt:at(qmin),bid:105});
  assert.equal(append(db,r,'bad',fill(13,11)).status,'INVALID');
  r=ok(append(db,r,'post',quote(13)));r=ok(append(db,r,'fill1',fill(13,13)));
  assert.equal(r.report.paperRemainingQuantity,65);assert.equal(r.report.status,'WAITING_FOR_RECONCILIATION');
  r=ok(append(db,r,'post2',quote(14,105,65)));
  assert.equal(append(db,r,'fill2',fill(14,14)).status,'INVALID');
  r=ok(append(db,r,'broker2',snapshot(scope,15,65)));
  // First unconsumed quote remains the 04:14 observation; still within latency.
  r=ok(append(db,r,'fill2',fill(15,14)));
  assert.equal(r.report.status,'PAPER_CLOSED_PENDING_RECONCILIATION');
  assert.equal(r.report.paperRemainingQuantity,0);
 }finally{db.close();}
});
test('out-of-session quotes and tampered stored hash cannot be read as paper evidence',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));
  const q=quote(11);q.at='2026-11-25T16:00:00+05:30';q.quote.observedAt=q.at;
  assert.equal(append(db,r,'after-session',q).status,'INVALID');
  db.prepare("UPDATE positional_paper_scenario_v1 SET tail_hash='bad' WHERE owner_id=? AND scenario_id=?").run(principal.userId,id);
  assert.equal(readPositionalPaperScenario(db,principal,id,at(12),now).status,'UNAVAILABLE');
 }finally{db.close();}
});

test('browser parser accepts actual owner journal report and rejects positive authority or mismatched identity',async()=>{
 const {parsePositionalPaperList,parsePositionalPaperReport}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));const list=listPositionalPaperScenarios(db,principal,now);
  assert.equal(parsePositionalPaperList(list)?.length,1);
  assert.equal(parsePositionalPaperReport(r,id)?.status,'WAITING_FOR_RECONCILIATION');
  assert.equal(parsePositionalPaperReport({...r,liveExecutionAuthorized:true},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,brokerStopInstalled:true}},id),null);
  assert.equal(parsePositionalPaperReport(r,'other'),null);
 }finally{db.close();}
});

test('atomic event batch rolls back every accepted prefix on invalid later event',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));
  const batch:{expectedRevision:number;expectedTailHash:string;events:{eventId:string;event:unknown}[]}={expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[
   {eventId:'broker',event:snapshot(r.simulatedScope,10)},
   {eventId:'quote',event:quote(9)}]};
  assert.equal(appendPositionalPaperBatch(db,principal,id,batch,now).status,'INVALID');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(12),now)).revision,1);
  batch.events[1].event=quote(11);
  const a=ok(appendPositionalPaperBatch(db,principal,id,batch,now));
  assert.equal(a.appliedEvents,2);assert.equal(a.revision,3);
  assert.equal(a.report.status,'RECONCILED_PAPER_HOLD');
  assert.equal(appendPositionalPaperBatch(db,principal,id,batch,now).status,'CONFLICT');
  assert.equal(appendPositionalPaperBatch(db,other,id,batch,now).status,'DENIED');
 }finally{db.close();}
});
test('derived simulated exit uses stored causal bid and pending quantity; cash flow never claims actual realized PnL',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  r=ok(appendPositionalPaperBatch(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[
   {eventId:'broker',event:snapshot(r.simulatedScope,10)},
   {eventId:'quote',event:quote(11)},
   {eventId:'request',event:{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:65,reason:'MANUAL_REVIEW'}}]},now));
  const execute=(eventId:string,t:number)=>({expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId,at:at(t)});
  assert.equal(simulatePendingPositionalExit(db,principal,id,execute('fill',12),now).status,'INVALID');
  r=ok(append(db,r,'post',quote(13,105)));
  assert.equal(simulatePendingPositionalExit(db,principal,id,{...execute('fill',13),bid:999},now).status,'INVALID');
  const x=ok(simulatePendingPositionalExit(db,principal,id,execute('fill',13),now));
  assert.equal(x.report.paperRemainingQuantity,65);
  assert.equal(x.simulatedCashFlow.simulatedExitProceedsPaise,682500);
  assert.equal(x.simulatedCashFlow.simulatedGrossClosedPnlPaise,32500);
  assert.equal(x.simulatedCashFlow.remainingPremiumCostPaise,650000);
  assert.equal(x.simulatedCashFlow.actualRealizedPnlPaise,null);
  assert.equal(x.simulatedCashFlow.feesVerified,false);
  assert.equal(simulatePendingPositionalExit(db,principal,id,execute('duplicate',13),now).status,'CONFLICT');
 }finally{db.close();}
});

test('stored premium review derives marks from owner journal and clears confirmation after simulated recovery',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  r=ok(append(db,r,'broker',snapshot(r.simulatedScope,10)));
  r=ok(append(db,r,'high1',quote(11,160)));
  r=ok(append(db,r,'high2',quote(12,160)));
  const reviewPolicy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,
   minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const evaluate=(t:number)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(t),policy:reviewPolicy},now);
  let v=evaluate(12);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('review unavailable');
  assert.equal(v.review.hypotheticalTrailAlertPremiumPoints,140);
  assert.equal(v.review.maximumLongOptionCashAtRiskINR,13000);
  assert.equal(v.review.realizedPnLINR,null);assert.equal(v.orderAuthorized,false);
  assert.equal(v.feesExcluded,true);
  r=ok(append(db,r,'restart',{kind:'RECOVERY_STARTED',at:at(13)}));
  r=ok(append(db,r,'high3',quote(14,170)));
  v=evaluate(14);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('review unavailable');
  assert.equal(v.review.hypotheticalTrailAlertPremiumPoints,null);
  assert.equal(reviewStoredPositionalPremiumRisk(db,other,id,{asOf:at(14),policy:reviewPolicy},now).status,'DENIED');
  assert.equal(reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(14),policy:reviewPolicy,quotes:[]},now).status,'INVALID');
 }finally{db.close();}
});

test('positional creation rolls back if insert revokes owner session',()=>{
 const db=new Database(':memory:');init(db);
 try{
  db.exec("CREATE TRIGGER revoke_create AFTER INSERT ON positional_paper_scenario_v1 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
  assert.equal(create(db).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM positional_paper_scenario_v1').pluck().get(),0);
  assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
 }finally{db.close();}
});
test('positional append rolls back when a trigger revokes the session',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const original=ok(create(db));
  db.exec("CREATE TRIGGER revoke_append AFTER UPDATE ON positional_paper_scenario_v1 BEGIN UPDATE users SET is_active=0 WHERE id=NEW.owner_id; END");
  assert.equal(append(db,original,'broker',snapshot(original.simulatedScope,10)).status,'UNAVAILABLE');
  assert.equal(db.prepare("SELECT is_active FROM users WHERE id='owner-a'").pluck().get(),1);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(10),now)).revision,1);
 }finally{db.close();}
});
test('positional append rolls back sibling scenario modification',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const original=ok(create(db));const sibling=ok(createPositionalPaperScenario(db,principal,'sibling',input(),now));
  db.exec("CREATE TRIGGER damage_sibling AFTER UPDATE ON positional_paper_scenario_v1 WHEN NEW.scenario_id='scenario-a' BEGIN UPDATE positional_paper_scenario_v1 SET payload_json='{}' WHERE owner_id=NEW.owner_id AND scenario_id='sibling'; END");
  assert.equal(append(db,original,'broker',snapshot(original.simulatedScope,10)).status,'UNAVAILABLE');
  assert.equal(ok(readPositionalPaperScenario(db,principal,'sibling',at(10),now)).tailHash,sibling.tailHash);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(10),now)).revision,1);
 }finally{db.close();}
});
test('positional create rolls back sibling deletion caused by insert trigger',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const original=ok(create(db));
  db.exec("CREATE TRIGGER delete_sibling AFTER INSERT ON positional_paper_scenario_v1 WHEN NEW.scenario_id='sibling' BEGIN DELETE FROM positional_paper_scenario_v1 WHERE owner_id=NEW.owner_id AND scenario_id='scenario-a'; END");
  assert.equal(createPositionalPaperScenario(db,principal,'sibling',input(),now).status,'UNAVAILABLE');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(10),now)).tailHash,original.tailHash);
  assert.equal(db.prepare('SELECT COUNT(*) FROM positional_paper_scenario_v1').pluck().get(),1);
 }finally{db.close();}
});
test('positional batch rolls back earlier valid events if later event revokes session',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const original=ok(create(db));
  db.exec("CREATE TRIGGER revoke_later AFTER UPDATE ON positional_paper_scenario_v1 WHEN NEW.revision=3 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
  const result=appendPositionalPaperBatch(db,principal,id,{expectedRevision:original.revision,expectedTailHash:original.tailHash,events:[
    {eventId:'broker',event:snapshot(original.simulatedScope,10)},{eventId:'quote',event:quote(11)}]},now);
  assert.equal(result.status,'UNAVAILABLE');
  assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(12),now)).revision,1);
 }finally{db.close();}
});

test('closed declared session suppresses current indicative PnL without erasing confirmed paper trail or closing position',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const lateNow=Date.parse(at(361));
  for(const [eventId,event] of [['high1',quote(358,160)],['high2',quote(359,160)]] as const){
   r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId,event},lateNow));
  }
  const reviewPolicy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,
   minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const during=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(359),policy:reviewPolicy},lateNow);
  assert.equal(during.status,'OK');if(during.status!=='OK')throw Error('review unavailable');
  assert.equal(during.markInDeclaredSession,true);assert.equal(during.review.latestIndicativeBidMarkINR,20800);
  const after=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(361),policy:reviewPolicy},lateNow);
  assert.equal(after.status,'OK');if(after.status!=='OK')throw Error('review unavailable');
  assert.equal(after.markInDeclaredSession,false);assert.equal(after.review.latestIndicativeBidMarkINR,null);
  assert.equal(after.review.latestIndicativePnLAfterFeesINR,null);assert.equal(after.review.hypotheticalTrailAlertPremiumPoints,140);
  assert.ok(after.review.alerts.includes('STALE_OR_MISSING_QUOTE_REVIEW'));
  assert.equal(after.review.forced1515NrmlExit,false);assert.equal(after.review.liveExecutionAuthorized,false);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(361),lateNow)).report.paperRemainingQuantity,130);
 }finally{db.close();}
});
test('next session does not inherit yesterday bid as a current mark even under 24-hour freshness policy',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const next='2026-11-26T09:16:00+05:30',later=Date.parse(next);
  r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'previous',event:quote(359,160)},later));
  const reviewPolicy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,
   minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:86400,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const before=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:next,policy:reviewPolicy},later);
  assert.equal(before.status,'OK');if(before.status!=='OK')throw Error('review unavailable');
  assert.equal(before.markInDeclaredSession,false);assert.equal(before.review.latestIndicativeBidMarkINR,null);
  r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'fresh',event:{...quote(0,110),at:next,quote:{...quote(0,110).quote,observedAt:next}}},later));
  const after=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:next,policy:reviewPolicy},later);
  assert.equal(after.status,'OK');if(after.status!=='OK')throw Error('review unavailable');
  assert.equal(after.markInDeclaredSession,true);assert.equal(after.review.latestIndicativeBidMarkINR,14300);
 }finally{db.close();}
});

test('durable paper withdrawal after partial fill preserves cash flow and residual position',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const scope=r.simulatedScope;
  r=ok(append(db,r,'broker',snapshot(scope,10)));r=ok(append(db,r,'quote',quote(11)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  r=ok(append(db,r,'post',quote(13)));
  r=ok(append(db,r,'fill',{kind:'SIMULATED_EXIT_FILL',at:at(13),requestId:'exit-a',quantity:65,quoteObservedAt:at(13),bid:105}));
  const cash=r.simulatedCashFlow;
  r=ok(append(db,r,'withdraw',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:at(14),requestId:'exit-a',reason:'OPERATOR_WITHDRAWN'}));
  assert.equal(r.report.openExitRequestQuantity,0);assert.equal(r.report.paperRemainingQuantity,65);
  assert.deepEqual(r.simulatedCashFlow,cash);
  assert.equal(simulatePendingPositionalExit(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'no-fill',at:at(14)},now).status,'INVALID');
  r=ok(append(db,r,'broker2',snapshot(scope,15,65)));
  r=ok(append(db,r,'quote2',quote(16,105,65)));
  assert.equal(append(db,r,'reuse',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(17),requestId:'exit-a',quantity:65,reason:'MANUAL_REVIEW'}).status,'INVALID');
  r=ok(append(db,r,'replacement',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(17),requestId:'exit-b',quantity:65,reason:'MANUAL_REVIEW'}));
  assert.equal(r.report.status,'PAPER_EXIT_REVIEW_PENDING');
  assert.equal(r.report.openExitRequestQuantity,65);
  assert.deepEqual(r.simulatedCashFlow,cash);
 }finally{db.close();}
});
test('withdrawal batch rejects mismatched request and rolls back accepted prefix',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));
  const batch={expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[
   {eventId:'request',event:{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}},
   {eventId:'withdraw',event:{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:at(13),requestId:'wrong',reason:'STALE_REVIEW'}}]};
  assert.equal(appendPositionalPaperBatch(db,principal,id,batch,now).status,'INVALID');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(13),now)).revision,1);
  batch.events[1].event.requestId='exit-a';
  const x=ok(appendPositionalPaperBatch(db,principal,id,batch,now));
  assert.equal(x.report.openExitRequestQuantity,0);
  assert.equal(x.report.paperRemainingQuantity,130);
  assert.equal(x.appliedEvents,2);
 }finally{db.close();}
});

test('operator withdrawal payload uses exact durable request, revision and tail, never a broker instruction',async()=>{
 const {parsePositionalPaperReport,buildPaperWithdrawal}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  assert.equal(r.pendingExitReviewId,null);
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  assert.equal(r.pendingExitReviewId,'exit-a');
  const view=parsePositionalPaperReport(r,id);assert.ok(view);
  const payload=buildPaperWithdrawal(view,'withdraw',at(13),'STALE_REVIEW');
  assert.deepEqual(payload,{expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[{eventId:'withdraw',event:{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:at(13),requestId:'exit-a',reason:'STALE_REVIEW'}}]});
  const x=ok(appendPositionalPaperBatch(db,principal,id,payload,now));
  assert.equal(x.pendingExitReviewId,null);assert.equal(x.report.paperRemainingQuantity,130);
  assert.equal(x.report.openExitRequestQuantity,0);
  assert.equal(appendPositionalPaperBatch(db,principal,id,payload,now).status,'CONFLICT');
  assert.equal(buildPaperWithdrawal(parsePositionalPaperReport(x,id)!,'again',at(14),'STALE_REVIEW'),null);
 }finally{db.close();}
});
test('operator parser rejects contradictory review identity and quantity and disables older payload withdrawal',async()=>{
 const {parsePositionalPaperReport,buildPaperWithdrawal}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  assert.equal(parsePositionalPaperReport({...r,pendingExitReviewId:'exit-a'},id),null);
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  for(const pendingExitReviewId of [null,'','bad id',42])assert.equal(parsePositionalPaperReport({...r,pendingExitReviewId},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,openExitRequestQuantity:131}},id),null);
  const legacy=parsePositionalPaperReport({...r,pendingExitReviewId:undefined},id);assert.ok(legacy);
  assert.equal(buildPaperWithdrawal(legacy,'withdraw',at(13),'STALE_REVIEW'),null);
  const view=parsePositionalPaperReport(r,id);assert.ok(view);
  assert.equal(buildPaperWithdrawal(view,'bad id',at(13),'STALE_REVIEW'),null);
  assert.equal(buildPaperWithdrawal(view,'withdraw','2026-11-25T09:30:00','STALE_REVIEW'),null);
  assert.equal(buildPaperWithdrawal(view,'withdraw',at(13),'CANCEL_BROKER' as any),null);
 }finally{db.close();}
});

test('durable positional opening rejects exact close and retains no scenario',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const i=input();i.opening.at='2026-11-25T15:30:00+05:30';
  assert.equal(createPositionalPaperScenario(db,principal,id,i,Date.parse(i.opening.at)).status,'INVALID');
  assert.equal((listPositionalPaperScenarios(db,principal,Date.parse(i.opening.at)) as any).items.length,0);
 }finally{db.close();}
});
test('durable closing-instant quote receipt rejects without advancing revision',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));const close='2026-11-25T15:30:00+05:30',closeMs=Date.parse(close);
  for(const observedAt of [close,'2026-11-25T15:29:59+05:30']){
   const event={...quote(0),at:close,quote:{...quote(0).quote,observedAt}};
   const result=appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'close-quote',event},closeMs);
   assert.equal(result.status,'INVALID');
   assert.equal(ok(readPositionalPaperScenario(db,principal,id,close,closeMs)).revision,1);
  }
 }finally{db.close();}
});

test('paper trail confirmation needs observed-time separation, not delayed delivery alone',async()=>{
 const {reviewPhase76NrmlPaperRisk}=await import('../engine/ema15m/adaptivePhase76NrmlPaperRiskMonitor.js');
 const position={source:'HYPOTHETICAL_LONG_OPTION_NOT_BROKER_POSITION' as const,instrumentKey:key,horizon:'1W' as const,optionType:'CE' as const,enteredAt:at(0),assumedExchangeExpiryDateIST:'2026-12-02',lotSize:65,lots:2,assumedEntryAskPremiumPoints:100,assumedNonRecoverableFeesINR:0};
 const policy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP' as const,armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
 const q=(observedAt:string,receivedAt:string,bid:number)=>({source:'MANUAL_OR_SYNTHETIC_PAPER_MARK_NOT_VERIFIED_L1' as const,observedAt,receivedAt,bestBidPremiumPoints:bid,displayedBestBidDepthLots:2});
 const evaluate=(quotes:ReturnType<typeof q>[],evaluationAt:string)=>reviewPhase76NrmlPaperRisk({mode:'OFFLINE_NRML_PAPER_RISK_REVIEW_V1',position,policy,quotes,evaluationAt});
 const first=q(at(10),at(10),160);
 const burst=q(new Date(Date.parse(at(10))+1000).toISOString(),at(11),160);
 const result=evaluate([first,burst],at(11));
 assert.equal(result.hypotheticalTrailAlertPremiumPoints,null);
 assert.equal(result.paperConfirmationCount,0);
 assert.ok(result.alerts.includes('UNCONFIRMED_PREMIUM_SPIKE_IGNORED'));
 const confirmed=evaluate([first,burst,q(at(12),at(12),160)],at(12));
 assert.equal(confirmed.hypotheticalTrailAlertPremiumPoints,140);
 assert.equal(confirmed.paperConfirmationCount,2);
 const raised=evaluate([first,q(at(11),at(11),160),q(at(12),at(12),190),q(new Date(Date.parse(at(12))+1000).toISOString(),at(13),190)],at(13));
 assert.equal(raised.hypotheticalTrailAlertPremiumPoints,140);
 assert.equal(raised.paperConfirmationCount,2);
 assert.equal(raised.liveExecutionAuthorized,false);
});
test('paper trail confirmation expires from original observation rather than receipt',async()=>{
 const {reviewPhase76NrmlPaperRisk}=await import('../engine/ema15m/adaptivePhase76NrmlPaperRiskMonitor.js');
 const q=(o:number,r:number)=>({source:'MANUAL_OR_SYNTHETIC_PAPER_MARK_NOT_VERIFIED_L1' as const,observedAt:at(o),receivedAt:at(r),bestBidPremiumPoints:160,displayedBestBidDepthLots:2});
 const result=reviewPhase76NrmlPaperRisk({mode:'OFFLINE_NRML_PAPER_RISK_REVIEW_V1',evaluationAt:at(16),
  position:{source:'HYPOTHETICAL_LONG_OPTION_NOT_BROKER_POSITION',instrumentKey:key,horizon:'1W',optionType:'CE',enteredAt:at(0),assumedExchangeExpiryDateIST:'2026-12-02',lotSize:65,lots:2,assumedEntryAskPremiumPoints:100,assumedNonRecoverableFeesINR:0},
  policy:{source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2},quotes:[q(10,14),q(16,16)]});
 assert.equal(result.hypotheticalTrailAlertPremiumPoints,null);
 assert.equal(result.paperConfirmationCount,0);
});
test('standalone risk review never treats previous IST day quote as current mark under long age policy',async()=>{
 const {reviewPhase76NrmlPaperRisk}=await import('../engine/ema15m/adaptivePhase76NrmlPaperRiskMonitor.js');
 const next='2026-11-26T09:16:00+05:30';
 const result=reviewPhase76NrmlPaperRisk({mode:'OFFLINE_NRML_PAPER_RISK_REVIEW_V1',evaluationAt:next,
  position:{source:'HYPOTHETICAL_LONG_OPTION_NOT_BROKER_POSITION',instrumentKey:key,horizon:'1W',optionType:'CE',enteredAt:at(0),assumedExchangeExpiryDateIST:'2026-12-02',lotSize:65,lots:2,assumedEntryAskPremiumPoints:100,assumedNonRecoverableFeesINR:0},
  policy:{source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:86400,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2},
  quotes:[{source:'MANUAL_OR_SYNTHETIC_PAPER_MARK_NOT_VERIFIED_L1',observedAt:at(359),receivedAt:at(359),bestBidPremiumPoints:160,displayedBestBidDepthLots:2}]});
 assert.equal(result.latestIndicativeBidMarkINR,null);
 assert.equal(result.latestIndicativePnLAfterFeesINR,null);
 assert.ok(result.alerts.includes('STALE_OR_MISSING_QUOTE_REVIEW'));
 assert.equal(result.alerts.includes('UNCONFIRMED_PREMIUM_SPIKE_IGNORED'),false);
 assert.equal(result.brokerOrderInstruction,null);
});

test('stored premium browser parser binds actual paper review to scenario, revision, tail and evaluation timestamp',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  r=ok(append(db,r,'high1',quote(11,160)));
  r=ok(append(db,r,'high2',quote(12,160)));
  const policy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(12),policy},now);
  const parsed=parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(12),policy);
  assert.ok(parsed);assert.equal(parsed.trail,140);assert.equal(parsed.cashAtRisk,13000);
  assert.equal(parseStoredPremiumReview(raw,id,r.revision+1,r.tailHash,at(12),policy),null);
  assert.equal(parseStoredPremiumReview(raw,id,r.revision,'0'.repeat(64),at(12),policy),null);
  assert.equal(parseStoredPremiumReview(raw,'another',r.revision,r.tailHash,at(12),policy),null);
  assert.equal(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(13),policy),null);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(12),now)).revision,r.revision);
 }finally{db.close();}
});
test('stored premium browser parser refuses execution authority and contradictory stale mark',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'high',quote(11,160)));
  const policy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(11),policy},now);
  assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('unavailable');
  const parse=(x:unknown)=>parseStoredPremiumReview(x,id,r.revision,r.tailHash,at(11),policy);
  assert.ok(parse(raw));
  assert.equal(parse({...raw,evaluatedPolicy:{...policy,armGainPremiumPoints:60}}),null);
  assert.equal(parse({...raw,evaluatedPolicy:{...policy,extra:true}}),null);
  assert.equal(parse({...raw,evaluatedPolicy:undefined}),null);
  assert.equal(parse({...raw,evaluatedPolicy:{...policy,maximumQuoteAgeSeconds:'300'}}),null);
  assert.equal(parse({...raw,evaluatedPolicy:Object.fromEntries(Object.entries(policy).reverse())})!==null,true);
  for(const bad of [{...raw,orderAuthorized:true},{...raw,markInDeclaredSession:false},{...raw,review:{...raw.review,liveExecutionAuthorized:true}},{...raw,review:{...raw.review,realizedPnLINR:10}},{...raw,review:{...raw.review,alerts:['UNKNOWN_ALERT']}}])assert.equal(parse(bad),null);
 }finally{db.close();}
});

const explicitPremiumPolicy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
test('structured positional premium policy requires every explicit input and rejects invalid bounds',async()=>{
 const {parsePaperPremiumPolicyFields,validPaperPremiumPolicy,premiumPolicyFields}=await import('../../lib/paperPremiumPolicy.js');
 const fields=Object.fromEntries(premiumPolicyFields.map(f=>[f.key,String(explicitPremiumPolicy[f.key])]));
 assert.deepEqual(parsePaperPremiumPolicyFields(fields),explicitPremiumPolicy);
 for(const patch of [{armGainPremiumPoints:''},{givebackAlertPremiumPoints:'50'},{targetAlertPremiumPoints:'49'},{minimumConfirmGapSeconds:'0'},{maximumQuoteAgeSeconds:'1.5'},{maximumPaidDebitPlusFeesINR:'Infinity'},{expiryReviewCalendarDays:'31'},{maximumIndicativeLossINR:'1e3'}])
  assert.equal(parsePaperPremiumPolicyFields({...fields,...patch}),null);
 assert.equal(validPaperPremiumPolicy({...explicitPremiumPolicy,extra:true}),false);
});
test('stored premium review exposes closed-session reason and historical trail without current mark',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'high1',quote(11,160)));r=ok(append(db,r,'high2',quote(12,160)));
  const close='2026-11-25T15:30:00+05:30';
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:close,policy:explicitPremiumPolicy},Date.parse(close));
  const view=parseStoredPremiumReview(raw,id,r.revision,r.tailHash,close,explicitPremiumPolicy);
  assert.ok(view);assert.equal(view.mark,null);assert.equal(view.pnl,null);assert.equal(view.trail,140);assert.equal(view.confirmationCount,2);
  assert.equal(view.markInDeclaredSession,false);assert.ok(view.reasonCodes.includes('CURRENT_MARK_OUTSIDE_DECLARED_SESSION_OR_UNAVAILABLE'));
 }finally{db.close();}
});
test('stored premium review parser rejects missing provenance, inconsistent confirmation counts and status',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'high1',quote(11,160)));r=ok(append(db,r,'high2',quote(12,160)));
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(12),policy:explicitPremiumPolicy},now);
  assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('unavailable');
  const parse=(v:unknown)=>parseStoredPremiumReview(v,id,r.revision,r.tailHash,at(12),explicitPremiumPolicy);
  assert.ok(parse(raw));
  for(const patch of [{reasonCodes:[]},{paperConfirmationCount:1},{paperConfirmationCount:0},{hypotheticalTrailAlertPremiumPoints:null},{existingMisIntradaySquareOffUnchanged:false},{daysUntilClaimedExpiryIST:1.5},{latestIndicativeBidMarkINR:-1},{assumedPaidDebitPlusFeesINR:1},{reasonCodes:[...raw.review.reasonCodes,'CURRENT_MARK_OUTSIDE_DECLARED_SESSION_OR_UNAVAILABLE']}])
   assert.equal(parse({...raw,review:{...raw.review,...patch}}),null);
  assert.equal(parse({...raw,lifecycleStatus:'INVALID_JOURNAL'}),null);
 }finally{db.close();}
});

test('stored residual premium review excludes delayed pre-fill observation and re-arms only from fresh pair',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  r=ok(append(db,r,'snapshot',snapshot(r.simulatedScope,10)));
  r=ok(append(db,r,'initial',quote(11)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:65,reason:'MANUAL_REVIEW'}));
  r=ok(append(db,r,'post',quote(13)));
  r=ok(append(db,r,'fill',{kind:'SIMULATED_EXIT_FILL',at:at(14),requestId:'exit-a',quantity:65,quoteObservedAt:at(13),bid:105}));
  r=ok(append(db,r,'snapshot2',snapshot(r.simulatedScope,15,65)));
  r=ok(append(db,r,'delayed',{...quote(16,180,65),quote:{...quote(16,180,65).quote,observedAt:at(14)}}));
  const evaluate=(min:number)=>{
   const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(min),policy:explicitPremiumPolicy},now);
   const view=parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(min),explicitPremiumPolicy);
   assert.ok(view);return view;
  };
  const blocked=evaluate(16);
  assert.equal(blocked.mark,null);assert.equal(blocked.trail,null);assert.equal(blocked.cashAtRisk,6500);
  r=ok(append(db,r,'fresh1',quote(17,160,65)));
  assert.equal(evaluate(17).trail,null);
  r=ok(append(db,r,'fresh2',quote(18,160,65)));
  const confirmed=evaluate(18);assert.equal(confirmed.trail,140);assert.equal(confirmed.confirmationCount,2);
  assert.equal(confirmed.mark,10400);
 }finally{db.close();}
});

test('derived paper exit reports missed first quote and explicit withdrawal permits fresh request',async()=>{
 const {parsePositionalPaperReport,paperExitQuoteBlocked,buildPaperWithdrawal}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'snapshot',snapshot(r.simulatedScope,10)));
  r=ok(append(db,r,'initial',quote(11)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  const simulate=(min:number)=>simulatePendingPositionalExit(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'derived',at:at(min)},now);
  assert.equal((simulate(12) as any).reason,'EXIT_REVIEW_AWAITING_FIRST_ELIGIBLE_QUOTE');
  r=ok(append(db,r,'first',quote(13)));
  const expired=ok(readPositionalPaperScenario(db,principal,id,at(15),now));
  const v=parsePositionalPaperReport(expired,id);assert.ok(v);assert.equal(paperExitQuoteBlocked(v),true);
  assert.equal((simulate(15) as any).reason,'EXIT_REVIEW_FIRST_QUOTE_EXPIRED');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(15),now)).revision,r.revision);
  const withdrawal=buildPaperWithdrawal(v,'withdraw',at(15),'STALE_REVIEW');assert.ok(withdrawal);
  r=ok(appendPositionalPaperBatch(db,principal,id,withdrawal,now));
  assert.equal(r.report.paperRemainingQuantity,130);
  r=ok(append(db,r,'request2',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(16),requestId:'exit-b',quantity:130,reason:'MANUAL_REVIEW'}));
  r=ok(append(db,r,'fresh',quote(17)));
  const ready=parsePositionalPaperReport(r,id);assert.ok(ready);assert.equal(paperExitQuoteBlocked(ready),false);
  const filled=ok(simulate(17));assert.equal(filled.report.paperRemainingQuantity,0);
  assert.equal(filled.report.status,'PAPER_CLOSED_PENDING_RECONCILIATION');
 }finally{db.close();}
});


test('durable close clearance uses post-fill and post-restart capture clocks, with queue parity',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const scope=r.simulatedScope;
  r=ok(append(db,r,'broker',snapshot(scope,10)));r=ok(append(db,r,'initial',quote(11)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  r=ok(append(db,r,'post',quote(13)));
  r=ok(append(db,r,'fill',{kind:'SIMULATED_EXIT_FILL',at:at(14),requestId:'exit-a',quantity:130,quoteObservedAt:at(13),bid:105}));
  const clear=(receipt:number,capture:number)=>{const s=snapshot(scope,receipt,0);return {...s,snapshot:{...s.snapshot,checkedAt:at(capture),protectionStatus:'CANCELLED',protectionOrderId:null,stopTrigger:null}};};
  const queue=(minute:number)=>(listPositionalPaperScenarios(db,principal,Date.parse(at(minute))) as any).reviewQueue.items[0].priority;
  r=ok(append(db,r,'clear',clear(17,15)));assert.equal(r.report.status,'PAPER_CLOSED_RECONCILED');assert.equal(queue(17),'CLOSED');
  r=ok(append(db,r,'restart',{kind:'RECOVERY_STARTED',at:at(18)}));assert.equal(queue(18),'CLOSED_REVIEW');
  r=ok(append(db,r,'same-boundary',clear(18,18)));assert.equal(r.report.status,'PAPER_CLOSED_PENDING_RECONCILIATION');assert.equal(queue(18),'CLOSED_REVIEW');
  r=ok(append(db,r,'fresh',clear(20,19)));assert.equal(r.report.status,'PAPER_CLOSED_RECONCILED');assert.equal(queue(20),'CLOSED');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(20),now)).report.paperRemainingQuantity,0);
  assert.equal(r.simulatedCashFlow.actualRealizedPnlPaise,null);
 }finally{db.close();}
});


test('structured exit review supports one lot, explicit withdrawal and all remaining without fill authority',async()=>{
 const {parsePositionalPaperReport,buildPaperExitReview,buildPaperWithdrawal}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const view=parsePositionalPaperReport(r,id);assert.ok(view);assert.equal(view.lotSize,65);assert.equal(view.latestEventAt,at(0));
  const first=buildPaperExitReview(view,'request-event','review-1',at(12),'65','GIVEBACK_REVIEW');assert.ok(first);
  assert.deepEqual(first,{expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[{eventId:'request-event',event:{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'review-1',quantity:65,reason:'GIVEBACK_REVIEW'}}]});
  r=ok(appendPositionalPaperBatch(db,principal,id,first,now));assert.equal(r.report.paperRemainingQuantity,130);assert.equal(r.report.openExitRequestQuantity,65);
  const pending=parsePositionalPaperReport(r,id);assert.ok(pending);
  assert.equal(buildPaperExitReview(pending,'duplicate','review-2',at(13),'130','MANUAL_REVIEW'),null);
  assert.equal(appendPositionalPaperBatch(db,principal,id,first,now).status,'CONFLICT');
  const withdrawal=buildPaperWithdrawal(pending,'withdraw',at(13),'OPERATOR_WITHDRAWN');assert.ok(withdrawal);
  r=ok(appendPositionalPaperBatch(db,principal,id,withdrawal,now));
  const all=buildPaperExitReview(parsePositionalPaperReport(r,id)!,'request-all','review-2',at(14),'130','EXPIRY_REVIEW');assert.ok(all);
  r=ok(appendPositionalPaperBatch(db,principal,id,all,now));assert.equal(r.report.openExitRequestQuantity,130);assert.equal(r.report.paperRemainingQuantity,130);
  assert.equal(r.simulatedCashFlow.simulatedExitedQuantity,0);assert.equal(r.simulatedCashFlow.actualRealizedPnlPaise,null);
 }finally{db.close();}
});

test('structured exit review rejects fractional, excess or malformed lots, clocks and reason codes',async()=>{
 const {parsePositionalPaperReport,buildPaperExitReview}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'snapshot',snapshot(r.simulatedScope,10)));
  const view=parsePositionalPaperReport(r,id);assert.ok(view);
  for(const q of ['0','1','64','66','131','195','65.0','6.5e1','-65','Infinity',''])assert.equal(buildPaperExitReview(view,'ev','req',at(11),q,'MANUAL_REVIEW'),null);
  for(const t of [at(9),'2026-11-31T09:30:00+05:30','2026-11-25T09:30:00','2026-11-25T24:00:00Z','2026-11-25T09:30:00+15:00'])assert.equal(buildPaperExitReview(view,'ev','req',t,'65','MANUAL_REVIEW'),null);
  assert.equal(buildPaperExitReview(view,'bad id','req',at(11),'65','MANUAL_REVIEW'),null);
  assert.equal(buildPaperExitReview(view,'ev','bad id',at(11),'65','MANUAL_REVIEW'),null);
  assert.equal(buildPaperExitReview(view,'ev','req',at(11),'65','BROKER_SELL'),null);
  assert.ok(buildPaperExitReview(view,'ev','req',at(11),'65','MANUAL_REVIEW'));
 }finally{db.close();}
});

test('structured exit review parser binds lot size and event clock to journal revision and residual',async()=>{
 const {parsePositionalPaperReport}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));assert.ok(parsePositionalPaperReport(r,id));
  for(const patch of [{lotSize:0},{lotSize:64},{quantity:65},{positionId:'other'},{at:'2026-11-31T04:00:00Z'}]){
   const entries=r.journal.entries.map((row:any,i:number)=>i===0?{...row,event:{...row.event,...patch}}:row);
   assert.equal(parsePositionalPaperReport({...r,journal:{...r.journal,entries}},id),null);
  }
  assert.equal(parsePositionalPaperReport({...r,journal:{...r.journal,entries:[]}},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,paperRemainingQuantity:66}},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,status:'PAPER_CLOSED_RECONCILED'}},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,status:'PAPER_EXIT_REVIEW_PENDING'}},id),null);
  assert.equal(parsePositionalPaperReport({...r,report:{...r.report,journalTailHash:'0'.repeat(64)}},id),null);
 }finally{db.close();}
});


test('structured hypothetical observation and recovery use guarded event batch and preserve pending review',async()=>{
 const {parsePositionalPaperReport,buildPaperQuoteObservation,buildPaperRecovery}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'snapshot',snapshot(r.simulatedScope,10)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:65,reason:'MANUAL_REVIEW'}));
  const input={eventId:'q1',at:at(13),observedAt:at(13),bid:'105.25',ask:'106',bidQty:'65',askQty:'130'};
  let v=parsePositionalPaperReport(r,id);assert.ok(v);assert.equal(v.instrumentKey,key);
  const payload=buildPaperQuoteObservation(v,input);assert.ok(payload);
  r=ok(appendPositionalPaperBatch(db,principal,id,payload,now));
  assert.equal(r.report.paperRemainingQuantity,130);assert.equal(r.report.openExitRequestQuantity,65);
  assert.ok(r.report.reasons.includes('EXIT_REVIEW_FIRST_QUOTE_DEPTH_INSUFFICIENT'));
  v=parsePositionalPaperReport(r,id);assert.ok(v);assert.equal(v.latestQuoteAt,at(13));
  const recovery=buildPaperRecovery(v,'restart',at(14));assert.ok(recovery);
  assert.equal(appendPositionalPaperBatch(db,other,id,recovery,now).status,'DENIED');
  r=ok(appendPositionalPaperBatch(db,principal,id,recovery,now));
  v=parsePositionalPaperReport(r,id);assert.ok(v);assert.equal(v.latestQuoteAt,null);assert.equal(v.observationBoundaryAt,at(14));
  assert.equal(v.pendingExitReviewId,'exit-a');assert.equal(v.paperRemainingQuantity,130);
  assert.equal(buildPaperQuoteObservation(v,{...input,eventId:'old',at:at(15),observedAt:at(14)}),null);
  assert.equal(appendPositionalPaperBatch(db,principal,id,payload,now).status,'CONFLICT');
  const next=buildPaperQuoteObservation(v,{...input,eventId:'q2',at:at(16),observedAt:at(15),bidQty:'130'});assert.ok(next);
  r=ok(appendPositionalPaperBatch(db,principal,id,next,now));
  assert.equal(r.report.status,'WAITING_FOR_RECONCILIATION');
  assert.equal(r.simulatedCashFlow.simulatedExitedQuantity,0);
 }finally{db.close();}
});

test('structured hypothetical observation rejects crossed books, bad depth, invalid clocks and repeat observations',async()=>{
 const {parsePositionalPaperReport,buildPaperQuoteObservation,buildPaperRecovery}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'initial',quote(11)));
  const v=parsePositionalPaperReport(r,id);assert.ok(v);
  const input={eventId:'q2',at:at(13),observedAt:at(12),bid:'105',ask:'106',bidQty:'130',askQty:'130'};
  assert.ok(buildPaperQuoteObservation(v,input));
  for(const patch of [{eventId:'bad id'},{at:at(10)},{observedAt:at(11)},{observedAt:at(14)},{at:'2026-11-31T04:00:00Z'},{bid:'0'},{bid:'1e2'},{bid:'106'},{ask:'104'},{ask:'100001'},{bidQty:'0'},{askQty:'1.5'},{bidQty:'10000001'}])
   assert.equal(buildPaperQuoteObservation(v,{...input,...patch}),null);
  assert.equal(buildPaperRecovery(v,'restart',at(10)),null);
  assert.equal(buildPaperRecovery(v,'bad id',at(12)),null);
  const outOfSession='2026-11-25T10:00:00Z';
  const out=buildPaperQuoteObservation(v,{...input,at:outOfSession,observedAt:outOfSession});assert.ok(out);
  assert.equal(appendPositionalPaperBatch(db,principal,id,out,Date.parse(outOfSession)).status,'INVALID');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(13),now)).revision,r.revision);
 }finally{db.close();}
});

test('structured observation parser rejects contradictory contract, sequence and quote clocks',async()=>{
 const {parsePositionalPaperReport}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'q1',quote(11)));r=ok(append(db,r,'q2',quote(12)));
  assert.ok(parsePositionalPaperReport(r,id));
  for(const patch of [{instrumentKey:'NSE_FO|999'},{observedAt:at(11)},{observedAt:at(13)}]){
   const entries=r.journal.entries.map((row:any,i:number)=>i===2?{...row,event:{...row.event,quote:{...row.event.quote,...patch}}}:row);
   assert.equal(parsePositionalPaperReport({...r,journal:{...r.journal,entries}},id),null);
  }
  const entries=r.journal.entries.map((row:any,i:number)=>i===1?{...row,sequence:99}:row);
  assert.equal(parsePositionalPaperReport({...r,journal:{...r.journal,entries}},id),null);
 }finally{db.close();}
});


test('structured manual opening builds exact durable payload across all four horizons and both option types',async()=>{
 const {buildStructuredOpening,blankOpening}=await import('../../components/StructuredPositionalOpening.js');
 const db=new Database(':memory:');init(db);
 try{
  for(const [h,expiry] of [['1W','2026-12-02'],['2W','2026-12-09'],['4W','2026-12-23'],['8W','2027-01-20']]){
   for(const optionType of ['CE','PE']){
    const i=input(expiry,h);
    const d={...blankOpening(),...i.opening,optionType,horizon:h,lotSize:'65',lots:'2',entryAsk:'100',initialStop:'80',maxPaidDebitPaise:'1400000',policy:Object.fromEntries(Object.entries(i.policy).map(([k,v])=>[k,String(v)])) as ReturnType<typeof blankOpening>['policy'],sessions:i.sessions};
    const v=buildStructuredOpening(d);assert.ok(v.ok);if(!v.ok)continue;
    assert.deepEqual(v.payload,{...i,optionType});assert.equal(v.debitPaise,1300000);
    const r=ok(createPositionalPaperScenario(db,principal,h+'-'+optionType,v.payload,now));
    assert.equal(r.report.paperRemainingQuantity,130);assert.equal(r.report.status,'WAITING_FOR_RECONCILIATION');
    assert.equal(r.calendarAuthenticated,false);
   }
  }
  assert.equal((listPositionalPaperScenarios(db,principal,now) as any).items.length,8);
  assert.equal((listPositionalPaperScenarios(db,other,now) as any).items.length,0);
 }finally{db.close();}
});

test('structured opening refuses invalid horizon, lot, premiums, debit, clocks and missing fixture calendar',async()=>{
 const {buildStructuredOpening,blankOpening}=await import('../../components/StructuredPositionalOpening.js');
 const i=input();
 const d={...blankOpening(),...i.opening,horizon:i.horizon,lotSize:'65',lots:'2',entryAsk:'100',initialStop:'80',maxPaidDebitPaise:'1400000',policy:Object.fromEntries(Object.entries(i.policy).map(([k,v])=>[k,String(v)])) as ReturnType<typeof blankOpening>['policy'],sessions:i.sessions};
 assert.ok(buildStructuredOpening(d).ok);
 for(const patch of [{horizon:'8W'},{optionType:'FUT'},{instrumentKey:'NSE_EQ|123'},{expiry:'2026-11-31'},{at:'2026-11-25T15:30:00+05:30'},{at:'2026-11-25T09:30:00'},{lotSize:'0'},{lots:'1.5'},{lots:'200000'},{entryAsk:'0'},{initialStop:'100'},{maxPaidDebitPaise:'1299999'},{sessions:[]},{sessions:i.sessions.slice(0,-1)},{sessions:[...i.sessions].reverse()},{sessions:[i.sessions[0],...i.sessions]},{policy:{...d.policy,maxQuoteAgeMinutes:'61'}},{policy:{...d.policy,overnightGapStressPercent:'-1'}},{policy:{...d.policy,minDeclaredSessionsBeforeExpiry:'0'}}])assert.equal(buildStructuredOpening({...d,...patch}).ok,false);
 assert.equal(buildStructuredOpening(blankOpening()).ok,false);
 const changed=buildStructuredOpening({...d,entryAsk:'100.001',maxPaidDebitPaise:'1300130'});assert.ok(changed.ok);if(changed.ok)assert.equal(changed.debitPaise,1300130);
 assert.equal(buildStructuredOpening({...d,entryAsk:'100.001',maxPaidDebitPaise:'1300129'}).ok,false);
});

test('structured opening keeps durable server authority for future event, duplicate scenario and revoked owner',async()=>{
 const {buildStructuredOpening,blankOpening}=await import('../../components/StructuredPositionalOpening.js');
 const db=new Database(':memory:');init(db);
 try{
  const i=input();const d={...blankOpening(),...i.opening,at:at(56),horizon:i.horizon,lotSize:'65',lots:'2',entryAsk:'100',initialStop:'80',maxPaidDebitPaise:'1400000',policy:Object.fromEntries(Object.entries(i.policy).map(([k,v])=>[k,String(v)])) as ReturnType<typeof blankOpening>['policy'],sessions:i.sessions};
  const future=buildStructuredOpening(d);assert.ok(future.ok);if(!future.ok)return;
  assert.equal(createPositionalPaperScenario(db,principal,id,future.payload,now).status,'INVALID');
  const valid=buildStructuredOpening({...d,at:at(0)});assert.ok(valid.ok);if(!valid.ok)return;
  ok(createPositionalPaperScenario(db,principal,id,valid.payload,now));
  assert.equal(createPositionalPaperScenario(db,principal,id,valid.payload,now).status,'CONFLICT');
  db.prepare("UPDATE users SET session_version=3 WHERE id='owner-a'").run();
  assert.equal(createPositionalPaperScenario(db,principal,'new-id',valid.payload,now).status,'DENIED');
 }finally{db.close();}
});


function reconciliationDraft(min:number,patch:Record<string,string>={}){
 return {eventId:'snap-'+min,at:at(min),checkedAt:at(min),netLongQuantity:'130',netShortQuantity:'0',protectedQuantity:'130',unresolvedOtherSellOrders:'0',protectionStatus:'ACTIVE_NATIVE_SELL',protectionOrderId:'SIMULATED_STOP',stopTrigger:'85',...patch};
}
test('structured reconciliation records negative fixture states and only reconciles on fresh matching evidence',async()=>{
 const {parsePositionalPaperReport,buildPaperReconciliation}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'q',quote(10)));
  const record=(min:number,patch:Record<string,string>={})=>{
   const v=parsePositionalPaperReport(r,id);assert.ok(v);
   const p=buildPaperReconciliation(v,reconciliationDraft(min,patch));assert.ok(p);
   r=ok(appendPositionalPaperBatch(db,principal,id,p,now));
  };
  record(11,{netLongQuantity:'65'});
  assert.equal(r.report.status,'WAITING_FOR_RECONCILIATION');
  assert.ok(r.report.reasons.includes('MOCK_BROKER_POSITION_QUANTITY_MISMATCH'));
  record(12,{protectionStatus:'ABSENT',protectedQuantity:'0',protectionOrderId:'',stopTrigger:''});
  assert.equal(r.report.status,'BLOCKED_PROTECTION');
  record(13,{unresolvedOtherSellOrders:'1'});assert.equal(r.report.status,'BLOCKED_PROTECTION');
  record(14);assert.equal(r.report.status,'RECONCILED_PAPER_HOLD');
  const v=parsePositionalPaperReport(r,id);assert.ok(v);assert.equal(v.latestSnapshotAt,at(14));
  assert.equal(r.report.paperRemainingQuantity,130);assert.equal(r.simulatedCashFlow.simulatedExitedQuantity,0);
 }finally{db.close();}
});
test('structured reconciliation rejects repeat or future capture clocks and invalid counts without changing journal',async()=>{
 const {parsePositionalPaperReport,buildPaperReconciliation,buildPaperRecovery}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'initial-snapshot',snapshot(r.simulatedScope,10)));
  let v=parsePositionalPaperReport(r,id);assert.ok(v);
  for(const patch of [{checkedAt:at(10)},{checkedAt:at(12)},{at:at(9)},{netLongQuantity:''},{netShortQuantity:'-1'},{protectedQuantity:'1.5'},{unresolvedOtherSellOrders:'1000001'},{protectionStatus:'BROKER_AUTHENTICATED'},{protectionOrderId:'bad id'},{stopTrigger:'0'}])assert.equal(buildPaperReconciliation(v,reconciliationDraft(11,patch)),null);
  const recovery=buildPaperRecovery(v,'restart',at(12));assert.ok(recovery);
  r=ok(appendPositionalPaperBatch(db,principal,id,recovery,now));
  v=parsePositionalPaperReport(r,id);assert.ok(v);assert.equal(v.latestSnapshotAt,null);
  assert.equal(buildPaperReconciliation(v,reconciliationDraft(13,{checkedAt:at(12)})),null);
  const valid=buildPaperReconciliation(v,reconciliationDraft(13));assert.ok(valid);
  assert.equal(appendPositionalPaperBatch(db,other,id,valid,now).status,'DENIED');
  r=ok(appendPositionalPaperBatch(db,principal,id,valid,now));
  assert.equal(appendPositionalPaperBatch(db,principal,id,valid,now).status,'CONFLICT');
 }finally{db.close();}
});
test('structured reconciliation supports explicit post-fill zero position clearance with no capital authority',async()=>{
 const {parsePositionalPaperReport,buildPaperReconciliation}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'snap',snapshot(r.simulatedScope,10)));r=ok(append(db,r,'q',quote(11)));
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:130,reason:'MANUAL_REVIEW'}));
  r=ok(append(db,r,'post',quote(13)));
  r=ok(append(db,r,'fill',{kind:'SIMULATED_EXIT_FILL',at:at(13),requestId:'exit-a',quantity:130,quoteObservedAt:at(13),bid:105}));
  assert.equal(r.report.status,'PAPER_CLOSED_PENDING_RECONCILIATION');
  const v=parsePositionalPaperReport(r,id);assert.ok(v);
  const zero={netLongQuantity:'0',netShortQuantity:'0',protectedQuantity:'0',protectionStatus:'ABSENT',protectionOrderId:'',stopTrigger:''};
  assert.equal(buildPaperReconciliation(v,reconciliationDraft(14,{...zero,checkedAt:at(13)})),null);
  const p=buildPaperReconciliation(v,reconciliationDraft(14,zero));assert.ok(p);
  r=ok(appendPositionalPaperBatch(db,principal,id,p,now));
  assert.equal(r.report.status,'PAPER_CLOSED_RECONCILED');assert.equal(r.simulatedCashFlow.actualRealizedPnlPaise,null);
 }finally{db.close();}
});


test('stored premium review handles co-received quote observations and confirms the conservative intermediate bid',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'broker',snapshot(r.simulatedScope,10)));
  const first=quote(11,190);first.at=at(12);
  r=ok(append(db,r,'high-1',first));
  r=ok(append(db,r,'dip',quote(12,151)));
  const policy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,
   minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const evaluate=(t:number)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(t),policy},now);
  const before=evaluate(12);assert.equal(before.status,'OK');if(before.status!=='OK')throw Error('review unavailable');
  assert.equal(before.review.paperConfirmationCount,0);
  r=ok(append(db,r,'high-2',quote(13,210)));
  const after=evaluate(13);assert.equal(after.status,'OK');if(after.status!=='OK')throw Error('review unavailable');
  assert.equal(after.review.confirmedPeakPremiumGainPoints,51);
  assert.equal(after.review.hypotheticalTrailAlertPremiumPoints,131);
  assert.equal(after.review.realizedPnLINR,null);assert.equal(after.orderAuthorized,false);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(13),now)).report.paperRemainingQuantity,130);
 }finally{db.close();}
});


test('stored premium review retains historical trail breach outside declared session and resets after explicit recovery',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const lateNow=Date.parse(at(362));
  const add=(eventId:string,event:unknown)=>{r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId,event},lateNow));};
  add('h1',quote(355,170));add('h2',quote(356,170));add('breach',quote(357,140));add('rebound',quote(359,165));
  const policy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:50,givebackAlertPremiumPoints:20,targetAlertPremiumPoints:100,
   minimumConfirmGapSeconds:60,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:300,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
  const evaluate=(t:number)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(t),policy},lateNow);
  const during=evaluate(359);assert.equal(during.status,'OK');if(during.status!=='OK')throw Error('review unavailable');
  assert.ok(during.review.alerts.includes('OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW'));
  assert.ok(!during.review.alerts.includes('TRAIL_BREACH_REVIEW'));
  assert.ok(parseStoredPremiumReview(during,id,r.revision,r.tailHash,at(359),policy));
  const closed=evaluate(361);assert.equal(closed.status,'OK');if(closed.status!=='OK')throw Error('review unavailable');
  assert.equal(closed.markInDeclaredSession,false);assert.equal(closed.review.latestIndicativePnLAfterFeesINR,null);
  assert.ok(closed.review.alerts.includes('OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW'));
  assert.ok(!closed.review.alerts.includes('TRAIL_BREACH_REVIEW'));
  assert.ok(parseStoredPremiumReview(closed,id,r.revision,r.tailHash,at(361),policy));
  add('recovery',{kind:'RECOVERY_STARTED',at:at(362)});
  const reset=evaluate(362);assert.equal(reset.status,'OK');if(reset.status!=='OK')throw Error('review unavailable');
  assert.ok(!reset.review.alerts.includes('OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW'));
  assert.equal(reset.review.hypotheticalTrailAlertPremiumPoints,null);
  assert.equal(reset.review.realizedPnLINR,null);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(362),lateNow)).report.paperRemainingQuantity,130);
 }finally{db.close();}
});


test('stored volatility-aware review binds explicit policy and clears current sample outside session',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const lateNow=Date.parse(at(361));
  for(const [name,event] of [['v1',quote(355,160)],['v2',quote(356,170)],['v3',quote(357,180)],['v4',quote(358,190)]] as const)
   r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:name,event},lateNow));
  const policy={...explicitPremiumPolicy,volatility:{sampleChanges:2,multiplier:3,maximumGivebackPoints:40}};
  const evaluate=(t:number)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(t),policy},lateNow);
  const raw=evaluate(358);assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('review unavailable');
  assert.equal(raw.review.hypotheticalTrailAlertPremiumPoints,150);
  assert.equal(raw.review.lastConfirmedGivebackPoints,30);
  const v=parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(358),policy);assert.ok(v);assert.equal(v.meanChange,10);
  assert.equal(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(358),{...policy,volatility:{...policy.volatility,multiplier:2}}),null);
  const closed=evaluate(361);assert.equal(closed.status,'OK');if(closed.status!=='OK')throw Error('review unavailable');
  assert.equal(closed.review.meanAbsoluteBidChangePoints,null);assert.equal(closed.review.volatilitySampleCount,0);
  assert.equal(closed.review.hypotheticalTrailAlertPremiumPoints,150);
  assert.ok(parseStoredPremiumReview(closed,id,r.revision,r.tailHash,at(361),policy));
  assert.equal(closed.orderAuthorized,false);
 }finally{db.close();}
});


test('partial profit review uses original lots, counts earlier exits and never allocates last residual lot',async()=>{
 const {previewPartialProfit,validPartialProfitPolicy}=await import('../../lib/partialProfitPolicy.js');
 const policy={armCumulativePercent:25,targetCumulativePercent:75};
 assert.ok(validPartialProfitPolicy(policy));
 for(const p of [{armCumulativePercent:0,targetCumulativePercent:75},{armCumulativePercent:75,targetCumulativePercent:75},{armCumulativePercent:25,targetCumulativePercent:100},{...policy,extra:true}])assert.equal(validPartialProfitPolicy(p),false);
 const i={policy,lotSize:65,openingQuantity:260,remainingQuantity:260,lifecycleStatus:'RECONCILED_PAPER_HOLD',pendingQuantity:0,markInSession:true,currentBid:170,entryAsk:100,confirmedGain:70,trail:150,armGain:50,targetGain:100,alerts:[]};
 const a=previewPartialProfit(i);assert.equal(a.reviewUnits,65);assert.equal(a.residualLotsAfterReview,3);
 assert.equal(previewPartialProfit({...i,remainingQuantity:195}).reviewUnits,0);
 const b=previewPartialProfit({...i,remainingQuantity:195,currentBid:220,confirmedGain:110,alerts:['TARGET_MARK_REVIEW_NOT_EXIT']});assert.equal(b.reviewUnits,130);assert.equal(b.residualLotsAfterReview,1);
 assert.equal(previewPartialProfit({...i,remainingQuantity:65}).reviewUnits,0);
 for(const patch of [{pendingQuantity:65},{lifecycleStatus:'BLOCKED_PROTECTION'},{alerts:['OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW']},{markInSession:false},{currentBid:null},{confirmedGain:40},{currentBid:140}])assert.equal(previewPartialProfit({...i,...patch}).reviewUnits,0);
 assert.equal(a.orderAuthorized,false);assert.equal(a.fillAssumed,false);
});
test('stored partial profit preview is revision bound, read-only and blocked by pending exit',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));r=ok(append(db,r,'snap',snapshot(r.simulatedScope,10)));r=ok(append(db,r,'h1',quote(11,170)));r=ok(append(db,r,'h2',quote(12,170)));
  const partialProfit={armCumulativePercent:50,targetCumulativePercent:75};
  const evaluate=(t:number)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(t),policy:explicitPremiumPolicy,partialProfit},now);
  const raw=evaluate(12);assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('review unavailable');
  assert.equal(raw.partialProfit?.reviewUnits,65);assert.equal(raw.partialProfit?.indicativeGrossProfitINR,4550);
  assert.ok(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(12),explicitPremiumPolicy,partialProfit));
  assert.equal(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(12),explicitPremiumPolicy,{...partialProfit,armCumulativePercent:40}),null);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(12),now)).revision,r.revision);
  r=ok(append(db,r,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(13),requestId:'partial-review',quantity:65,reason:'TARGET_REVIEW'}));
  const blocked=evaluate(13);assert.equal(blocked.status,'OK');if(blocked.status!=='OK')throw Error('review unavailable');
  assert.equal(blocked.partialProfit?.reviewUnits,0);assert.equal(blocked.partialProfit?.status,'RECONCILIATION_OR_PENDING_REVIEW');
 }finally{db.close();}
});


test('underlying regime context recomputes directional review and refuses future, incomplete or stale candle evidence',async()=>{
 const {reviewPositionRegime,validRegimeContext}=await import('../engine/ema15m/positionalRegimeReview.js');
 const i=input();const days=['2026-11-20','2026-11-21','2026-11-22','2026-11-23','2026-11-24','2026-11-25'];
 const candles=days.flatMap((d,j)=>Array.from({length:j===5?3:25},(_,k)=>{
  const t=Date.parse(d+'T09:15:00+05:30')+k*900000,p=20000+(j*25+k)*5;
  return {timestamp:new Date(t).toISOString(),availableAt:new Date(t+900000).toISOString(),open:p,high:p+6,low:p-1,close:p+5,isClosed:true as const};
 }));
 const x={source:'HYPOTHETICAL_UNDERLYING_CANDLES' as const,indexKey:'NSE_INDEX|Nifty 50',maximumAgeMinutes:15,candles};
 assert.ok(validRegimeContext(x));
 const asOf='2026-11-25T10:01:00+05:30';
 const a=reviewPositionRegime(x,asOf,i.sessions,'CE');assert.equal(a.status,'ALIGNED_TREND_REVIEW');assert.equal(a.orderAuthorized,false);assert.equal(a.contractMappingVerified,false);
 assert.equal(reviewPositionRegime(x,asOf,i.sessions,'PE').status,'OPPOSITE_TREND_REVIEW');
 assert.equal(reviewPositionRegime({...x,candles:candles.filter((_,j)=>j!==5)},asOf,i.sessions,'CE').reason,'INCOMPLETE_CANDLE_SESSION');
 assert.equal(reviewPositionRegime({...x,candles:[...candles.slice(0,-1),{...candles.at(-1)!,availableAt:'2026-11-25T10:02:00+05:30'}]},asOf,i.sessions,'CE').reason,'NONCAUSAL_CANDLE');
 assert.equal(reviewPositionRegime(x,'2026-11-25T11:00:00+05:30',i.sessions,'CE').status,'EVIDENCE_UNAVAILABLE');
});
test('stored regime context is read-only and response rejects invented authority',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));
  const regimeContext={source:'HYPOTHETICAL_UNDERLYING_CANDLES',indexKey:'NSE_INDEX|Nifty 50',maximumAgeMinutes:15,candles:[]};
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(12),policy:explicitPremiumPolicy,regimeContext},now);
  assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('unavailable');
  assert.equal(raw.regimeContext?.status,'EVIDENCE_UNAVAILABLE');
  assert.ok(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(12),explicitPremiumPolicy,null,regimeContext));
  assert.equal(parseStoredPremiumReview({...raw,regimeContext:{...raw.regimeContext,automaticExit:true}},id,r.revision,r.tailHash,at(12),explicitPremiumPolicy,null,regimeContext),null);
  assert.equal(reviewStoredPositionalPremiumRisk(db,other,id,{asOf:at(12),policy:explicitPremiumPolicy,regimeContext},now).status,'DENIED');
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,at(12),now)).revision,r.revision);
 }finally{db.close();}
});


test('overnight stress compounds explicit gap across declared calendar break and retains historical reference after close',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const lateNow=Date.parse(at(361));
  const add=(eventId:string,event:unknown)=>{r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId,event},lateNow));};
  add('snap',snapshot(r.simulatedScope,358));add('mark',quote(359,120));
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf:at(361),policy:explicitPremiumPolicy},lateNow);
  assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('review unavailable');
  assert.equal(raw.review.latestIndicativeBidMarkINR,null);
  assert.equal(raw.overnightStress.referenceBid,120);assert.equal(raw.overnightStress.calendarGapDays,1);
  assert.equal(raw.overnightStress.compoundedGapPercent,25);assert.equal(raw.overnightStress.stressedBid,90);
  assert.equal(raw.overnightStress.stressedLossINR,1300);assert.equal(raw.overnightStress.fullResidualDebitINR,13000);
  assert.equal(raw.overnightStress.referenceIsExecutable,false);
  assert.ok(parseStoredPremiumReview(raw,id,r.revision,r.tailHash,at(361),explicitPremiumPolicy));
  assert.equal(parseStoredPremiumReview({...raw,overnightStress:{...raw.overnightStress,automaticExit:true}},id,r.revision,r.tailHash,at(361),explicitPremiumPolicy),null);
 }finally{db.close();}
});
test('overnight stress refuses prior-session quote after next session opens, and thin or pre-recovery reference',()=>{
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));const next='2026-11-26T09:16:00+05:30',later=Date.parse(next);
  const add=(eventId:string,event:unknown)=>{r=ok(appendPositionalPaperScenario(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId,event},later));};
  add('mark',quote(359,120));
  const evaluate=(asOf:string)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf,policy:explicitPremiumPolicy},later);
  let v=evaluate(next);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('unavailable');
  assert.equal(v.overnightStress.referenceBid,null);
  assert.equal(v.overnightStress.status,'REFERENCE_UNAVAILABLE');
  add('thin',{...quote(0,120,65),at:next,quote:{...quote(0,120,65).quote,observedAt:next}});
  v=evaluate(next);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('unavailable');
  assert.equal(v.overnightStress.referenceBid,null);
 }finally{db.close();}
});


test('expiry review counts declared trading minutes and keeps residual after exact expiry cutoff',async()=>{
 const {parseStoredPremiumReview}=await import('../../components/StoredPremiumReviewPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  const r=ok(create(db));const final='2026-12-02T15:30:00+05:30',later=Date.parse(final);
  const evaluate=(asOf:string)=>reviewStoredPositionalPremiumRisk(db,principal,id,{asOf,policy:explicitPremiumPolicy},later);
  const before=evaluate('2026-12-02T15:20:00+05:30');assert.equal(before.status,'OK');if(before.status!=='OK')throw Error('review unavailable');
  assert.equal(before.expiryReview.status,'EXPIRY_SESSION_REVIEW');assert.equal(before.expiryReview.remainingDeclaredMinutes,10);assert.equal(before.expiryReview.remainingDeclaredSessions,1);
  assert.equal(before.expiryReview.activeSession,true);
  const atClose=evaluate(final);assert.equal(atClose.status,'OK');if(atClose.status!=='OK')throw Error('review unavailable');
  assert.equal(atClose.expiryReview.status,'RESIDUAL_SETTLEMENT_REVIEW');assert.equal(atClose.expiryReview.remainingDeclaredMinutes,0);
  assert.equal(atClose.expiryReview.remainingUnits,130);assert.equal(atClose.expiryReview.residualDebitINR,13000);
  assert.equal(atClose.expiryReview.requiresSettlementEvidence,true);assert.equal(atClose.expiryReview.realizedPnLINR,null);
  assert.equal(atClose.expiryReview.automaticExit,false);assert.equal(atClose.expiryReview.automaticRoll,false);
  assert.ok(parseStoredPremiumReview(atClose,id,r.revision,r.tailHash,final,explicitPremiumPolicy));
  assert.equal(parseStoredPremiumReview({...atClose,expiryReview:{...atClose.expiryReview,settlementVerified:true}},id,r.revision,r.tailHash,final,explicitPremiumPolicy),null);
  assert.equal(ok(readPositionalPaperScenario(db,principal,id,final,later)).revision,r.revision);
 }finally{db.close();}
});
test('expiry review excludes closed-session gaps from remaining trading time',async()=>{
 const db=new Database(':memory:');init(db);
 try{
  ok(create(db));const asOf='2026-11-27T15:30:00+05:30';
  const raw=reviewStoredPositionalPremiumRisk(db,principal,id,{asOf,policy:explicitPremiumPolicy},Date.parse(asOf));
  assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('review unavailable');
  assert.equal(raw.expiryReview.status,'EXPIRY_NEAR_REVIEW');
  assert.equal(raw.expiryReview.remainingDeclaredSessions,1);assert.equal(raw.expiryReview.remainingDeclaredMinutes,375);
  assert.equal(raw.expiryReview.nextAvailableSessionAt,'2026-12-02T09:15:00+05:30');assert.equal(raw.expiryReview.activeSession,false);
  assert.equal(raw.expiryReview.calendarAuthenticated,false);
 }finally{db.close();}
});


test('four-horizon risk comparison preserves unknown stress and owner isolation',async()=>{
 const {parsePositionalHorizonRisk}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  for(const [h,expiry] of [['1W','2026-12-02'],['2W','2026-12-09'],['4W','2026-12-23'],['8W','2027-01-20']]){
   ok(createPositionalPaperScenario(db,principal,'risk-'+h,input(expiry,h),now));
  }
  ok(createPositionalPaperScenario(db,other,'other-risk',input(),now));
  const raw=listPositionalPaperScenarios(db,principal,now);assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('list unavailable');
  const rows=parsePositionalHorizonRisk(raw);assert.ok(rows);assert.equal(rows.length,4);
  for(const r of rows){assert.equal(r.openScenarios,1);assert.equal(r.residualDebitShareBps,2500);assert.equal(r.unknownStressCount,1);assert.equal(r.completeStressedLossPaise,null);assert.equal(r.reviewRequiredCount,1);}
  assert.equal(parsePositionalHorizonRisk({...raw,horizonRisk:{...raw.horizonRisk,optimalHorizon:'1W'}}),null);
  const changed=rows.map((r,i)=>i===0?{...r,unknownStressCount:0,completeStressedLossPaise:0}:r);
  assert.equal(parsePositionalHorizonRisk({...raw,horizonRisk:{...raw.horizonRisk,rows:changed}}),null);
  const empty=listPositionalPaperScenarios(db,{userId:'missing',sessionVersion:2},now);assert.equal(empty.status,'DENIED');
 }finally{db.close();}
});
test('horizon risk aggregates only known stress, withholds complete totals and counts expired residuals',async()=>{
 const {summarizeHorizonRisk}=await import('../../lib/positionalHorizonRisk.js');
 const a={horizon:'1W',remainingQuantity:65,remainingPremiumCostPaise:650000,priority:'EXPIRED_RESIDUAL',declaredSessionsRemaining:0,remainingDeclaredMinutes:0,stressedLossPaise:null};
 const b={...a,priority:'HOLD',declaredSessionsRemaining:3,remainingDeclaredMinutes:750,stressedLossPaise:130000};
 const r=summarizeHorizonRisk([a,b]);assert.ok(r);
 assert.equal(r[0].remainingPremiumCostPaise,1300000);assert.equal(r[0].residualDebitShareBps,10000);
 assert.equal(r[0].expiredResidualCount,1);assert.equal(r[0].knownStressedLossPaise,130000);assert.equal(r[0].completeStressedLossPaise,null);
 assert.equal(r[0].minimumDeclaredMinutes,0);assert.equal(r[1].openScenarios,0);
 assert.equal(summarizeHorizonRisk([{...a,stressedLossPaise:650001}]),null);
 assert.equal(summarizeHorizonRisk([])?.[0].residualDebitShareBps,null);
});


test('owner reservation snapshot excludes other owners and blocks unknown stress',async()=>{
 const {parsePositionalReservationSnapshot}=await import('../../components/PositionalPaperScenarioPanel.js');
 const {reservationSizingInputs}=await import('../../lib/paperPortfolioReservations.js');
 const db=new Database(':memory:');init(db);
 try{
  ok(create(db));ok(createPositionalPaperScenario(db,principal,'second',input('2026-12-09','2W'),now));
  ok(createPositionalPaperScenario(db,other,'other-scenario',input(),now));
  const raw=listPositionalPaperScenarios(db,principal,now),r=parsePositionalReservationSnapshot(raw);
  assert.ok(r);assert.equal(r.scenarioCount,2);assert.equal(r.reservedDebitPaise,2600000);
  assert.equal(r.unknownStressCount,2);assert.equal(r.reservedStressLossPaise,null);
  assert.deepEqual(reservationSizingInputs(r,'1W'),{reservedDebitPaise:2600000,horizonReservedDebitPaise:1300000,reservedStressLossPaise:null});
  assert.equal(r.actualCapitalReserved,false);assert.equal(r.capitalReleaseAuthorized,false);
  assert.equal(parsePositionalReservationSnapshot(listPositionalPaperScenarios(db,other,now))?.reservedDebitPaise,1300000);
  db.prepare("UPDATE users SET session_version=3 WHERE id='owner-a'").run();
  assert.equal(parsePositionalReservationSnapshot(listPositionalPaperScenarios(db,principal,now)),null);
 }finally{db.close();}
});
test('unreconciled partial fill retains original debit without crediting simulated proceeds',async()=>{
 const {parsePositionalReservationSnapshot}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  let r=ok(create(db));
  r=ok(appendPositionalPaperBatch(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,events:[
   {eventId:'broker',event:snapshot(r.simulatedScope,10)},
   {eventId:'quote',event:quote(11)},
   {eventId:'request',event:{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:at(12),requestId:'exit-a',quantity:65,reason:'MANUAL_REVIEW'}}]},now));
  r=ok(append(db,r,'post',quote(13,105)));
  r=ok(simulatePendingPositionalExit(db,principal,id,{expectedRevision:r.revision,expectedTailHash:r.tailHash,eventId:'fill',at:at(13)},now));
  const p=parsePositionalReservationSnapshot(listPositionalPaperScenarios(db,principal,now));
  assert.ok(p);assert.equal(r.simulatedCashFlow.remainingPremiumCostPaise,650000);
  assert.equal(p.reservedDebitPaise,1300000);assert.equal(p.unreconciledDebitPaise,650000);assert.equal(p.reservedStressLossPaise,null);
 }finally{db.close();}
});
test('reservation browser parser rejects changed totals, authority flags and corrupt journals',async()=>{
 const {parsePositionalReservationSnapshot}=await import('../../components/PositionalPaperScenarioPanel.js');
 const db=new Database(':memory:');init(db);
 try{
  ok(create(db));const raw=listPositionalPaperScenarios(db,principal,now);assert.equal(raw.status,'OK');if(raw.status!=='OK')throw Error('list unavailable');
  assert.ok(raw.reservationSnapshot);
  assert.equal(parsePositionalReservationSnapshot({...raw,reservationSnapshot:{...raw.reservationSnapshot,reservedDebitPaise:0}}),null);
  assert.equal(parsePositionalReservationSnapshot({...raw,reservationSnapshot:{...raw.reservationSnapshot,actualCapitalReserved:true}}),null);
  db.prepare("UPDATE positional_paper_scenario_v1 SET tail_hash='bad' WHERE owner_id=? AND scenario_id=?").run(principal.userId,id);
  assert.equal(parsePositionalReservationSnapshot(listPositionalPaperScenarios(db,principal,now)),null);
 }finally{db.close();}
});
test('pure reservation review retains closed pending debit, recognizes clean simulated clearance and blocks duplicate rows',async()=>{
 const {summarizePaperReservations,reservationSizingInputs}=await import('../../lib/paperPortfolioReservations.js');
 const asOf=new Date(now).toISOString(),a={scenarioId:'a',horizon:'1W',revision:1,tailHash:'a'.repeat(64),lifecycleStatus:'PAPER_CLOSED_PENDING_RECONCILIATION',remainingQuantity:0,simulatedCashFlow:{assumedOpeningDebitPaise:1300000,remainingPremiumCostPaise:0},horizonRiskInput:{stressedLossPaise:null,priority:'CLOSED_REVIEW'}};
 const b={...a,scenarioId:'b',lifecycleStatus:'PAPER_CLOSED_RECONCILED',horizonRiskInput:{stressedLossPaise:null,priority:'CLOSED'}};
 const r=summarizePaperReservations([a,b],asOf);assert.ok(r);assert.equal(r.reservedDebitPaise,1300000);assert.equal(r.unreconciledDebitPaise,1300000);assert.equal(r.reservedStressLossPaise,null);
 const cleared=summarizePaperReservations([b],asOf);assert.ok(cleared);assert.equal(cleared.reservedDebitPaise,0);assert.equal(cleared.reservedStressLossPaise,0);assert.equal(cleared.capitalReleaseAuthorized,false);
 assert.equal(summarizePaperReservations([a,a],asOf),null);assert.equal(reservationSizingInputs(null,'1W'),null);
});


const admissionPolicyFixture={capitalPaise:3000000,maximumTotalDebitPaise:2600000,maximumHorizonDebitPaise:2600000,maximumPositionDebitPaise:1400000,maximumFullPremiumLossPaise:2600000};
test('opt-in admission uses latest owner reservation under independent database connections and survives restart',async()=>{
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const dir=mkdtempSync(join(tmpdir(),'paper-admission-')),path=join(dir,'db.sqlite');
 const db=new Database(path),second=new Database(path);
 try{
  init(db);
  ok(configurePositionalPaperAdmission(db,principal,admissionPolicyFixture,now));
  const before=listPositionalPaperScenarios(second,principal,now);assert.equal(before.status,'OK');
  if(before.status!=='OK')throw Error('snapshot missing');assert.equal(before.reservationSnapshot?.reservedDebitPaise,0);
  ok(createPositionalPaperScenario(db,principal,'first',input(),now));
  ok(createPositionalPaperScenario(second,principal,'second',input(),now));
  assert.equal(createPositionalPaperScenario(db,principal,'third',input(),now).status,'CONFLICT');
  assert.equal(createPositionalPaperScenario(second,principal,'third',input(),now).status,'CONFLICT');
  const after=listPositionalPaperScenarios(second,principal,now);assert.equal(after.status,'OK');
  if(after.status!=='OK')throw Error('snapshot missing');
  assert.equal(after.items.length,2);assert.equal(after.reservationSnapshot?.reservedDebitPaise,2600000);
  assert.equal(after.reservationSnapshot?.reservedStressLossPaise,null);
  assert.deepEqual(after.admissionPolicy?.policy,admissionPolicyFixture);
  ok(createPositionalPaperScenario(second,other,'independent',input(),now));
 }finally{second.close();db.close();rmSync(dir,{recursive:true,force:true});}
});
test('admission policy cannot be replaced, and rejects invalid ceilings or existing overexposure',async()=>{
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const db=new Database(':memory:');init(db);
 try{
  ok(create(db));
  assert.equal(configurePositionalPaperAdmission(db,principal,{...admissionPolicyFixture,maximumTotalDebitPaise:4000000},now).status,'INVALID');
  assert.equal(configurePositionalPaperAdmission(db,principal,{...admissionPolicyFixture,maximumFullPremiumLossPaise:1200000},now).status,'CONFLICT');
  ok(configurePositionalPaperAdmission(db,principal,admissionPolicyFixture,now));
  assert.equal(configurePositionalPaperAdmission(db,principal,{...admissionPolicyFixture,capitalPaise:9000000},now).status,'CONFLICT');
  db.prepare("UPDATE users SET session_version=3 WHERE id='owner-b'").run();
  assert.equal(configurePositionalPaperAdmission(db,other,admissionPolicyFixture,now).status,'DENIED');
 }finally{db.close();}
});
test('admission checks horizon, position and full loss caps independently of modeled stress',async()=>{
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const db=new Database(':memory:');init(db);
 try{
  const p={...admissionPolicyFixture,maximumHorizonDebitPaise:1500000,maximumFullPremiumLossPaise:2000000};
  ok(configurePositionalPaperAdmission(db,principal,p,now));
  const larger=input();larger.opening.quantity=195;larger.maxPaidDebitPaise=2000000;
  assert.equal(createPositionalPaperScenario(db,principal,'oversized',larger,now).status,'CONFLICT');
  ok(create(db));
  assert.equal(createPositionalPaperScenario(db,principal,'same-horizon',input(),now).status,'CONFLICT');
  assert.equal(createPositionalPaperScenario(db,principal,'other-horizon',input('2026-12-09','2W'),now).status,'CONFLICT');
  const raw=listPositionalPaperScenarios(db,principal,now);assert.equal(raw.status,'OK');
  if(raw.status!=='OK')throw Error('snapshot missing');assert.equal(raw.items.length,1);
 }finally{db.close();}
});
test('admission transaction rolls back policy tampering on insert and fails closed on corrupt stored policy',async()=>{
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const db=new Database(':memory:');init(db);
 try{
  ok(configurePositionalPaperAdmission(db,principal,admissionPolicyFixture,now));
  db.exec("CREATE TRIGGER damage_admission AFTER INSERT ON positional_paper_scenario_v1 BEGIN DELETE FROM positional_paper_admission_v1 WHERE owner_id=NEW.owner_id; END");
  assert.equal(create(db).status,'UNAVAILABLE');
  assert.equal(db.prepare('SELECT COUNT(*) FROM positional_paper_scenario_v1').pluck().get(),0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM positional_paper_admission_v1').pluck().get(),1);
  db.exec("DROP TRIGGER damage_admission; UPDATE positional_paper_admission_v1 SET policy_hash='bad'");
  assert.equal(create(db).status,'UNAVAILABLE');
 }finally{db.close();}
});

test('competing writer cannot reserve while an immediate admission transaction holds the lock',async()=>{
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const dir=mkdtempSync(join(tmpdir(),'paper-admission-lock-')),path=join(dir,'db.sqlite');
 const db=new Database(path),second=new Database(path,{timeout:0});
 try{
  init(db);ok(configurePositionalPaperAdmission(db,principal,{...admissionPolicyFixture,maximumTotalDebitPaise:1300000,maximumHorizonDebitPaise:1300000,maximumPositionDebitPaise:1300000},now));
  db.transaction(()=>{
   ok(createPositionalPaperScenario(db,principal,'first',input(),now));
   assert.equal(createPositionalPaperScenario(second,principal,'competing',input(),now).status,'UNAVAILABLE');
  }).immediate();
  assert.equal(createPositionalPaperScenario(second,principal,'competing',input(),now).status,'CONFLICT');
  assert.equal(db.prepare('SELECT COUNT(*) FROM positional_paper_scenario_v1').pluck().get(),1);
 }finally{second.close();db.close();rmSync(dir,{recursive:true,force:true});}
});

test('portfolio breach report distinguishes unavailable and unconfigured evidence and rejects tampering',async()=>{
 const {parsePortfolioBreach}=await import('../../components/PaperPortfolioBreachPanel.js');
 const {parsePositionalReservationSnapshot}=await import('../../components/PositionalPaperScenarioPanel.js');
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const db=new Database(':memory:');init(db);
 try{
  const raw=listPositionalPaperScenarios(db,principal,now);
  assert.equal(parsePortfolioBreach(raw,parsePositionalReservationSnapshot(raw))?.status,'POLICY_NOT_CONFIGURED');
  ok(configurePositionalPaperAdmission(db,principal,admissionPolicyFixture,now));ok(create(db));
  const r=listPositionalPaperScenarios(db,principal,now);if(r.status!=='OK')throw Error('list unavailable');
  const snapshot=parsePositionalReservationSnapshot(r),report=parsePortfolioBreach(r,snapshot);
  assert.equal(report?.status,'WITHIN_HARD_LIMITS');
  assert.equal(parsePortfolioBreach({...r,portfolioBreach:{...r.portfolioBreach,orderAuthorized:true}},snapshot),null);
  assert.equal(parsePortfolioBreach(r,null),null);
  assert.equal(report?.automaticExitAuthorized,false);
 }finally{db.close();}
});
test('breach diagnostics identify exact excess and revision-bound recovery without authorizing exits',async()=>{
 const {describePaperPortfolioBreach}=await import('../../lib/paperPortfolioBreach.js');
 const {summarizePaperReservations}=await import('../../lib/paperPortfolioReservations.js');
 const row={scenarioId:'a',horizon:'1W',revision:2,tailHash:'a'.repeat(64),lifecycleStatus:'PAPER_CLOSED_PENDING_RECONCILIATION',remainingQuantity:0,simulatedCashFlow:{assumedOpeningDebitPaise:1300000,remainingPremiumCostPaise:0},horizonRiskInput:{stressedLossPaise:null,priority:'CLOSED_REVIEW'}};
 const snapshot=summarizePaperReservations([row],new Date(now).toISOString());
 const stored={policy:{capitalPaise:1200000,maximumTotalDebitPaise:1200000,maximumHorizonDebitPaise:1100000,maximumPositionDebitPaise:1000000,maximumFullPremiumLossPaise:900000},policyHash:'b'.repeat(64)};
 const r=describePaperPortfolioBreach(snapshot,stored);
 assert.equal(r.status,'BUDGET_BREACHED');if(!('breaches' in r))throw Error('missing breach');
 assert.equal(r.breaches.length,5);assert.equal(r.breaches.find(x=>x.kind==='FULL_PREMIUM_LOSS')?.excessPaise,400000);
 assert.equal(r.recovery[0].revision,2);assert.equal(r.recovery[0].tailHash,row.tailHash);assert.equal(r.unknownStressCount,1);
 assert.equal(r.newOpeningBlockedByCurrentLimits,true);assert.equal(r.capitalReleaseAuthorized,false);
 const cleared=summarizePaperReservations([{...row,lifecycleStatus:'PAPER_CLOSED_RECONCILED',horizonRiskInput:{stressedLossPaise:null,priority:'CLOSED'}}],new Date(now).toISOString());
 assert.equal(describePaperPortfolioBreach(cleared,stored).status,'WITHIN_HARD_LIMITS');
});

test('background incident observation deduplicates and never clears on unavailable evidence',async()=>{
 const {initPaperBreachIncidents,observePaperBreach}=await import('../engine/ema15m/paperBreachIncidentWorker.js');
 const {configurePositionalPaperAdmission}=await import('../engine/ema15m/durablePositionalPaperScenario.js');
 const {createHash}=await import('node:crypto');
 const db=new Database(':memory:');init(db);initPaperBreachIncidents(db);
 try{
  ok(configurePositionalPaperAdmission(db,principal,admissionPolicyFixture,now));ok(create(db));
  assert.equal(observePaperBreach(db,principal.userId,now),'CLEAR');
  // Inject a lower integrity-consistent policy solely to exercise post-admission breach observation.
  const json=JSON.stringify({...admissionPolicyFixture,maximumFullPremiumLossPaise:1000000});
  db.prepare('UPDATE positional_paper_admission_v1 SET policy_json=?,policy_hash=? WHERE owner_id=?').run(json,createHash('sha256').update(json).digest('hex'),principal.userId);
  assert.equal(observePaperBreach(db,principal.userId,now),'OPENED');
  assert.equal(observePaperBreach(db,principal.userId,now+1),'ONGOING');
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_breach_outbox_v1').pluck().get(),1);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_breach_incident_v1').pluck().get(),1);
  assert.equal(observePaperBreach(db,other.userId,now+1),'UNAVAILABLE');
  db.prepare('UPDATE positional_paper_admission_v1 SET policy_hash=?').run('bad');
  assert.equal(observePaperBreach(db,principal.userId,now+2),'UNAVAILABLE');
  assert.equal(db.prepare('SELECT resolved_at FROM paper_breach_incident_v1').pluck().get(),null);
  const restored=JSON.stringify(admissionPolicyFixture);
  db.prepare('UPDATE positional_paper_admission_v1 SET policy_json=?,policy_hash=?').run(restored,createHash('sha256').update(restored).digest('hex'));
  assert.equal(observePaperBreach(db,principal.userId,now+3),'RESOLVED');
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_breach_outbox_v1').pluck().get(),2);
  assert.equal(observePaperBreach(db,principal.userId,now+4),'CLEAR');
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_breach_outbox_v1').pluck().get(),2);
 }finally{db.close();}
});

test('incident history is owner scoped and acknowledgment is stale-safe, idempotent and non-resolving',async()=>{
 const {initPaperBreachIncidents,readPaperIncidents,acknowledgePaperIncident}=await import('../engine/ema15m/paperBreachIncidentWorker.js');
 const {parseIncidentHistory}=await import('../../components/PaperIncidentHistoryPanel.js');
 const db=new Database(':memory:');init(db);initPaperBreachIncidents(db);
 try{
  db.prepare('INSERT INTO paper_breach_incident_v1(owner_id,opened_at,last_seen_at,reason_json) VALUES(?,?,?,?)').run(principal.userId,now,now,'[]');
  assert.equal(parseIncidentHistory(readPaperIncidents(db,other))?.items.length,0);
  assert.equal(acknowledgePaperIncident(db,other,1,now,now+1).status,'CONFLICT');
  assert.equal(acknowledgePaperIncident(db,principal,1,now-1,now+1).status,'CONFLICT');
  assert.equal(acknowledgePaperIncident(db,principal,1,now,now+1).status,'OK');
  assert.equal(acknowledgePaperIncident(db,principal,1,now,now+2).status,'OK');
  const r=parseIncidentHistory(readPaperIncidents(db,principal));
  assert.equal(r?.items[0].acknowledged_at,now+1);
  assert.equal(r?.items[0].resolved_at,null);
  assert.equal(parseIncidentHistory({...readPaperIncidents(db,principal),orderAuthorized:true}),null);
  db.prepare('UPDATE paper_breach_incident_v1 SET resolved_at=?,last_seen_at=?').run(now+3,now+3);
  assert.equal(acknowledgePaperIncident(db,principal,1,now+3,now+4).status,'CONFLICT');
 }finally{db.close();}
});

test('local inbox delivery retries rolled back writes and deduplicates successful events',async()=>{
 const {initPaperBreachIncidents,deliverPaperInboxBatch,readPaperIncidents}=await import('../engine/ema15m/paperBreachIncidentWorker.js');
 const {parseIncidentHistory}=await import('../../components/PaperIncidentHistoryPanel.js');
 const db=new Database(':memory:');init(db);initPaperBreachIncidents(db);
 try{
  db.prepare("INSERT INTO paper_breach_outbox_v1 VALUES(?,?,'OPENED',?)").run(1,principal.userId,now);
  db.exec("CREATE TRIGGER fail_inbox BEFORE INSERT ON paper_breach_inbox_v1 BEGIN SELECT RAISE(ABORT,'fixture'); END");
  assert.equal(deliverPaperInboxBatch(db,now),0);
  assert.equal(db.prepare('SELECT attempts FROM paper_breach_delivery_v1').pluck().get(),1);
  db.exec('DROP TRIGGER fail_inbox');
  assert.equal(deliverPaperInboxBatch(db,now+29999),0);
  assert.equal(deliverPaperInboxBatch(db,now+30000),1);
  assert.equal(deliverPaperInboxBatch(db,now+60000),0);
  assert.equal(parseIncidentHistory(readPaperIncidents(db,principal))?.inbox.length,1);
  assert.equal(parseIncidentHistory(readPaperIncidents(db,other))?.inbox.length,0);
 }finally{db.close();}
});

test('exhausted local delivery recovery is owner scoped, stale safe and limited to one cycle',async()=>{
 const {initPaperBreachIncidents,retryExhaustedPaperDelivery,deliverPaperInboxBatch,readPaperIncidents}=await import('../engine/ema15m/paperBreachIncidentWorker.js');
 const db=new Database(':memory:');init(db);initPaperBreachIncidents(db);
 try{
  db.prepare("INSERT INTO paper_breach_outbox_v1 VALUES(?,?,'OPENED',?)").run(1,principal.userId,now);
  db.prepare("INSERT INTO paper_breach_delivery_v1 VALUES(1,'OPENED',?,5,?,NULL)").run(principal.userId,now);
  assert.equal(deliverPaperInboxBatch(db,now),0);
  assert.equal(retryExhaustedPaperDelivery(db,other,1,'OPENED',now,now).status,'CONFLICT');
  assert.equal(retryExhaustedPaperDelivery(db,principal,1,'OPENED',now-1,now).status,'CONFLICT');
  assert.equal(retryExhaustedPaperDelivery(db,principal,1,'OPENED',now,now).status,'OK');
  assert.equal(retryExhaustedPaperDelivery(db,principal,1,'OPENED',now,now).status,'CONFLICT');
  db.prepare('UPDATE paper_breach_delivery_v1 SET attempts=5').run();
  assert.equal(retryExhaustedPaperDelivery(db,principal,1,'OPENED',now,now).status,'CONFLICT');
  const r=readPaperIncidents(db,principal);assert.equal(r.status,'OK');
  if(r.status==='OK')assert.equal(r.exhausted.length,1);
 }finally{db.close();}
});
