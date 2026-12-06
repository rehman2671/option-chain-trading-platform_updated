import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {createPositionalPaperScenario,initDurablePositionalPaperScenario,listPositionalPaperScenarios} from '../engine/ema15m/durablePositionalPaperScenario.js';
import {parsePositionalExposure,parsePositionalReviewQueue} from '../../components/PositionalPaperScenarioPanel.js';
const now=Date.parse('2026-11-02T10:00:00+05:30');
const principal={userId:'owner-a',sessionVersion:1};
const other={userId:'owner-b',sessionVersion:1};
function fixture(){
 const db=new Database(':memory:');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER); INSERT INTO users VALUES('owner-a',1,1),('owner-b',1,1)");
 initDurablePositionalPaperScenario(db);return db;
}
function create(db:Database.Database,p:typeof principal,id:string,horizon:string,expiry:string,quantity=50){
 const date='2026-11-02';
 const sessions=[date,expiry].map(sessionDate=>({sessionDate,openAt:sessionDate+'T09:15:00+05:30',closeAt:sessionDate+'T15:30:00+05:30',sourceRecordId:'declared-'+sessionDate}));
 const result=createPositionalPaperScenario(db,p,id,{horizon,optionType:'CE',maxPaidDebitPaise:10000000,
 policy:{maxSnapshotAgeMinutes:5,maxQuoteAgeMinutes:5,minDeclaredSessionsBeforeExpiry:1,maximumStressedLossINR:100000,overnightGapStressPercent:20,maxSimulatedFillDelaySeconds:30},
 sessions,opening:{at:date+'T09:30:00+05:30',instrumentKey:'NSE_FO|123',expiry,lotSize:50,quantity,entryAsk:100,initialStop:80}},now);
 assert.equal(result.status,'OK',JSON.stringify(result));
}
test('owner exposure totals are independent scenario costs with exact horizon counts and no authority',()=>{
 const db=fixture();
 try{
  create(db,principal,'week','1W','2026-11-06');
  create(db,principal,'two','2W','2026-11-13',100);
  create(db,principal,'four','4W','2026-11-27');
  create(db,principal,'eight','8W','2026-12-18');
  create(db,other,'other','1W','2026-11-06',200);
  const result=listPositionalPaperScenarios(db,principal,now);
  assert.equal(result.status,'OK');
  if(result.status!=='OK')throw Error('list rejected');
  assert.equal(result.items.length,4);
  assert.equal(result.exposure.status,'HYPOTHETICAL_COMPLETE');
  assert.equal(result.exposure.totals?.remainingPremiumCostPaise,2500000);
  assert.equal(result.exposure.totals?.simulatedGrossClosedPnlPaise,0);
  assert.equal(result.exposure.totals?.openScenarios,4);
  assert.deepEqual(result.exposure.byHorizon?.map(x=>[x.horizon,x.scenarioCount,x.remainingPremiumCostPaise]),[['1W',1,500000],['2W',1,1000000],['4W',1,500000],['8W',1,500000]]);
  assert.equal(result.exposure.sharedCapitalLedger,false);
  assert.equal(result.exposure.capitalReleaseAuthorized,false);
  assert.ok(parsePositionalExposure(result));
  assert.equal(listPositionalPaperScenarios(db,{...principal,sessionVersion:2},now).status,'DENIED');
 }finally{db.close();}
});
test('corrupt scenario suppresses aggregate rather than showing partial sums',()=>{
 const db=fixture();
 try{
  create(db,principal,'valid','1W','2026-11-06');
  create(db,principal,'invalid','2W','2026-11-13');
  db.prepare("UPDATE positional_paper_scenario_v1 SET payload_json='{' WHERE owner_id=? AND scenario_id=?").run(principal.userId,'invalid');
  const result=listPositionalPaperScenarios(db,principal,now);
  assert.equal(result.status,'OK');
  if(result.status!=='OK')throw Error('list rejected');
  assert.equal(result.items.length,2);
  assert.equal(result.items.find(x=>x.scenarioId==='invalid')?.status,'UNAVAILABLE');
  assert.equal(result.exposure.status,'UNAVAILABLE');
  assert.equal(result.exposure.totals,null);
  assert.equal(result.exposure.invalidCount,1);
  assert.equal(parsePositionalExposure(result),null);
 }finally{db.close();}
});
test('empty owner exposure is explicit zero and browser rejects inconsistent or authoritative totals',()=>{
 const db=fixture();
 try{
  const result=listPositionalPaperScenarios(db,principal,now);
  assert.equal(result.status,'OK');
  if(result.status!=='OK')throw Error('list rejected');
  assert.equal(result.exposure.totals?.scenarioCount,0);
  assert.ok(parsePositionalExposure(result));
  assert.equal(parsePositionalExposure({...result,exposure:{...result.exposure,capitalReleaseAuthorized:true}}),null);
  assert.equal(parsePositionalExposure({...result,exposure:{...result.exposure,totals:{...result.exposure.totals,remainingPremiumCostPaise:1}}}),null);
 }finally{db.close();}
});

test('positional review queue prioritizes expired residual and near expiry without simulated close or release',()=>{
 const db=fixture();
 try{
  create(db,principal,'week','1W','2026-11-06');
  create(db,principal,'two','2W','2026-11-13',100);
  create(db,principal,'four','4W','2026-11-27');
  create(db,principal,'eight','8W','2026-12-18');
  create(db,other,'other','1W','2026-11-06',200);
  const asOf=Date.parse('2026-11-06T15:30:00+05:30');
  const result=listPositionalPaperScenarios(db,principal,asOf);
  if(result.status!=='OK')throw Error('list rejected');
  const queue=parsePositionalReviewQueue(result);
  assert.ok(queue);assert.equal(queue.items.length,4);
  assert.equal(queue.items[0].scenarioId,'week');
  assert.equal(queue.items[0].priority,'EXPIRED_RESIDUAL');
  assert.equal(queue.items[0].remainingQuantity,50);
  assert.equal(queue.items[1].scenarioId,'two');
  assert.equal(queue.items[1].priority,'EXPIRY_NEAR');
  assert.equal(result.reviewQueue.automaticSquareOff,false);
  assert.equal(result.reviewQueue.capitalReleaseAuthorized,false);
  assert.equal(result.exposure.totals?.remainingPremiumCostPaise,2500000);
  assert.equal(db.prepare('SELECT SUM(revision) FROM positional_paper_scenario_v1 WHERE owner_id=?').pluck().get(principal.userId),4);
 }finally{db.close();}
});
test('review queue fails closed on corrupt journal and browser rejects misleading authority or incomplete identity',()=>{
 const db=fixture();
 try{
  create(db,principal,'week','1W','2026-11-06');
  const result=listPositionalPaperScenarios(db,principal,now);
  if(result.status!=='OK')throw Error('list rejected');
  assert.ok(parsePositionalReviewQueue(result));
  assert.equal(parsePositionalReviewQueue({...result,reviewQueue:{...result.reviewQueue,automaticSquareOff:true}}),null);
  assert.equal(parsePositionalReviewQueue({...result,reviewQueue:{...result.reviewQueue,items:[]}}),null);
  assert.equal(parsePositionalReviewQueue({...result,reviewQueue:{...result.reviewQueue,items:result.reviewQueue.items?.map(x=>({...x,priority:'CLOSED'}))}}),null);
  db.prepare("UPDATE positional_paper_scenario_v1 SET payload_json='{' WHERE owner_id=?").run(principal.userId);
  const corrupt=listPositionalPaperScenarios(db,principal,now);
  if(corrupt.status!=='OK')throw Error('list rejected');
  assert.equal(corrupt.reviewQueue.status,'UNAVAILABLE');assert.equal(corrupt.reviewQueue.items,null);
  assert.equal(parsePositionalReviewQueue(corrupt),null);
 }finally{db.close();}
});
