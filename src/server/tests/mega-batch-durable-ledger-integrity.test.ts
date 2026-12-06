import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initCapitalReservationLedger,reserveCapitalReadOnlyAuthority,markReservationUnknown,inspectCapitalReservations} from '../release/capitalReservationLedger.js';
import {initDurableOrderIntentLedger,claimDurableIntent,recordIntentEvidence,type DurableIntent} from '../release/durableOrderIntentLedger.js';
const now=1800000000000;
const reservation={accountScope:'account-a',ownerId:'owner-a',intentId:'intent-a',amountPaise:600,budgetPaise:1000,budgetObservedAt:now};
const intent:DurableIntent={accountScope:'account-a',ownerId:'owner-a',intentId:'intent-a',instrumentKey:'NSE_FO|123',product:'D',side:'BUY',quantity:50,tag:'tag-a'};
test('two independent SQLite connections share account-wide reservation cap and retain unknown capital across restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'durable-capital-')),file=join(dir,'ledger.db');
 const a=new Database(file),b=new Database(file);
 try{
  a.pragma('journal_mode=WAL');b.pragma('busy_timeout=5000');
  initCapitalReservationLedger(a);
  assert.equal(reserveCapitalReadOnlyAuthority(a,reservation,now).status,'HELD');
  assert.equal(reserveCapitalReadOnlyAuthority(b,{...reservation,intentId:'intent-b',ownerId:'owner-b',amountPaise:500},now).status,'DENIED');
  assert.equal(reserveCapitalReadOnlyAuthority(b,{...reservation,intentId:'intent-b',amountPaise:400},now).status,'HELD');
  assert.equal(markReservationUnknown(b,'account-a','owner-a','intent-a'),true);
  assert.equal(markReservationUnknown(a,'account-a','owner-b','intent-a'),false);
  a.close();b.close();
  const reopened=new Database(file);
  try{
   const evidence=inspectCapitalReservations(reopened,'account-a','owner-a',now);
   assert.equal(evidence.status,'LOCAL_RESERVATION_EVIDENCE');
   assert.equal(evidence.heldPaise,400);assert.equal(evidence.unknownPaise,600);assert.equal(evidence.totalPaise,1000);
   assert.equal(evidence.capitalReleaseAuthorized,false);
   assert.equal(inspectCapitalReservations(reopened,'account-a','owner-b',now).status,'UNKNOWN');
   assert.equal(reserveCapitalReadOnlyAuthority(reopened,{...reservation,intentId:'intent-c',amountPaise:1},now).status,'DENIED');
  }finally{reopened.close();}
 }finally{if(a.open)a.close();if(b.open)b.close();rmSync(dir,{recursive:true,force:true});}
});
test('reservation readback detects trigger modifications to another reservation and rolls back',()=>{
 const db=new Database(':memory:');
 try{
  initCapitalReservationLedger(db);
  assert.equal(reserveCapitalReadOnlyAuthority(db,reservation,now).status,'HELD');
  db.exec("CREATE TRIGGER mutate_prior AFTER INSERT ON capital_reservation_v1 WHEN NEW.intent_id='intent-b' BEGIN UPDATE capital_reservation_v1 SET amount_paise=1 WHERE intent_id='intent-a'; END");
  assert.equal(reserveCapitalReadOnlyAuthority(db,{...reservation,intentId:'intent-b',amountPaise:400},now).status,'DENIED');
  assert.equal(inspectCapitalReservations(db,'account-a','owner-a',now).totalPaise,600);
  db.exec("CREATE TRIGGER corrupt_unknown AFTER UPDATE OF state ON capital_reservation_v1 BEGIN UPDATE capital_reservation_v1 SET amount_paise=1 WHERE intent_id=NEW.intent_id; END");
  assert.equal(markReservationUnknown(db,'account-a','owner-a','intent-a'),false);
  assert.equal(inspectCapitalReservations(db,'account-a','owner-a',now).heldPaise,600);
 }finally{db.close();}
});
test('future and malformed reservation evidence fails closed; mixed owners never receive aggregate',()=>{
 const db=new Database(':memory:');
 try{
  initCapitalReservationLedger(db);
  assert.equal(reserveCapitalReadOnlyAuthority(db,reservation,now).status,'HELD');
  assert.equal(reserveCapitalReadOnlyAuthority(db,{...reservation,intentId:'intent-b',ownerId:'owner-b',amountPaise:400},now).status,'HELD');
  assert.equal(inspectCapitalReservations(db,'account-a','owner-a',now).totalPaise,null);
  db.prepare("UPDATE capital_reservation_v1 SET created_at=? WHERE intent_id='intent-a'").run(now+1);
  assert.equal(reserveCapitalReadOnlyAuthority(db,reservation,now).status,'DENIED');
 }finally{db.close();}
});
test('corrupt durable intent is not accepted as replay or broker evidence target',()=>{
 const db=new Database(':memory:');
 try{
  initDurableOrderIntentLedger(db);
  assert.equal(claimDurableIntent(db,intent,now).status,'CLAIMED');
  assert.equal(claimDurableIntent(db,intent,now).status,'REPLAY');
  db.prepare("UPDATE execution_intent_v1 SET terminal=1 WHERE intent_id=?").run(intent.intentId);
  assert.equal(claimDurableIntent(db,intent,now).status,'DENIED');
  const detail={order_id:'order-a',instrument_token:intent.instrumentKey,product:intent.product,transaction_type:intent.side,tag:intent.tag,quantity:intent.quantity,filled_quantity:0,pending_quantity:0,status:'REJECTED'};
  assert.equal(recordIntentEvidence(db,intent,'order-a',detail,[],now).status,'DENIED');
 }finally{db.close();}
});
test('intent insert and evidence writes roll back if stored immutable identity is altered',()=>{
 const db=new Database(':memory:');
 try{
  initDurableOrderIntentLedger(db);
  db.exec("CREATE TRIGGER corrupt_claim AFTER INSERT ON execution_intent_v1 BEGIN UPDATE execution_intent_v1 SET state='FILLED' WHERE intent_id=NEW.intent_id; END");
  assert.equal(claimDurableIntent(db,intent,now).status,'DENIED');
  assert.equal(db.prepare('SELECT COUNT(*) FROM execution_intent_v1').pluck().get(),0);
  db.exec('DROP TRIGGER corrupt_claim');
  assert.equal(claimDurableIntent(db,intent,now).status,'CLAIMED');
  db.exec("CREATE TRIGGER corrupt_evidence AFTER UPDATE OF state ON execution_intent_v1 BEGIN UPDATE execution_intent_v1 SET quantity=100 WHERE intent_id=NEW.intent_id; END");
  const detail={order_id:'order-a',instrument_token:intent.instrumentKey,product:intent.product,transaction_type:intent.side,tag:intent.tag,quantity:intent.quantity,filled_quantity:0,pending_quantity:0,status:'REJECTED'};
  assert.equal(recordIntentEvidence(db,intent,'order-a',detail,[],now+1).status,'DENIED');
  assert.equal(db.prepare('SELECT state FROM execution_intent_v1').pluck().get(),'CLAIMED_UNRESOLVED');
  assert.equal(db.prepare('SELECT quantity FROM execution_intent_v1').pluck().get(),50);
 }finally{db.close();}
});
