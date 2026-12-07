import {initAuthenticatedCandidateJournal} from '../release/authenticatedCandidateJournal.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {prepareEntryJournal,recordPreparedEntryEvidence,inspectPreparedEntries} from '../release/entryPreparationJournal.js';
import {observeDurableDrawdown} from '../release/durableDrawdownLedger.js';
import {reviewOwnerCapital,initOwnerCapitalReview,type OwnerCapitalReviewProvider} from '../release/ownerCapitalReview.js';
import {parseRecoveryAction} from '../../lib/brokerRecoveryView.js';
const now=Date.parse('2026-12-01T04:00:00Z');
const principal={userId:'owner-a',sessionVersion:2};
const intent={accountScope:'account-a',ownerId:'owner-a',intentId:'intent-a',instrumentKey:'NSE_FO|123',product:'I' as const,side:'BUY' as const,quantity:65,tag:'tag-a'};
const terminal={order_id:'order-a',instrument_token:intent.instrumentKey,product:intent.product,transaction_type:intent.side,quantity:65,
 filled_quantity:0,pending_quantity:0,status:'CANCELLED',tag:intent.tag,average_price:0,exchange_order_id:'exchange-a'};
const flags={capitalReleaseAuthorized:false as const,retryAuthorized:false as const,accountFlatCertified:false as const};
async function fixture(fn:(db:Database.Database,p:OwnerCapitalReviewProvider)=>Promise<void>,terminalKnown=true){
 const db=new Database(':memory:');const old=process.env.BROKER_PREPARATION_OWNER_MAP;
 try{
  process.env.BROKER_PREPARATION_OWNER_MAP=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'},{ownerId:'owner-b',accountId:'account-b'}]);
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER);INSERT INTO users VALUES(\'owner-a\',1,2),(\'owner-b\',1,2)');
  initAuthenticatedCandidateJournal(db);initOwnerCapitalReview(db);
  observeDurableDrawdown(db,{accountScope:'account-a',equityPaise:1000000,observedAt:now},now);
  assert.equal(prepareEntryJournal(db,{intent,accountScope:'account-a',ownerId:'owner-a',sessionEpoch:'2',amountPaise:10000,
   budget:{accountScope:'account-a',sessionEpoch:'2',availablePaise:100000,observedAt:now},
   portfolio:{accountScope:'account-a',sessionEpoch:'2',positionsObservedAt:now,completePositionSet:true,positions:[],marks:[]}},now).status,'PREPARED');
  if(terminalKnown)assert.equal(recordPreparedEntryEvidence(db,intent,'order-a',terminal,[],now+1).status,'RECORDED');
  const p:OwnerCapitalReviewProvider={getLiveConnectionStatus:()=>({isConnected:true,userId:'account-a'}),getBrokerAuthEpoch:()=>2,
   getBrokerCapitalReleaseReview:async(account,epoch,i)=>{assert.equal(account,'account-a');assert.equal(epoch,2);assert.equal(i.orderId,'order-a');assert.equal(i.tag,'tag-a');
   return {status:'REVIEW_REQUIRED',reason:'fixture only',...flags};}};
  await fn(db,p);
 }finally{db.close();if(old===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=old;}
}
test('owner terminal no-fill review persists exact identity and retains every reserved paise',()=>fixture(async(db,p)=>{
 const x=await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2);
 assert.equal(x.status,'REVIEW_REQUIRED');assert.equal(x.recordedAt,now+2);
 assert.equal(x.capitalReleaseAuthorized,false);assert.equal(x.orderAuthorized,false);
 const row=inspectPreparedEntries(db,'account-a','owner-a').items[0];assert.equal(row.reservedPaise,10000);assert.equal(row.reservationState,'UNKNOWN');
 assert.equal(row.intentState,'TERMINAL_NO_FILL');
 const saved=db.prepare('SELECT * FROM owner_capital_review_v1').get() as any;
 assert.equal(saved.order_id,'order-a');assert.equal(saved.reserved_paise,10000);assert.equal(saved.session_version,2);
 p.getBrokerCapitalReleaseReview=async()=>({status:'BLOCKED',reason:'fixture',...flags});
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+3)).status,'BLOCKED');
 assert.equal((db.prepare('SELECT status FROM owner_capital_review_v1').get() as any).status,'BLOCKED');
}));
test('wrong owner, wrong intent and unresolved target do not trigger native reads',()=>fixture(async(db,p)=>{
 let calls=0;p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'UNKNOWN',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,{...principal,userId:'owner-b'},p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal((await reviewOwnerCapital(db,principal,p,'wrong',()=>now+2)).status,'DENIED');
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);
},false));
test('revocation and native generation change during review cannot write review metadata',()=>fixture(async(db,p)=>{
 let epoch=2;p.getBrokerAuthEpoch=()=>epoch;
 p.getBrokerCapitalReleaseReview=async()=>{epoch=3;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 epoch=2;p.getBrokerCapitalReleaseReview=async()=>{db.prepare("UPDATE users SET session_version=3 WHERE id='owner-a'").run();return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM owner_capital_review_v1').get() as any).n,0);
}));
test('stale or malformed authority response cannot record review; browser refuses positive authority',()=>fixture(async(db,p)=>{
 let calls=0;
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2+16000*calls++)).status,'UNKNOWN');
 p.getBrokerCapitalReleaseReview=async()=>({status:'REVIEW_REQUIRED',reason:'fixture',...flags,capitalReleaseAuthorized:true} as any);
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM owner_capital_review_v1').get() as any).n,0);
 const base={status:'REVIEW_REQUIRED',recordedAt:now+2,orderAuthorized:false,...flags};
 assert.ok(parseRecoveryAction(base,'capital-review'));
 assert.equal(parseRecoveryAction({...base,capitalReleaseAuthorized:true},'capital-review'),null);
 assert.equal(parseRecoveryAction({...base,recordedAt:null},'capital-review'),null);
 assert.equal(parseRecoveryAction({...base,accountFlatCertified:true},'capital-review'),null);
 assert.ok(parseRecoveryAction({...base,status:'RECORDED'},'reconcile'));
}));

test('capital review rejects orphaned or cross-owner account journal before native read',()=>fixture(async(db,p)=>{
 let calls=0;p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags}};
 db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-b','orphan',1,'UNKNOWN',?)").run(now);
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
}));
test('capital review refuses account journal changed during native read even if selected target is unchanged',()=>fixture(async(db,p)=>{
 p.getBrokerCapitalReleaseReview=async()=>{
  db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-a','orphan',1,'UNKNOWN',?)").run(now);
  return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};
 };
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare("SELECT amount_paise FROM capital_reservation_v1 WHERE intent_id='intent-a'").pluck().get(),10000);
}));
test('capital review rolls back receipt and trigger-induced capital mutation',()=>fixture(async(db,p)=>{
 db.exec("CREATE TRIGGER change_capital AFTER INSERT ON owner_capital_review_v1 BEGIN UPDATE capital_reservation_v1 SET amount_paise=1 WHERE intent_id=NEW.intent_id; END");
 const x=await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2);
 assert.equal(x.status,'UNKNOWN');assert.equal(x.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('capital review rolls back receipt and trigger-induced session revocation',()=>fixture(async(db,p)=>{
 db.exec("CREATE TRIGGER revoke_session AFTER INSERT ON owner_capital_review_v1 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
}));
test('capital review rejects corrupted previous metadata rather than overwriting it',()=>fixture(async(db,p)=>{
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'REVIEW_REQUIRED');
 db.exec("UPDATE owner_capital_review_v1 SET recorded_at=-1");
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+3)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT recorded_at FROM owner_capital_review_v1').pluck().get(),-1);
}));
test('capital review rollback preserves prior receipt when update mutates intent evidence',()=>fixture(async(db,p)=>{
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'REVIEW_REQUIRED');
 db.exec("CREATE TRIGGER change_intent AFTER UPDATE ON owner_capital_review_v1 BEGIN UPDATE execution_intent_v1 SET observed_at=NEW.recorded_at WHERE intent_id=NEW.intent_id; END");
 p.getBrokerCapitalReleaseReview=async()=>({status:'BLOCKED',reason:'fixture',...flags});
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+3)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT status FROM owner_capital_review_v1').pluck().get(),'REVIEW_REQUIRED');
 assert.equal(db.prepare('SELECT observed_at FROM execution_intent_v1').pluck().get(),now+1);
}));

test('capital review rejects newly appearing candidate evidence during native read',()=>fixture(async(db,p)=>{
 p.getBrokerCapitalReleaseReview=async()=>{db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a','v1','a'.repeat(64),2,2,'NSE_FO|123','I',65,'tag-a','2026-12-31','NIFTY','CE',25000,65,5,100,100,10000,now); return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('capital review rolls back trigger-induced receipt change while preserving reservations',()=>fixture(async(db,p)=>{
 db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a','v1','a'.repeat(64),2,2,'NSE_FO|123','I',65,'tag-a','2026-12-31','NIFTY','CE',25000,65,5,100,100,10000,now);
 db.prepare('INSERT INTO native_candidate_evidence_v1 VALUES(?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a',2,2,'a'.repeat(64),'b'.repeat(64),'c'.repeat(64),now,'d'.repeat(64));
 db.exec("CREATE TRIGGER change_receipt AFTER INSERT ON owner_capital_review_v1 BEGIN UPDATE native_candidate_evidence_v1 SET greek_hash='changed'; END");
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT greek_hash FROM native_candidate_evidence_v1').pluck().get(),'c'.repeat(64));
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));

test('capital review requires original terminal receipt, never backfills legacy history',()=>fixture(async(db,p)=>{
 db.exec('DELETE FROM execution_terminal_evidence_v1');
 let calls=0;p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags}};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('capital review detects terminal receipt drift during broker reads',()=>fixture(async(db,p)=>{
 p.getBrokerCapitalReleaseReview=async()=>{db.prepare('UPDATE execution_terminal_evidence_v1 SET evidence_hash=?').run('a'.repeat(64));return {status:'REVIEW_REQUIRED',reason:'fixture',...flags}};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
}));
test('capital review rolls back trigger-induced terminal receipt deletion',()=>fixture(async(db,p)=>{
 db.exec('CREATE TRIGGER delete_terminal AFTER INSERT ON owner_capital_review_v1 BEGIN DELETE FROM execution_terminal_evidence_v1; END');
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),1);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));

function seedSiblingReview(db:Database.Database,owner='owner-a'){
 // Synthetic historical review metadata; not a broker-certified terminal intent.
 db.prepare('INSERT INTO owner_capital_review_v1 VALUES(?,?,?,?,?,?,?,?,?,?)').run('account-a',owner,'intent-b',2,2,'order-b',now,20000,'BLOCKED',now+1);
}
test('capital review denies foreign-owner review metadata before native evidence read',()=>fixture(async(db,p)=>{
 seedSiblingReview(db,'owner-b');
 let calls=0;p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal(calls,0);assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),1);
}));
test('capital review rejects mismatched prior selected order identity without overwriting it',()=>fixture(async(db,p)=>{
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'REVIEW_REQUIRED');
 db.exec("UPDATE owner_capital_review_v1 SET order_id='order-other'");
 let calls=0;p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'BLOCKED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+3)).status,'UNKNOWN');
 assert.equal(calls,0);assert.equal(db.prepare('SELECT order_id FROM owner_capital_review_v1').pluck().get(),'order-other');
}));
test('capital review refuses selected receipt changed during native read',()=>fixture(async(db,p)=>{
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'REVIEW_REQUIRED');
 p.getBrokerCapitalReleaseReview=async()=>{db.exec("UPDATE owner_capital_review_v1 SET status='BLOCKED'");return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+3)).status,'DENIED');
 assert.equal(db.prepare('SELECT status FROM owner_capital_review_v1').pluck().get(),'BLOCKED');
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('capital review refuses newly appearing sibling receipt during native read',()=>fixture(async(db,p)=>{
 p.getBrokerCapitalReleaseReview=async()=>{seedSiblingReview(db);return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(db.prepare('SELECT intent_id FROM owner_capital_review_v1').pluck().get(),'intent-b');
}));
test('capital review rolls back trigger-induced sibling rewrite or deletion',()=>fixture(async(db,p)=>{
 seedSiblingReview(db);
 const original=db.prepare('SELECT * FROM owner_capital_review_v1').all();
 for(const sql of ["UPDATE owner_capital_review_v1 SET status='UNKNOWN' WHERE intent_id='intent-b'","DELETE FROM owner_capital_review_v1 WHERE intent_id='intent-b'"]){
  db.exec("CREATE TRIGGER mutate_review_sibling AFTER INSERT ON owner_capital_review_v1 WHEN NEW.intent_id='intent-a' BEGIN "+sql+"; END");
  const result=await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2);
  assert.equal(result.status,'UNKNOWN');assert.equal(result.capitalReleaseAuthorized,false);
  assert.deepEqual(db.prepare('SELECT * FROM owner_capital_review_v1').all(),original);
  assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
  db.exec('DROP TRIGGER mutate_review_sibling');
 }
}));
test('capital review leaves unchanged sibling review metadata intact on successful write',()=>fixture(async(db,p)=>{
 seedSiblingReview(db);const original=db.prepare("SELECT * FROM owner_capital_review_v1 WHERE intent_id='intent-b'").get();
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'REVIEW_REQUIRED');
 assert.deepEqual(db.prepare("SELECT * FROM owner_capital_review_v1 WHERE intent_id='intent-b'").get(),original);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),2);
}));

test('mixed native epoch and account snapshot prevents capital review read',()=>fixture(async(db,p)=>{
 let epoch=2,calls=0;p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveConnectionStatus=()=>{epoch++;return {isConnected:true,userId:'account-a'};};
 p.getBrokerCapitalReleaseReview=async()=>{calls++;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 assert.equal((await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
}));
test('mixed native identity after review read prevents metadata write',()=>fixture(async(db,p)=>{
 let epoch=2,rotate=false;p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveConnectionStatus=()=>{if(rotate)epoch++;return {isConnected:true,userId:'account-a'};};
 p.getBrokerCapitalReleaseReview=async()=>{rotate=true;return {status:'REVIEW_REQUIRED',reason:'fixture',...flags};};
 const r=await reviewOwnerCapital(db,principal,p,intent.intentId,()=>now+2);
 assert.equal(r.status,'DENIED');assert.equal(r.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT COUNT(*) FROM owner_capital_review_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
