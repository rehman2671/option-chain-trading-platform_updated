import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initEntryPreparationJournal,prepareEntryJournal,recordPreparedEntryEvidence,inspectPreparedEntries,inspectAccountJournalIntegrity,type PreparationInput} from '../release/entryPreparationJournal.js';
import {observeDurableDrawdown} from '../release/durableDrawdownLedger.js';
import {claimDurableIntent} from '../release/durableOrderIntentLedger.js';
import {reserveCapitalReadOnlyAuthority} from '../release/capitalReservationLedger.js';
const now=Date.parse('2026-11-24T05:00:00Z');
const fixture:PreparationInput={accountScope:'a',ownerId:'owner-a',sessionEpoch:'epoch',amountPaise:6000,
 intent:{accountScope:'a',ownerId:'owner-a',intentId:'i-a',instrumentKey:'NSE_FO|1234',product:'I',side:'BUY',quantity:65,tag:'tag-a'},
 budget:{accountScope:'a',sessionEpoch:'epoch',availablePaise:10000,observedAt:now},
 portfolio:{accountScope:'a',sessionEpoch:'epoch',positionsObservedAt:now,completePositionSet:true,positions:[],marks:[]}};
const init=(db:Database.Database)=>{initEntryPreparationJournal(db);observeDurableDrawdown(db,{accountScope:'a',equityPaise:100000,observedAt:now},now);};
const other=(amountPaise:number):PreparationInput=>({...fixture,ownerId:'owner-b',amountPaise,intent:{...fixture.intent,ownerId:'owner-b',intentId:'i-b',tag:'tag-b'}});
const count=(db:Database.Database,table:'execution_intent_v1'|'capital_reservation_v1')=>(db.prepare('SELECT COUNT(*) n FROM '+table).get() as {n:number}).n;
test('one outer transaction rolls back intent if budget or evidence fails',()=>{
 const db=new Database(':memory:');
 try{init(db);
  for(const x of [{...fixture,amountPaise:10001},{...fixture,budget:{...fixture.budget,observedAt:now-15001}},
   {...fixture,portfolio:{...fixture.portfolio,completePositionSet:false}},{...fixture,budget:{...fixture.budget,sessionEpoch:'other'}},
   {...fixture,intent:{...fixture.intent,accountScope:'other'}},{...fixture,intent:{...fixture.intent,side:'SELL' as const}}]){
   assert.equal(prepareEntryJournal(db,x,now).status,'DENIED');
   assert.equal(count(db,'execution_intent_v1'),0);assert.equal(count(db,'capital_reservation_v1'),0);
  }
  db.exec("CREATE TRIGGER reject_reservation BEFORE INSERT ON capital_reservation_v1 BEGIN SELECT RAISE(ABORT,'fixture write failure'); END;");
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
  assert.equal(count(db,'execution_intent_v1'),0);assert.equal(count(db,'capital_reservation_v1'),0);
  db.exec('DROP TRIGGER reject_reservation');
  const result=prepareEntryJournal(db,fixture,now);
  assert.equal(result.status,'PREPARED');assert.equal(result.orderAuthorized,false);
  assert.equal(prepareEntryJournal(db,fixture,now).status,'REPLAY');
  assert.equal(prepareEntryJournal(db,{...fixture,amountPaise:6001},now).status,'DENIED');
  assert.equal(prepareEntryJournal(db,other(4001),now).status,'DENIED');
  assert.equal(count(db,'execution_intent_v1'),1);
  assert.equal(prepareEntryJournal(db,other(4000),now).status,'PREPARED');
  assert.equal(count(db,'capital_reservation_v1'),2);
 }finally{db.close();}
});
test('missing and halted drawdown evidence blocks new preparation without writes',()=>{
 const db=new Database(':memory:');
 try{initEntryPreparationJournal(db);
  assert.equal(prepareEntryJournal(db,fixture,now).reason,'DRAWDOWN_EVIDENCE_BLOCKED');
  observeDurableDrawdown(db,{accountScope:'a',equityPaise:100000,observedAt:now},now);
  observeDurableDrawdown(db,{accountScope:'a',equityPaise:85000,observedAt:now+1},now+1);
  assert.equal(prepareEntryJournal(db,fixture,now+1).status,'DENIED');
  assert.equal(count(db,'execution_intent_v1'),0);assert.equal(count(db,'capital_reservation_v1'),0);
 }finally{db.close();}
});
test('restart recovery and broker terminal evidence retain all capital and isolate owners',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gateway-fixture-'));const path=join(dir,'db.sqlite');let db=new Database(path);
 try{init(db);assert.equal(prepareEntryJournal(db,fixture,now).status,'PREPARED');
  db.close();db=new Database(path);
  assert.equal(inspectPreparedEntries(db,'a','owner-a').items[0]?.disposition,'RECONCILIATION_REQUIRED');
  assert.equal(inspectPreparedEntries(db,'a','owner-b').status,'EMPTY');
  assert.equal(inspectPreparedEntries(db,'b','owner-a').status,'EMPTY');
  const i=fixture.intent;
  assert.equal(recordPreparedEntryEvidence(db,{...i,quantity:1},'order-a',null,null,now+1).status,'DENIED');
  assert.equal(inspectPreparedEntries(db,'a','owner-a').items[0]?.reservationState,'HELD');
  assert.equal(recordPreparedEntryEvidence(db,i,'order-a',null,null,now+1).status,'DENIED');
  assert.equal(inspectPreparedEntries(db,'a','owner-a').items[0]?.reservationState,'UNKNOWN');
  const detail={order_id:'order-a',instrument_token:i.instrumentKey,product:i.product,transaction_type:i.side,tag:i.tag,quantity:i.quantity,filled_quantity:0,pending_quantity:0,status:'REJECTED',average_price:0};
  const terminal=recordPreparedEntryEvidence(db,i,'order-a',detail,[],now+2);
  assert.equal(terminal.status,'RECORDED');assert.equal(terminal.capitalReleaseAuthorized,false);
  const recovery=inspectPreparedEntries(db,'a','owner-a');
  assert.equal(recovery.items[0]?.disposition,'TERMINAL_REVIEW_REQUIRED');
  assert.equal(recovery.items[0]?.reservedPaise,6000);
  assert.equal(recovery.capitalReleaseAuthorized,false);
  assert.equal(prepareEntryJournal(db,other(4001),now+2).status,'DENIED');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('orphan intent or reservation is visible and never silently repaired',()=>{
 const db=new Database(':memory:');
 try{init(db);
  assert.equal(claimDurableIntent(db,fixture.intent,now).status,'CLAIMED');
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
  assert.equal(inspectPreparedEntries(db,'a','owner-a').items[0]?.disposition,'ORPHAN_REVIEW_REQUIRED');
  const b=other(4000);
  assert.equal(reserveCapitalReadOnlyAuthority(db,{accountScope:'a',ownerId:b.ownerId,intentId:b.intent.intentId,amountPaise:4000,budgetPaise:10000,budgetObservedAt:now},now).status,'HELD');
  assert.equal(prepareEntryJournal(db,b,now).status,'DENIED');
  assert.equal(inspectPreparedEntries(db,'a','owner-b').items[0]?.disposition,'ORPHAN_REVIEW_REQUIRED');
  assert.equal(count(db,'execution_intent_v1'),1);assert.equal(count(db,'capital_reservation_v1'),1);
 }finally{db.close();}
});

test('unresolved reservations quarantine new preparations across owners and connections',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gateway-account-fence-'));const path=join(dir,'db.sqlite');
 const first=new Database(path),second=new Database(path);
 try{
  init(first);
  assert.equal(prepareEntryJournal(first,fixture,now).status,'PREPARED');
  assert.equal(recordPreparedEntryEvidence(first,fixture.intent,'order-a',null,null,now+1).status,'DENIED');
  const blocked=prepareEntryJournal(second,other(1000),now+2);
  assert.equal(blocked.reason,'ACCOUNT_RECOVERY_REQUIRED');
  assert.equal(count(second,'execution_intent_v1'),1);assert.equal(count(second,'capital_reservation_v1'),1);
  assert.equal(prepareEntryJournal(second,fixture,now+2).status,'REPLAY');
  const b={...other(1000),accountScope:'b',intent:{...other(1000).intent,accountScope:'b'},
   budget:{...fixture.budget,accountScope:'b'},portfolio:{...fixture.portfolio,accountScope:'b'}};
  observeDurableDrawdown(second,{accountScope:'b',equityPaise:100000,observedAt:now},now);
  assert.equal(prepareEntryJournal(second,b,now+2).status,'PREPARED');
 }finally{first.close();second.close();rmSync(dir,{recursive:true,force:true});}
});

test('account journal consistency fences corrupted sibling intent states and keeps other accounts independent',()=>{
 const db=new Database(':memory:');
 try{init(db);assert.equal(prepareEntryJournal(db,fixture,now).status,'PREPARED');
  assert.equal(inspectAccountJournalIntegrity(db,'a',now).status,'LOCAL_CONSISTENT');
  db.prepare("UPDATE execution_intent_v1 SET state='INVALID' WHERE intent_id='i-a'").run();
  assert.equal(inspectAccountJournalIntegrity(db,'a',now).status,'UNKNOWN');
  assert.equal(prepareEntryJournal(db,other(1000),now).reason,'ACCOUNT_RECOVERY_REQUIRED');
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
  assert.equal(count(db,'execution_intent_v1'),1);assert.equal(count(db,'capital_reservation_v1'),1);
  assert.equal(inspectAccountJournalIntegrity(db,'b',now).status,'LOCAL_CONSISTENT');
 }finally{db.close();}
});
test('account journal rejects future reservation time or impossible acknowledged state with held reservation',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.prepare("UPDATE capital_reservation_v1 SET created_at=?").run(now+1);
  assert.equal(inspectAccountJournalIntegrity(db,'a',now).status,'UNKNOWN');
  db.prepare("UPDATE capital_reservation_v1 SET created_at=?").run(now);
  db.exec("UPDATE execution_intent_v1 SET state='ACKNOWLEDGED',broker_order_id='order-a',filled_quantity=0");
  assert.equal(inspectAccountJournalIntegrity(db,'a',now).status,'RECOVERY_REQUIRED');
  assert.equal(prepareEntryJournal(db,other(1000),now).status,'DENIED');
 }finally{db.close();}
});
test('account preparation rolls back if intent trigger changes an unrelated row',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("CREATE TRIGGER mutate_sibling_intent AFTER INSERT ON execution_intent_v1 WHEN NEW.intent_id='i-b' BEGIN UPDATE execution_intent_v1 SET quantity=66 WHERE intent_id='i-a'; END");
  assert.equal(prepareEntryJournal(db,other(1000),now).status,'DENIED');
  assert.equal(db.prepare("SELECT quantity FROM execution_intent_v1 WHERE intent_id='i-a'").pluck().get(),65);
  assert.equal(count(db,'execution_intent_v1'),1);assert.equal(count(db,'capital_reservation_v1'),1);
 }finally{db.close();}
});
test('account preparation rolls back if reservation trigger mutates new intent identity',()=>{
 const db=new Database(':memory:');
 try{init(db);
  db.exec("CREATE TRIGGER mutate_claim AFTER INSERT ON capital_reservation_v1 BEGIN UPDATE execution_intent_v1 SET quantity=1 WHERE intent_id=NEW.intent_id; END");
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
  assert.equal(count(db,'execution_intent_v1'),0);assert.equal(count(db,'capital_reservation_v1'),0);
 }finally{db.close();}
});
test('account journal detects unmatched owners and retains false authority flags',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("UPDATE capital_reservation_v1 SET owner_id='owner-b'");
  const r=inspectAccountJournalIntegrity(db,'a',now);
  assert.equal(r.status,'RECOVERY_REQUIRED');
  assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);assert.equal(r.retryAuthorized,false);assert.equal(r.brokerCapitalVerified,false);
  assert.equal(prepareEntryJournal(db,other(1000),now).status,'DENIED');
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
 }finally{db.close();}
});
test('account journal fails closed on over-cap orphan intent rows',()=>{
 const db=new Database(':memory:');
 try{init(db);
  db.transaction(()=>{for(let i=0;i<501;i++)assert.equal(claimDurableIntent(db,{...fixture.intent,intentId:'id-'+i,tag:'tag-'+i},now).status,'CLAIMED');})();
  assert.equal(inspectAccountJournalIntegrity(db,'a',now).status,'UNKNOWN');
  assert.equal(prepareEntryJournal(db,fixture,now).status,'DENIED');
  assert.equal(count(db,'capital_reservation_v1'),0);
 }finally{db.close();}
});

const rejectedDetail=(i:PreparationInput['intent'])=>({order_id:'order-a',instrument_token:i.instrumentKey,product:i.product,transaction_type:i.side,tag:i.tag,quantity:i.quantity,filled_quantity:0,pending_quantity:0,status:'REJECTED',average_price:0});
test('evidence fence rolls back unrelated intent mutation during recording',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);prepareEntryJournal(db,other(1000),now);
  db.exec("CREATE TRIGGER alter_sibling AFTER UPDATE ON execution_intent_v1 WHEN NEW.intent_id='i-a' BEGIN UPDATE execution_intent_v1 SET quantity=66 WHERE intent_id='i-b'; END");
  assert.equal(recordPreparedEntryEvidence(db,fixture.intent,'order-a',rejectedDetail(fixture.intent),[],now+1).status,'DENIED');
  assert.equal(db.prepare("SELECT quantity FROM execution_intent_v1 WHERE intent_id='i-b'").pluck().get(),65);
  assert.equal(db.prepare("SELECT state FROM execution_intent_v1 WHERE intent_id='i-a'").pluck().get(),'CLAIMED_UNRESOLVED');
  assert.equal(db.prepare("SELECT amount_paise FROM capital_reservation_v1 WHERE intent_id='i-a'").pluck().get(),6000);
 }finally{db.close();}
});
test('evidence fence rolls back reservation amount mutation caused by intent update',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("CREATE TRIGGER alter_amount AFTER UPDATE ON execution_intent_v1 BEGIN UPDATE capital_reservation_v1 SET amount_paise=1 WHERE intent_id=NEW.intent_id; END");
  assert.equal(recordPreparedEntryEvidence(db,fixture.intent,'order-a',rejectedDetail(fixture.intent),[],now+1).status,'DENIED');
  assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),6000);
  assert.equal(db.prepare('SELECT state FROM execution_intent_v1').pluck().get(),'CLAIMED_UNRESOLVED');
 }finally{db.close();}
});
test('evidence fence rolls back intent mutation during UNKNOWN reservation retention',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("CREATE TRIGGER alter_intent AFTER UPDATE ON capital_reservation_v1 BEGIN UPDATE execution_intent_v1 SET quantity=66 WHERE intent_id=NEW.intent_id; END");
  assert.equal(recordPreparedEntryEvidence(db,fixture.intent,'order-a',null,null,now+1).status,'DENIED');
  assert.equal(db.prepare('SELECT quantity FROM execution_intent_v1').pluck().get(),65);
  assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
 }finally{db.close();}
});
test('evidence fence retains UNKNOWN on contradictory evidence and permits exact terminal replay',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  const denied=recordPreparedEntryEvidence(db,fixture.intent,'order-a',null,null,now+1);
  assert.equal(denied.reason,'UNRESOLVED_EVIDENCE_CAPITAL_RETAINED');
  assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'UNKNOWN');
  const detail=rejectedDetail(fixture.intent);
  assert.equal(recordPreparedEntryEvidence(db,fixture.intent,'order-a',detail,[],now+2).status,'RECORDED');
  const replay=recordPreparedEntryEvidence(db,fixture.intent,'order-a',detail,[],now+3);
  assert.equal(replay.status,'REPLAY');assert.equal(replay.orderAuthorized,false);assert.equal(replay.capitalReleaseAuthorized,false);
  assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),6000);
  assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'UNKNOWN');
 }finally{db.close();}
});
test('evidence fence rejects invalid target chronology without changing capital',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  db.prepare('UPDATE capital_reservation_v1 SET created_at=?').run(now+1);
  assert.equal(recordPreparedEntryEvidence(db,fixture.intent,'order-a',rejectedDetail(fixture.intent),[],now+2).status,'DENIED');
  assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
  assert.equal(db.prepare('SELECT state FROM execution_intent_v1').pluck().get(),'CLAIMED_UNRESOLVED');
 }finally{db.close();}
});
test('evidence fence allows recovery of valid target while preserving an unrelated orphan',()=>{
 const db=new Database(':memory:');
 try{init(db);prepareEntryJournal(db,fixture,now);
  const orphan=other(1000);assert.equal(claimDurableIntent(db,orphan.intent,now).status,'CLAIMED');
  const recorded=recordPreparedEntryEvidence(db,fixture.intent,'order-a',rejectedDetail(fixture.intent),[],now+1);
  assert.equal(recorded.status,'RECORDED');
  assert.equal(inspectPreparedEntries(db,'a','owner-b').items[0]?.disposition,'ORPHAN_REVIEW_REQUIRED');
  assert.equal(inspectAccountJournalIntegrity(db,'a',now+1).status,'RECOVERY_REQUIRED');
 }finally{db.close();}
});

test('owner recovery read model suppresses malformed intent evidence and does not modify storage',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("UPDATE execution_intent_v1 SET filled_quantity=1");
  const r=inspectPreparedEntries(db,'a','owner-a',now);
  assert.equal(r.status,'UNKNOWN');assert.deepEqual(r.items,[]);assert.equal(r.capitalReleaseAuthorized,false);
  assert.equal(db.prepare('SELECT filled_quantity FROM execution_intent_v1').pluck().get(),1);
 }finally{db.close();}
});
test('owner recovery read model rejects future reservation chronology',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);
  db.prepare('UPDATE capital_reservation_v1 SET created_at=?').run(now+1);
  assert.equal(inspectPreparedEntries(db,'a','owner-a',now+2).status,'UNKNOWN');
  assert.equal(inspectPreparedEntries(db,'a','owner-a',now).status,'UNKNOWN');
 }finally{db.close();}
});
test('owner recovery read model rejects broker-evidenced intent with held reservation',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);
  db.exec("UPDATE execution_intent_v1 SET state='TERMINAL_NO_FILL',broker_order_id='order-a',terminal=1,filled_quantity=0");
  assert.equal(inspectPreparedEntries(db,'a','owner-a',now).status,'UNKNOWN');
  db.exec("UPDATE capital_reservation_v1 SET state='UNKNOWN'");
  assert.equal(inspectPreparedEntries(db,'a','owner-a',now).items[0]?.disposition,'TERMINAL_REVIEW_REQUIRED');
 }finally{db.close();}
});
test('owner recovery view remains isolated even if a different owner row is malformed',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);prepareEntryJournal(db,other(1000),now);
  db.exec("UPDATE execution_intent_v1 SET filled_quantity=1 WHERE owner_id='owner-b'");
  const a=inspectPreparedEntries(db,'a','owner-a',now),b=inspectPreparedEntries(db,'a','owner-b',now);
  assert.equal(a.status,'REVIEW_REQUIRED');assert.equal(a.items.length,1);assert.equal(a.items[0].intentId,'i-a');
  assert.equal(b.status,'UNKNOWN');assert.deepEqual(b.items,[]);
 }finally{db.close();}
});
test('owner recovery rejects aggregate overflow without disclosing a partial amount',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);
  db.prepare("INSERT INTO capital_reservation_v1 VALUES('a','owner-a','orphan',?,'UNKNOWN',?)").run(Number.MAX_SAFE_INTEGER,now);
  assert.equal(inspectPreparedEntries(db,'a','owner-a',now).status,'UNKNOWN');
 }finally{db.close();}
});
test('owner recovery invalid clock or global owner denies read',()=>{
 const db=new Database(':memory:');try{init(db);prepareEntryJournal(db,fixture,now);
  assert.equal(inspectPreparedEntries(db,'a','owner-a',NaN).status,'UNKNOWN');
  assert.equal(inspectPreparedEntries(db,'a','GLOBAL',now).status,'UNKNOWN');
 }finally{db.close();}
});
