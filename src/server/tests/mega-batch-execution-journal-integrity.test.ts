import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initAuthenticatedCandidateJournal} from '../release/authenticatedCandidateJournal.js';
import {claimDurableIntent} from '../release/durableOrderIntentLedger.js';
import {reserveCapitalReadOnlyAuthority} from '../release/capitalReservationLedger.js';
import {inspectExecutionJournalIntegrity} from '../release/executionJournalIntegrity.js';
const now=1800000000000;
function fixture(){const db=new Database(':memory:');initAuthenticatedCandidateJournal(db);return db;}
function seed(db:Database.Database){
 const i={accountScope:'account-a',ownerId:'owner-a',intentId:'intent-a',instrumentKey:'NSE_FO|123',product:'D' as const,side:'BUY' as const,quantity:50,tag:'tag-a'};
 assert.equal(claimDurableIntent(db,i,now).status,'CLAIMED');
 assert.equal(reserveCapitalReadOnlyAuthority(db,{accountScope:i.accountScope,ownerId:i.ownerId,intentId:i.intentId,amountPaise:6000,budgetPaise:100000,budgetObservedAt:now},now).status,'HELD');
 db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(i.accountScope,i.intentId,i.ownerId,'v1','a'.repeat(64),1,0,i.instrumentKey,i.product,i.quantity,i.tag,'2026-12-10','NIFTY','CE',25000,50,5,100,100,6000,now);
}
test('local three-journal audit recognizes empty and consistent evidence without granting authority',()=>{
 const db=fixture();try{
  assert.equal(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).status,'EMPTY');
  seed(db);const result=inspectExecutionJournalIntegrity(db,'account-a','owner-a',now);
  assert.equal(result.status,'LOCAL_JOURNALS_CONSISTENT');assert.equal(result.reservedPaise,6000);
  assert.equal(result.orderAuthorized,false);assert.equal(result.retryAuthorized,false);assert.equal(result.capitalReleaseAuthorized,false);assert.equal(result.accountFlatCertified,false);
 }finally{db.close();}
});
test('orphan and mismatched candidate suppress aggregate and require review',()=>{
 const db=fixture();try{
  seed(db);
  db.prepare("UPDATE candidate_preparation_v1 SET reserved_paise=1").run();
  const mismatch=inspectExecutionJournalIntegrity(db,'account-a','owner-a',now);
  assert.equal(mismatch.status,'REVIEW_REQUIRED');assert.equal(mismatch.reservedPaise,null);assert.ok(mismatch.items[0].issues.includes('CANDIDATE_MISMATCH'));
  db.prepare('DELETE FROM execution_intent_v1').run();
  assert.ok(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).items[0].issues.includes('INTENT_MISSING'));
 }finally{db.close();}
});
test('mixed-owner journal suppresses every identifier and total',()=>{
 const db=fixture();try{
  seed(db);
  db.prepare("UPDATE candidate_preparation_v1 SET owner_id='other'").run();
  const result=inspectExecutionJournalIntegrity(db,'account-a','owner-a',now);
  assert.equal(result.status,'UNKNOWN');assert.deepEqual(result.items,[]);assert.equal(result.reservedPaise,null);
 }finally{db.close();}
});
test('impossible terminal state or still-held broker-evidenced intent requires review',()=>{
 const db=fixture();try{
  seed(db);
  db.prepare("UPDATE execution_intent_v1 SET state='TERMINAL_NO_FILL',terminal=1,filled_quantity=0,broker_order_id='order-a'").run();
  assert.ok(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).items[0].issues.includes('INVALID_RESERVATION'));
  db.prepare("UPDATE capital_reservation_v1 SET state='UNKNOWN'").run();
  assert.equal(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).status,'LOCAL_JOURNALS_CONSISTENT');
  db.prepare("UPDATE execution_intent_v1 SET filled_quantity=50").run();
  assert.ok(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).items[0].issues.includes('INVALID_INTENT'));
 }finally{db.close();}
});

test('missing candidate receipt is review-required even when intent and reservation match',()=>{
 const db=fixture();try{
  seed(db);db.prepare('DELETE FROM candidate_preparation_v1').run();
  const result=inspectExecutionJournalIntegrity(db,'account-a','owner-a',now);
  assert.equal(result.status,'REVIEW_REQUIRED');
  assert.deepEqual(result.items,[{intentId:'intent-a',issues:['CANDIDATE_MISSING']}]);
  assert.equal(result.reservedPaise,null);
  assert.equal(result.orderAuthorized,false);
 }finally{db.close();}
});
test('joined audit rejects reservation below exact premium and fee floor and future evidence',()=>{
 const db=fixture();try{
  seed(db);
  db.prepare('UPDATE candidate_preparation_v1 SET reserved_paise=5099').run();
  db.prepare('UPDATE capital_reservation_v1 SET amount_paise=5099').run();
  const result=inspectExecutionJournalIntegrity(db,'account-a','owner-a',now);
  assert.equal(result.status,'REVIEW_REQUIRED');assert.ok(result.items[0].issues.includes('CANDIDATE_MISMATCH'));
  db.prepare('UPDATE candidate_preparation_v1 SET reserved_paise=6000,observed_at=?').run(now+1);
  db.prepare('UPDATE capital_reservation_v1 SET amount_paise=6000').run();
  assert.ok(inspectExecutionJournalIntegrity(db,'account-a','owner-a',now).items[0].issues.includes('CANDIDATE_MISMATCH'));
 }finally{db.close();}
});
