import {inspectTerminalReceiptRecovery} from '../release/durableOrderIntentLedger.js';
import {initAuthenticatedCandidateJournal} from '../release/authenticatedCandidateJournal.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {prepareEntryJournal,inspectPreparedEntries} from '../release/entryPreparationJournal.js';
import {observeDurableDrawdown} from '../release/durableDrawdownLedger.js';
import {sameRecoveryDiscoveryDate,resolveRecoveryOrderId,reconcileOwnerPreparedOrder,type OwnerRecoveryProvider} from '../release/ownerOrderRecovery.js';
import type {DurableIntent} from '../release/durableOrderIntentLedger.js';
const now=Date.parse('2026-11-24T05:00:00Z');
const principal={userId:'owner-a',sessionVersion:2};
const intent:DurableIntent={accountScope:'account-a',ownerId:'owner-a',intentId:'intent-a',instrumentKey:'NSE_FO|123',product:'I',side:'BUY',quantity:65,tag:'tag-a'};
const base={order_id:'order-a',instrument_token:intent.instrumentKey,product:intent.product,transaction_type:intent.side,tag:intent.tag,
 quantity:65,filled_quantity:25,pending_quantity:40,status:'OPEN',average_price:50,exchange_order_id:'exchange-a'};
const trade={order_id:'order-a',instrument_token:intent.instrumentKey,product:'I',transaction_type:'BUY',quantity:25,
 average_price:50,trade_id:'trade-a',exchange_order_id:'exchange-a'};
function init(db:Database.Database){
 db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER)');
 db.prepare('INSERT INTO users VALUES(?,?,?)').run('owner-a',1,2);
 db.prepare('INSERT INTO users VALUES(?,?,?)').run('owner-b',1,2);
 initAuthenticatedCandidateJournal(db);
 observeDurableDrawdown(db,{accountScope:'account-a',equityPaise:1000000,observedAt:now},now);
 assert.equal(prepareEntryJournal(db,{accountScope:'account-a',ownerId:'owner-a',sessionEpoch:'2',intent,amountPaise:10000,
  budget:{accountScope:'account-a',sessionEpoch:'2',availablePaise:100000,observedAt:now},
  portfolio:{accountScope:'account-a',sessionEpoch:'2',positionsObservedAt:now,completePositionSet:true,positions:[],marks:[]}},now).status,'PREPARED');
}
function fixture():OwnerRecoveryProvider{
 return {getLiveConnectionStatus:()=>({isConnected:true,userId:'account-a'}),getBrokerAuthEpoch:()=>2,
  getOrderBook:async()=>[base],getOrderDetails:async id=>{assert.equal(id,'order-a');return base;},
  getOrderTrades:async id=>{assert.equal(id,'order-a');return [trade];}};
}
async function withDb(fn:(db:Database.Database)=>Promise<void>){
 const db=new Database(':memory:');const old=process.env.BROKER_PREPARATION_OWNER_MAP;
 try{process.env.BROKER_PREPARATION_OWNER_MAP=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'},{ownerId:'owner-b',accountId:'account-b'}]);
  init(db);await fn(db);
 }finally{db.close();if(old===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=old;}
}
test('only unique exact tag and immutable contract identity can discover an order',()=>{
 assert.equal(resolveRecoveryOrderId(intent,[base]),'order-a');
 for(const rows of [null,[],[base,{...base,order_id:'order-b'}],[{...base,tag:'other'}],
  [{...base,quantity:66}],[{...base,product:'D'}],[{...base,transaction_type:'SELL'}],[{...base,instrument_token:'NSE_FO|999'}]])
  assert.equal(resolveRecoveryOrderId(intent,rows),null);
});
test('owner reconciliation records broker-reported partial fill, binds exact ID, retains capital',()=>withDb(async db=>{
 const p=fixture();const result=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(result.status,'RECORDED');assert.equal(result.capitalReleaseAuthorized,false);assert.equal(result.retryAuthorized,false);
 assert.equal(result.accountFlatCertified,false);
 const row=inspectPreparedEntries(db,'account-a','owner-a').items[0];
 assert.equal(row.filledQuantity,25);assert.equal(row.intentState,'PARTIAL_OPEN');assert.equal(row.brokerOrderId,'order-a');
 assert.equal(row.reservedPaise,10000);assert.equal(row.reservationState,'UNKNOWN');
 p.getOrderBook=async()=>{throw Error('bound order should not need discovery');};
 p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2)).status,'RECORDED');
 assert.equal(inspectPreparedEntries(db,'account-a','owner-a').items[0].intentState,'TERMINAL_PARTIAL');
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+3)).status,'REPLAY');
 assert.equal(inspectPreparedEntries(db,'account-a','owner-a').items[0].reservationState,'UNKNOWN');
}));
test('wrong owner never reads broker; missing or duplicate discovery never implies zero fill',()=>withDb(async db=>{
 const p=fixture();let reads=0;p.getOrderBook=async()=>{reads++;return [];};
 assert.equal((await reconcileOwnerPreparedOrder(db,{...principal,userId:'owner-b'},p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(reads,0);
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'UNKNOWN');
 assert.equal(reads,1);
 p.getOrderBook=async()=>[base,{...base,order_id:'other'}];
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'UNKNOWN');
 const row=inspectPreparedEntries(db,'account-a','owner-a').items[0];
 assert.equal(row.brokerOrderId,null);assert.equal(row.filledQuantity,null);assert.equal(row.reservedPaise,10000);
}));
test('native session rotation or revocation during read prevents durable evidence writes',()=>withDb(async db=>{
 const p=fixture();let epoch=2;p.getBrokerAuthEpoch=()=>epoch;
 p.getOrderTrades=async()=>{epoch=3;return [trade];};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 epoch=2;p.getOrderTrades=async()=>{db.prepare('UPDATE users SET session_version=3 WHERE id=?').run('owner-a');return [trade];};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 const row=inspectPreparedEntries(db,'account-a','owner-a').items[0];
 assert.equal(row.brokerOrderId,null);assert.equal(row.filledQuantity,null);assert.equal(row.reservationState,'HELD');
}));
test('contradictory trade evidence retains reservation without accepting false execution',()=>withDb(async db=>{
 const p=fixture();p.getOrderTrades=async()=>[];
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'UNKNOWN');
 const row=inspectPreparedEntries(db,'account-a','owner-a').items[0];
 assert.equal(row.brokerOrderId,null);assert.equal(row.filledQuantity,null);assert.equal(row.reservationState,'UNKNOWN');
}));

test('owner recovery denies an orphan account reservation before broker reads',()=>withDb(async db=>{
 const p=fixture();let calls=0;p.getOrderBook=async()=>{calls++;return [base]};
 db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-a','orphan',1,'UNKNOWN',?)").run(now);
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(calls,0);
}));
test('owner recovery denies cross-owner rows before broker reads',()=>withDb(async db=>{
 const p=fixture();let calls=0;p.getOrderBook=async()=>{calls++;return [base]};
 db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-b','orphan',1,'UNKNOWN',?)").run(now);
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(calls,0);
}));
test('owner recovery detects account change during discovery before further native reads',()=>withDb(async db=>{
 const p=fixture();let details=0;
 p.getOrderBook=async()=>{db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-a','orphan',1,'UNKNOWN',?)").run(now);return [base]};
 p.getOrderDetails=async()=>{details++;return base};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(details,0);
 assert.equal(db.prepare("SELECT broker_order_id FROM execution_intent_v1 WHERE intent_id='intent-a'").pluck().get(),null);
}));
test('owner recovery rejects account change during order detail or trade reads',()=>withDb(async db=>{
 const p=fixture();p.getOrderTrades=async()=>{db.prepare("INSERT INTO capital_reservation_v1 VALUES('account-a','owner-a','orphan',1,'UNKNOWN',?)").run(now);return [trade]};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(db.prepare("SELECT state FROM capital_reservation_v1 WHERE intent_id='intent-a'").pluck().get(),'HELD');
}));
test('owner recovery rolls back evidence write when a trigger revokes the authenticated session',()=>withDb(async db=>{
 db.exec("CREATE TRIGGER revoke_recovery AFTER UPDATE ON execution_intent_v1 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
 const x=await reconcileOwnerPreparedOrder(db,principal,fixture(),intent.intentId,()=>now+1);
 assert.equal(x.status,'UNKNOWN');assert.equal(x.capitalReleaseAuthorized,false);
 assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
 assert.equal(db.prepare("SELECT broker_order_id FROM execution_intent_v1 WHERE intent_id='intent-a'").pluck().get(),null);
 assert.equal(db.prepare("SELECT state FROM capital_reservation_v1 WHERE intent_id='intent-a'").pluck().get(),'HELD');
}));
test('owner recovery rolls back contradictory evidence retention when a trigger revokes session',()=>withDb(async db=>{
 db.exec("CREATE TRIGGER revoke_retention AFTER UPDATE ON capital_reservation_v1 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
 const p=fixture();p.getOrderTrades=async()=>[];
 const x=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(x.status,'UNKNOWN');assert.equal(x.retryAuthorized,false);
 assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
 assert.equal(db.prepare("SELECT state FROM capital_reservation_v1 WHERE intent_id='intent-a'").pluck().get(),'HELD');
}));

test('owner recovery refuses candidate drift during order discovery',()=>withDb(async db=>{
 db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a','v1','a'.repeat(64),2,2,'NSE_FO|123','I',65,'tag-a','2026-12-31','NIFTY','CE',25000,65,5,100,100,10000,now);
 const p=fixture();let details=0;
 p.getOrderBook=async()=>{db.exec('UPDATE candidate_preparation_v1 SET strike=strike+1');return [base]};
 p.getOrderDetails=async()=>{details++;return base};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(details,0);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
}));
test('owner recovery rolls back native receipt mutation caused by evidence write',()=>withDb(async db=>{
 db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a','v1','a'.repeat(64),2,2,'NSE_FO|123','I',65,'tag-a','2026-12-31','NIFTY','CE',25000,65,5,100,100,10000,now);
 db.exec("CREATE TRIGGER corrupt_candidate AFTER UPDATE ON execution_intent_v1 BEGIN UPDATE candidate_preparation_v1 SET strike=1; END");
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,fixture(),intent.intentId,()=>now+1)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT strike FROM candidate_preparation_v1').pluck().get(),25000);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
}));
test('owner recovery rejects foreign candidate rows before any native read',()=>withDb(async db=>{
 db.prepare('INSERT INTO candidate_preparation_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('account-a','intent-a','owner-a','v1','a'.repeat(64),2,2,'NSE_FO|123','I',65,'tag-a','2026-12-31','NIFTY','CE',25000,65,5,100,100,10000,now);
 db.exec("UPDATE candidate_preparation_v1 SET owner_id='owner-b'");
 const p=fixture();let calls=0;p.getOrderBook=async()=>{calls++;return [base]};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(calls,0);
}));

test('unbound recovery date uses IST midnight rather than UTC and rejects invalid chronology',()=>{
 const before=Date.parse('2026-11-24T18:29:59.999Z'),after=before+1;
 assert.equal(sameRecoveryDiscoveryDate(before-1000,before),true);
 assert.equal(sameRecoveryDiscoveryDate(before,after),false);
 assert.equal(sameRecoveryDiscoveryDate(after,after+3600000),true);
 assert.equal(sameRecoveryDiscoveryDate(after,before),false);
 for(const invalid of [NaN,Infinity,0,-1,Number.MAX_SAFE_INTEGER,1.5])assert.equal(sameRecoveryDiscoveryDate(invalid,after),false);
});
test('unbound historical claim never attaches a new-day tag match or releases capital',()=>withDb(async db=>{
 const p=fixture();let calls=0;p.getOrderBook=async()=>{calls++;return [base]};
 const r=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+86400000);
 assert.equal(r.status,'UNKNOWN');assert.equal(r.reason,'HISTORICAL_UNBOUND_ORDER_REQUIRES_REVIEW');
 assert.equal(calls,0);assert.equal(r.retryAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT broker_order_id FROM execution_intent_v1').pluck().get(),null);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('crossing IST midnight during tag discovery prevents subsequent detail reads',()=>withDb(async db=>{
 const boundary=Date.parse('2026-11-24T18:30:00Z');
 const p=fixture();let calls=0,t=0;p.getOrderDetails=async()=>{calls++;return base};
 const r=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>t++===0?boundary-1:boundary);
 assert.equal(r.reason,'RECOVERY_DISCOVERY_DATE_CHANGED');assert.equal(calls,0);
 assert.equal(db.prepare('SELECT broker_order_id FROM execution_intent_v1').pluck().get(),null);
}));
test('midnight during order detail reads denies new binding and preserves local reservation',()=>withDb(async db=>{
 const boundary=Date.parse('2026-11-24T18:30:00Z');let t=0;
 const r=await reconcileOwnerPreparedOrder(db,principal,fixture(),intent.intentId,()=>t++<2?boundary-1:boundary);
 assert.equal(r.reason,'RECOVERY_DISCOVERY_DATE_CHANGED');assert.equal(r.status,'UNKNOWN');
 assert.equal(db.prepare('SELECT broker_order_id FROM execution_intent_v1').pluck().get(),null);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
}));
test('historical already-bound order remains eligible for exact-ID read-only reconciliation',()=>withDb(async db=>{
 const p=fixture();
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 p.getOrderBook=async()=>{throw Error('no new discovery allowed')};
 p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 const r=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+86400000);
 assert.equal(r.status,'RECORDED');assert.equal(r.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'UNKNOWN');
}));
test('recovery clock cannot move backwards between discovery and detail reads',()=>withDb(async db=>{
 let n=0;const ticks=[now+1,now+3,now+2];
 const r=await reconcileOwnerPreparedOrder(db,principal,fixture(),intent.intentId,()=>ticks[n++]);
 assert.equal(r.reason,'RECOVERY_EVIDENCE_STALE');assert.equal(r.status,'UNKNOWN');
 assert.equal(db.prepare('SELECT broker_order_id FROM execution_intent_v1').pluck().get(),null);
}));

test('terminal recovery rejects changed trade identity or price even with identical filled quantity',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 const original=db.prepare('SELECT * FROM execution_terminal_evidence_v1').get();
 assert.ok(original);
 p.getOrderTrades=async()=>[{...trade,trade_id:'trade-b'}];
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0,average_price:51});
 p.getOrderTrades=async()=>[{...trade,average_price:51}];
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+3)).status,'UNKNOWN');
 assert.deepEqual(db.prepare('SELECT * FROM execution_terminal_evidence_v1').get(),original);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('terminal fingerprint is invariant to trade row ordering and equivalent numeric representation',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 const rows=[{...trade,quantity:10},{...trade,trade_id:'trade-b',quantity:15}];
 p.getOrderTrades=async()=>rows;
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 p.getOrderTrades=async()=>rows.slice().reverse().map(t=>({...t,average_price:'50.00'}));
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2)).status,'REPLAY');
}));
test('legacy terminal state cannot manufacture an original fingerprint on replay',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 db.exec('DELETE FROM execution_terminal_evidence_v1');
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'UNKNOWN');
}));
test('terminal receipt insert failure rolls back terminal transition',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 db.exec("CREATE TRIGGER reject_terminal BEFORE INSERT ON execution_terminal_evidence_v1 BEGIN SELECT RAISE(ABORT,'fault'); END");
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'UNKNOWN');
 assert.equal(db.prepare('SELECT state FROM execution_intent_v1').pluck().get(),'CLAIMED_UNRESOLVED');
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),0);
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('terminal receipt trigger cannot rewrite selected intent or silently authorize release',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 db.exec("CREATE TRIGGER terminal_side_effect AFTER INSERT ON execution_terminal_evidence_v1 BEGIN UPDATE execution_intent_v1 SET filled_quantity=1; END");
 const result=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(result.status,'UNKNOWN');assert.equal(result.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT filled_quantity FROM execution_intent_v1').pluck().get(),null);
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),0);
}));

test('recovery refuses terminal receipt drift during native reads',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 p.getOrderTrades=async()=>{db.exec("UPDATE execution_terminal_evidence_v1 SET evidence_hash='"+'a'.repeat(64)+"'");return [trade]};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2)).status,'DENIED');
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
}));
test('recovery refuses orphan terminal receipt before native reads',()=>withDb(async db=>{
 db.prepare('INSERT INTO execution_terminal_evidence_v1 VALUES(?,?,?,?,?,?)').run('account-a','orphan','owner-a','order-b','a'.repeat(64),now);
 const p=fixture();let calls=0;p.getOrderBook=async()=>{calls++;return [base]};
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'DENIED');
 assert.equal(calls,0);
}));

test('terminal receipt inventory distinguishes empty, linked and missing legacy receipts',()=>withDb(async db=>{
 const inspect=()=>inspectTerminalReceiptRecovery(db,'account-a','owner-a',now+2);
 assert.equal(inspect().status,'EMPTY');
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 assert.deepEqual(inspect(),{status:'LOCAL_RECEIPTS_LINKED',linkedIntentIds:['intent-a'],orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false});
 db.exec('DELETE FROM execution_terminal_evidence_v1');
 assert.equal(inspect().status,'LEGACY_RECEIPT_MISSING');assert.deepEqual(inspect().linkedIntentIds,[]);
}));
test('terminal receipt inventory suppresses foreign owner and malformed or orphan receipt IDs',()=>withDb(async db=>{
 const inspect=()=>inspectTerminalReceiptRecovery(db,'account-a','owner-a',now+2);
 db.prepare('INSERT INTO execution_terminal_evidence_v1 VALUES(?,?,?,?,?,?)').run('account-a','orphan','owner-b','order-b','a'.repeat(64),now);
 assert.equal(inspect().status,'UNKNOWN');assert.deepEqual(inspect().linkedIntentIds,[]);
 db.exec("UPDATE execution_terminal_evidence_v1 SET owner_id='owner-a'");
 assert.equal(inspect().status,'REVIEW_REQUIRED');assert.deepEqual(inspect().linkedIntentIds,[]);
}));

test('terminal receipt rewrite during reservation retention rolls back new terminal evidence',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 const originalIntent=db.prepare('SELECT * FROM execution_intent_v1').get();
 const originalReserve=db.prepare('SELECT * FROM capital_reservation_v1').get();
 db.exec("CREATE TRIGGER corrupt_receipt_on_retention AFTER UPDATE OF state ON capital_reservation_v1 BEGIN UPDATE execution_terminal_evidence_v1 SET evidence_hash='"+'f'.repeat(64)+"' WHERE account_scope=NEW.account_scope AND intent_id=NEW.intent_id; END");
 const result=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(result.status,'UNKNOWN');assert.equal(result.capitalReleaseAuthorized,false);assert.equal(result.retryAuthorized,false);
 assert.deepEqual(db.prepare('SELECT * FROM execution_intent_v1').get(),originalIntent);
 assert.deepEqual(db.prepare('SELECT * FROM capital_reservation_v1').get(),originalReserve);
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),0);
}));
test('terminal receipt deletion during reservation retention rolls back new terminal evidence',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 db.exec('CREATE TRIGGER delete_receipt_on_retention AFTER UPDATE OF state ON capital_reservation_v1 BEGIN DELETE FROM execution_terminal_evidence_v1 WHERE account_scope=NEW.account_scope AND intent_id=NEW.intent_id; END');
 const result=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(result.status,'UNKNOWN');assert.equal(result.accountFlatCertified,false);
 assert.equal(db.prepare('SELECT state FROM execution_intent_v1').pluck().get(),'CLAIMED_UNRESOLVED');
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
 assert.equal(db.prepare('SELECT amount_paise FROM capital_reservation_v1').pluck().get(),10000);
 assert.equal(db.prepare('SELECT COUNT(*) FROM execution_terminal_evidence_v1').pluck().get(),0);
}));
test('terminal replay cannot mutate the existing receipt during retained-capital update',()=>withDb(async db=>{
 const p=fixture();p.getOrderDetails=async()=>({...base,status:'CANCELLED',pending_quantity:0});
 assert.equal((await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1)).status,'RECORDED');
 const originalReceipt=db.prepare('SELECT * FROM execution_terminal_evidence_v1').get();
 const originalIntent=db.prepare('SELECT * FROM execution_intent_v1').get();
 const originalReserve=db.prepare('SELECT * FROM capital_reservation_v1').get();
 db.exec("CREATE TRIGGER corrupt_replay_receipt AFTER UPDATE OF state ON capital_reservation_v1 BEGIN UPDATE execution_terminal_evidence_v1 SET evidence_hash='"+'f'.repeat(64)+"' WHERE account_scope=NEW.account_scope AND intent_id=NEW.intent_id; END");
 const result=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+2);
 assert.equal(result.status,'UNKNOWN');assert.equal(result.capitalReleaseAuthorized,false);assert.equal(result.retryAuthorized,false);
 assert.deepEqual(db.prepare('SELECT * FROM execution_terminal_evidence_v1').get(),originalReceipt);
 assert.deepEqual(db.prepare('SELECT * FROM execution_intent_v1').get(),originalIntent);
 assert.deepEqual(db.prepare('SELECT * FROM capital_reservation_v1').get(),originalReserve);
}));

test('mixed native epoch and account snapshot prevents order discovery',()=>withDb(async db=>{
 const p=fixture();let epoch=2,calls=0;
 p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveConnectionStatus=()=>{epoch++;return {isConnected:true,userId:'account-a'};};
 p.getOrderBook=async()=>{calls++;return [base];};
 const r=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(r.status,'DENIED');assert.equal(calls,0);assert.equal(r.retryAuthorized,false);
 assert.equal(db.prepare('SELECT state FROM capital_reservation_v1').pluck().get(),'HELD');
}));
test('mixed native identity after broker evidence read prevents recovery write',()=>withDb(async db=>{
 const p=fixture();let epoch=2,rotate=false;
 p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveConnectionStatus=()=>{if(rotate)epoch++;return {isConnected:true,userId:'account-a'};};
 p.getOrderTrades=async()=>{rotate=true;return [trade];};
 const r=await reconcileOwnerPreparedOrder(db,principal,p,intent.intentId,()=>now+1);
 assert.equal(r.status,'DENIED');assert.equal(r.capitalReleaseAuthorized,false);
 assert.equal(db.prepare('SELECT broker_order_id FROM execution_intent_v1').pluck().get(),null);
}));
