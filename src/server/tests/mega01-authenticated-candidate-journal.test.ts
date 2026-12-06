import {inspectNativeReceiptRecovery} from '../release/nativeCandidateEvidenceReceipt.js';
import {greekBatchSigningBytes} from '../release/signedGreekEvidence.js';
import {generateKeyPairSync,sign} from 'node:crypto';
import {recordSignedEquityObservation,equityObservationSigningBytes} from '../release/signedEquityObservation.js';
import {prepareFromNativeCandidateReads,type NativeCandidatePreparationProvider,type NativeCandidatePreparationInput} from '../release/nativeCandidatePreparationCoordinator.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initAuthenticatedCandidateJournal,prepareAuthenticatedCandidate,type AuthenticatedCandidateInput} from '../release/authenticatedCandidateJournal.js';
import {readServerPreparationPolicy} from '../release/serverPreparationPolicy.js';
import {verifyExactListedOption,type ListedOptionRequest} from '../release/exactListedOptionEvidence.js';
import {buildBoundBrokerEntryEvidence} from '../release/boundBrokerEntryEvidence.js';
import {observeDurableDrawdown} from '../release/durableDrawdownLedger.js';
import type {GreekMark} from '../release/portfolioGreekEvidence.js';

const now=Date.parse('2026-11-24T05:00:00Z');
const principal={userId:'owner-a',sessionVersion:2};
const connection={isConnected:true,userId:'account-a',authEpoch:3};
const mapping=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'},{ownerId:'owner-b',accountId:'account-b'}]);
const limits={netDelta:100,netGamma:1,netTheta:1000,netVega:1000,grossDelta:100,grossGamma:1,grossTheta:1000,grossVega:1000};
const policy={accountId:'account-a',policyVersion:'test-v1',maxFeesPaise:1000,maxDailyLossPaise:100000,limits:{NIFTY:limits}};
const rawPolicy=JSON.stringify([policy]);
function candidate():AuthenticatedCandidateInput{
 const identity={accountId:'account-a',authEpoch:3,instrumentKey:'NSE_FO|1234',quantity:65,product:'D' as const};
 const request:ListedOptionRequest={identity,underlying:'NIFTY',optionType:'CE',strike:25000,expiry:'2026-12-31'};
 const listing=verifyExactListedOption(request,[{instrument_key:identity.instrumentKey,segment:'NSE_FO',underlying_key:'NSE_INDEX|Nifty 50',
  underlying_symbol:'NIFTY',instrument_type:'CE',expiry:request.expiry,strike_price:25000,lot_size:65,tick_size:5,trading_symbol:'NIFTY FIXTURE CE'}],now,now+1);
 const broker=buildBoundBrokerEntryEvidence(identity,{status:'success',data:{equity:{available_margin:290000,used_margin:10000}}},
  {status:'success',data:{final_margin:1500}},{status:'success',data:[]},now,now+1);
 assert.ok(listing);assert.ok(broker);
 const mark:GreekMark={instrumentKey:identity.instrumentKey,underlying:'NIFTY',observedAt:now,sessionEpoch:'3',
  convention:'PER_UNIT_PER_POINT_PER_DAY_PER_IV_POINT',delta:.5,gamma:.001,theta:-1,vega:2};
 return {intentId:'intent-a',tag:'tag-a',listing,risk:{broker,expected:identity,sessionEpoch:'3',currentMarks:[],candidateMark:mark,limitPricePaise:5000}};
}
function init(db:Database.Database){
 db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER)');
 db.prepare('INSERT INTO users VALUES(?,?,?)').run('owner-a',1,2);
 db.prepare('INSERT INTO users VALUES(?,?,?)').run('owner-b',1,2);
 initAuthenticatedCandidateJournal(db);
 observeDurableDrawdown(db,{accountScope:'account-a',equityPaise:30000000,observedAt:now},now);
}
function env(fn:()=>void){
 const a=process.env.BROKER_PREPARATION_OWNER_MAP,b=process.env.BROKER_PREPARATION_RISK_POLICY;
 try{process.env.BROKER_PREPARATION_OWNER_MAP=mapping;process.env.BROKER_PREPARATION_RISK_POLICY=rawPolicy;fn();}
 finally{
  if(a===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=a;
  if(b===undefined)delete process.env.BROKER_PREPARATION_RISK_POLICY;else process.env.BROKER_PREPARATION_RISK_POLICY=b;
 }
}
const tables=['execution_intent_v1','capital_reservation_v1','candidate_preparation_v1'] as const;
const counts=(db:Database.Database)=>tables.map(t=>(db.prepare('SELECT COUNT(*) AS n FROM '+t).get() as {n:number}).n);
test('server policy is explicit, account scoped, unique and rejects malformed ceilings',()=>{
 assert.equal(readServerPreparationPolicy(rawPolicy,'account-a')?.maxFeesPaise,1000);
 assert.equal(readServerPreparationPolicy(rawPolicy,'account-b'),null);
 for(const invalid of [undefined,'{}','[]','bad',JSON.stringify([policy,policy]),JSON.stringify([{...policy,maxFeesPaise:-1}]),
  JSON.stringify([{...policy,maxDailyLossPaise:1.5}]),JSON.stringify([{...policy,limits:{NIFTY:{...limits,grossDelta:0}}}]),
  JSON.stringify([{...policy,limits:{UNKNOWN:limits}}])])
  assert.equal(readServerPreparationPolicy(invalid,'account-a'),null);
});
test('joined adapter rolls back all three rows on injected receipt failure and blocks invalid authorization or risk',()=>env(()=>{
 const db=new Database(':memory:');
 try{
  init(db);const x=candidate();
  const run=(v:AuthenticatedCandidateInput=x)=>prepareAuthenticatedCandidate(db,principal,connection,v,now+1);
  assert.equal(prepareAuthenticatedCandidate(db,{...principal,sessionVersion:1},connection,x,now+1).reason,'ACTIVE_OWNER_BINDING_REQUIRED');
  assert.equal(prepareAuthenticatedCandidate(db,principal,{...connection,userId:'account-b'},x,now+1).status,'DENIED');
  delete process.env.BROKER_PREPARATION_RISK_POLICY;
  assert.equal(run().reason,'SERVER_RISK_POLICY_REQUIRED');
  process.env.BROKER_PREPARATION_RISK_POLICY=rawPolicy;
  assert.equal(run({...x,risk:{...x.risk,limitPricePaise:5001}}).status,'DENIED');
  assert.equal(run({...x,risk:{...x.risk,candidateMark:{...x.risk.candidateMark,delta:NaN}}}).status,'DENIED');
  db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON candidate_preparation_v1 BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
  assert.equal(run().status,'DENIED');assert.deepEqual(counts(db),[0,0,0]);
  db.exec('DROP TRIGGER reject_receipt');
  const r=run();assert.equal(r.status,'PREPARED');assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);
  assert.deepEqual(counts(db),[1,1,1]);
  const receipt=db.prepare('SELECT limit_paise,fee_paise,reserved_paise,policy_hash FROM candidate_preparation_v1').get() as
   {limit_paise:number;fee_paise:number;reserved_paise:number;policy_hash:string};
  assert.equal(receipt.limit_paise,5000);assert.equal(receipt.fee_paise,1000);assert.equal(receipt.reserved_paise,326000);
  assert.match(receipt.policy_hash,/^[a-f0-9]{64}$/);
  assert.equal(run().status,'REPLAY');
  assert.equal(run({...x,risk:{...x.risk,limitPricePaise:5005}}).reason,'IMMUTABLE_CANDIDATE_CONFLICT');
  process.env.BROKER_PREPARATION_RISK_POLICY=JSON.stringify([{...policy,limits:{NIFTY:{...limits,grossDelta:99}}}]);
  assert.equal(run().reason,'IMMUTABLE_CANDIDATE_CONFLICT');
  process.env.BROKER_PREPARATION_RISK_POLICY=rawPolicy;
  assert.equal(run({...x,intentId:'intent-b',tag:'tag-b'}).reason,'ACCOUNT_PREPARATION_REVIEW_REQUIRED');
  assert.deepEqual(counts(db),[1,1,1]);
 }finally{db.close();}
}));
test('restart and independent connections retain receipt and enforce account preparation quarantine',()=>env(()=>{
 const dir=mkdtempSync(join(tmpdir(),'candidate-journal-')),path=join(dir,'test.sqlite');
 const first=new Database(path);let second:Database.Database|undefined;
 try{
  init(first);const x=candidate();
  assert.equal(prepareAuthenticatedCandidate(first,principal,connection,x,now+1).status,'PREPARED');
  first.close();second=new Database(path);
  assert.equal(prepareAuthenticatedCandidate(second,principal,connection,x,now+1).status,'REPLAY');
  assert.equal(prepareAuthenticatedCandidate(second,principal,connection,{...x,intentId:'new',tag:'new'},now+1).status,'DENIED');
  second.prepare('UPDATE users SET session_version=3 WHERE id=?').run('owner-a');
  assert.equal(prepareAuthenticatedCandidate(second,principal,connection,x,now+1).status,'DENIED');
  assert.equal(prepareAuthenticatedCandidate(second,{...principal,sessionVersion:3},connection,x,now+1).reason,'IMMUTABLE_CANDIDATE_CONFLICT');
  assert.deepEqual(counts(second),[1,1,1]);
 }finally{if(first.open)first.close();if(second?.open)second.close();rmSync(dir,{recursive:true,force:true});}
}));
test('fresh durable drawdown state is required for candidate preparation',()=>env(()=>{
 const db=new Database(':memory:');
 try{init(db);
  observeDurableDrawdown(db,{accountScope:'account-a',equityPaise:24000000,observedAt:now+1},now+1);
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).reason,'DRAWDOWN_EVIDENCE_BLOCKED');
  assert.deepEqual(counts(db),[0,0,0]);
 }finally{db.close();}
}));

test('candidate receipt trigger cannot revoke authenticated session and still commit preparation',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);
  db.exec("CREATE TRIGGER revoke_candidate AFTER INSERT ON candidate_preparation_v1 BEGIN UPDATE users SET session_version=3 WHERE id=NEW.owner_id; END");
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'DENIED');
  assert.deepEqual(counts(db),[0,0,0]);assert.equal(db.prepare("SELECT session_version FROM users WHERE id='owner-a'").pluck().get(),2);
 }finally{db.close();}
}));
test('candidate receipt trigger cannot change durable drawdown baseline',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);
  db.exec("CREATE TRIGGER halt_candidate AFTER INSERT ON candidate_preparation_v1 BEGIN UPDATE account_drawdown_v1 SET halted=1 WHERE account_scope=NEW.account_scope; END");
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'DENIED');
  assert.deepEqual(counts(db),[0,0,0]);assert.equal(db.prepare("SELECT halted FROM account_drawdown_v1 WHERE account_scope='account-a'").pluck().get(),0);
 }finally{db.close();}
}));
test('candidate receipt trigger cannot change valid intent observation timestamp',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);
  db.exec("CREATE TRIGGER advance_intent AFTER INSERT ON candidate_preparation_v1 BEGIN UPDATE execution_intent_v1 SET observed_at=observed_at+1 WHERE intent_id=NEW.intent_id; END");
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+2).status,'DENIED');
  assert.deepEqual(counts(db),[0,0,0]);
 }finally{db.close();}
}));
test('candidate receipt trigger cannot change paired reservation state to unknown',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);
  db.exec("CREATE TRIGGER unknown_reservation AFTER INSERT ON candidate_preparation_v1 BEGIN UPDATE capital_reservation_v1 SET state='UNKNOWN' WHERE intent_id=NEW.intent_id; END");
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'DENIED');
  assert.deepEqual(counts(db),[0,0,0]);
 }finally{db.close();}
}));
test('session change during underlying intent insert rolls back entire preparation',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);
  db.exec("CREATE TRIGGER revoke_intent AFTER INSERT ON execution_intent_v1 BEGIN UPDATE users SET is_active=0 WHERE id=NEW.owner_id; END");
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'DENIED');
  assert.deepEqual(counts(db),[0,0,0]);assert.equal(db.prepare("SELECT is_active FROM users WHERE id='owner-a'").pluck().get(),1);
 }finally{db.close();}
}));
test('candidate replay preserves exact journal and remains nonauthorizing',()=>env(()=>{
 const db=new Database(':memory:');try{init(db);const x=candidate();
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,x,now+1).status,'PREPARED');
  const before=tables.map(t=>db.prepare('SELECT * FROM '+t).all());
  const r=prepareAuthenticatedCandidate(db,principal,connection,x,now+1);
  assert.equal(r.status,'REPLAY');assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);
  assert.deepEqual(tables.map(t=>db.prepare('SELECT * FROM '+t).all()),before);
 }finally{db.close();}
}));

async function nativeFixture(fn:(db:Database.Database,provider:NativeCandidatePreparationProvider,input:NativeCandidatePreparationInput)=>Promise<void>){
 const db=new Database(':memory:');const a=process.env.BROKER_PREPARATION_OWNER_MAP,b=process.env.BROKER_PREPARATION_RISK_POLICY,k=process.env.BROKER_EQUITY_ISSUER_KEYS,g=process.env.BROKER_GREEK_ISSUER_KEYS;
 try{
  process.env.BROKER_PREPARATION_OWNER_MAP=mapping;process.env.BROKER_PREPARATION_RISK_POLICY=rawPolicy;
  init(db);
  // Replace only the test fixture's synthetic baseline with a signed fixture.
  db.exec("DELETE FROM account_drawdown_v1 WHERE account_scope='account-a'");
  const keys=generateKeyPairSync('ed25519');
  process.env.BROKER_EQUITY_ISSUER_KEYS=JSON.stringify([{accountId:'account-a',issuerId:'test-issuer',publicKeyPem:keys.publicKey.export({type:'spki',format:'pem'})}]);
  const equity={accountId:'account-a',ownerId:'owner-a',issuerId:'test-issuer',sequence:1,observedAt:now,adjustedEquityPaise:30000000,basis:'FLOW_ADJUSTED_EQUITY_PAISE_V1' as const};
  assert.equal(recordSignedEquityObservation(db,principal,connection,{...equity,signature:sign(null,equityObservationSigningBytes(equity),keys.privateKey).toString('base64url')},now).status,'RECORDED');
  const x=candidate();
  const greekKeys=generateKeyPairSync('ed25519');
  process.env.BROKER_GREEK_ISSUER_KEYS=JSON.stringify([{accountId:'account-a',issuerId:'test-greek',publicKeyPem:greekKeys.publicKey.export({type:'spki',format:'pem'})}]);
  const greek={accountId:'account-a',ownerId:'owner-a',authEpoch:3,sessionVersion:2,issuerId:'test-greek',observedAt:now,
   convention:'PER_UNIT_PER_POINT_PER_DAY_PER_IV_POINT' as const,marks:[x.risk.candidateMark]};
  const greekBatch={...greek,signature:sign(null,greekBatchSigningBytes(greek),greekKeys.privateKey).toString('base64url')};
  const provider:NativeCandidatePreparationProvider={getLiveConnectionStatus:()=>({isConnected:true,userId:'account-a'}),getBrokerAuthEpoch:()=>3,
   getExactListedOptionEvidence:async r=>{assert.deepEqual(r,x.listing.request);return x.listing},
   getBoundBrokerEntryEvidence:async i=>{assert.deepEqual(i,x.risk.expected);return x.risk.broker}};
  const input:NativeCandidatePreparationInput={intentId:x.intentId,tag:x.tag,instrumentKey:x.risk.expected.instrumentKey,quantity:65,product:'D',
   underlying:'NIFTY',optionType:'CE',strike:25000,expiry:'2026-12-31',limitPricePaise:5000,greekBatch};
  await fn(db,provider,input);
 }finally{db.close();if(a===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=a;
  if(b===undefined)delete process.env.BROKER_PREPARATION_RISK_POLICY;else process.env.BROKER_PREPARATION_RISK_POLICY=b;
  if(k===undefined)delete process.env.BROKER_EQUITY_ISSUER_KEYS;else process.env.BROKER_EQUITY_ISSUER_KEYS=k;
  if(g===undefined)delete process.env.BROKER_GREEK_ISSUER_KEYS;else process.env.BROKER_GREEK_ISSUER_KEYS=g;}
}
const nativeClock=()=>{let n=0;return ()=>now+Math.min(n++,1)};
test('native coordinator obtains pinned broker reads and records non-dispatch candidate atomically',()=>nativeFixture(async(db,p,x)=>{
 const r=await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock());
 assert.equal(r.status,'PREPARED');assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);assert.deepEqual(counts(db),[1,1,1]);
 const before=tables.map(t=>db.prepare('SELECT * FROM '+t).all());
 const evidenceBefore=db.prepare('SELECT * FROM native_candidate_evidence_v1').all();assert.equal(evidenceBefore.length,1);
 // A repeated call must not reset time before the durable intent was created.
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 const retryAt=now+2;
 const retryClock=()=>{let n=0;return ()=>retryAt+Math.min(n++,1)};
 // Native evidence from the earlier call cannot be reused as a fresh read.
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,retryClock())).reason,'NATIVE_PREPARATION_EVIDENCE_UNAVAILABLE');
 const c=candidate();
 p.getExactListedOptionEvidence=async r=>{assert.deepEqual(r,c.listing.request);return {...c.listing,observedAt:retryAt}};
 p.getBoundBrokerEntryEvidence=async i=>{assert.deepEqual(i,c.risk.expected);return {...c.risk.broker,observedAt:retryAt,receivedAt:retryAt+1,snapshot:{...c.risk.broker.snapshot,checkedAt:new Date(retryAt).toISOString()}}};
 const replay=await prepareFromNativeCandidateReads(db,principal,p,x,retryClock());
 assert.equal(replay.status,'REPLAY',replay.reason);
 assert.equal(replay.orderAuthorized,false);assert.equal(replay.capitalReleaseAuthorized,false);
 assert.deepEqual(tables.map(t=>db.prepare('SELECT * FROM '+t).all()),before);
 assert.deepEqual(db.prepare('SELECT * FROM native_candidate_evidence_v1').all(),evidenceBefore);
}));
test('native coordinator rejects wrong session before provider evidence reads',()=>nativeFixture(async(db,p,x)=>{
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};p.getExactListedOptionEvidence=async()=>{calls++;return null};
 assert.equal((await prepareFromNativeCandidateReads(db,{...principal,sessionVersion:1},p,x,nativeClock())).status,'DENIED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator rejects missing and mismatched contract evidence',()=>nativeFixture(async(db,p,x)=>{
 p.getExactListedOptionEvidence=async()=>null;
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 const c=candidate();p.getExactListedOptionEvidence=async()=>({...c.listing,request:{...c.listing.request,strike:26000}});
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).reason,'NATIVE_LISTING_REQUEST_MISMATCH');
 assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator fences session rotation during asynchronous reads',()=>nativeFixture(async(db,p,x)=>{
 let epoch=3;p.getBrokerAuthEpoch=()=>epoch;
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>{epoch=4;return c.risk.broker};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator fences revoked platform session and changed deployment policy',()=>nativeFixture(async(db,p,x)=>{
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>{db.exec("UPDATE users SET session_version=3 WHERE id='owner-a'");return c.risk.broker};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 db.exec("UPDATE users SET session_version=2 WHERE id='owner-a'");
 p.getBoundBrokerEntryEvidence=async()=>{process.env.BROKER_PREPARATION_RISK_POLICY=JSON.stringify([{...policy,maxFeesPaise:2000}]);return c.risk.broker};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator rejects old native data and excessive read duration',()=>nativeFixture(async(db,p,x)=>{
 let n=0;assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,()=>now+16000*n++)).status,'DENIED');
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>({...c.risk.broker,observedAt:now-1});
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator rejects account journal changes during native read',()=>nativeFixture(async(db,p,x)=>{
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>{
  assert.equal(prepareAuthenticatedCandidate(db,principal,connection,c,now+1).status,'PREPARED');return c.risk.broker;
 };
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).reason,'NATIVE_PREPARATION_BINDING_CHANGED');
 assert.deepEqual(counts(db),[1,1,1]);
}));

test('native candidate rejects unsigned baseline before any broker evidence read',()=>nativeFixture(async(db,p,x)=>{
 db.exec("DELETE FROM signed_equity_checkpoint_v1");
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};p.getExactListedOptionEvidence=async()=>{calls++;return null};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[0,0,0]);
}));
test('native candidate rejects mismatched signed checkpoint and drawdown',()=>nativeFixture(async(db,p,x)=>{
 db.exec("UPDATE account_drawdown_v1 SET equity_paise=29999999");
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.deepEqual(counts(db),[0,0,0]);
}));
test('native candidate rejects issuer trust removed during broker reads',()=>nativeFixture(async(db,p,x)=>{
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>{delete process.env.BROKER_EQUITY_ISSUER_KEYS;return c.risk.broker};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.deepEqual(counts(db),[0,0,0]);
}));
test('native candidate rolls back all three journal writes if receipt trigger corrupts signed checkpoint',()=>nativeFixture(async(db,p,x)=>{
 db.exec("CREATE TRIGGER corrupt_signed AFTER INSERT ON candidate_preparation_v1 BEGIN UPDATE signed_equity_checkpoint_v1 SET signature='invalid'; END");
 const before=db.prepare("SELECT signature FROM signed_equity_checkpoint_v1").pluck().get();
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.deepEqual(counts(db),[0,0,0]);
 assert.equal(db.prepare("SELECT signature FROM signed_equity_checkpoint_v1").pluck().get(),before);
}));
test('native candidate rejects stale signed equity without refreshing local drawdown alone',()=>nativeFixture(async(db,p,x)=>{
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,()=>now+15001)).status,'DENIED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[0,0,0]);
}));

test('native coordinator rejects tampered Greek batch before broker reads',()=>nativeFixture(async(db,p,x)=>{
 const tampered={...x,greekBatch:{...x.greekBatch,marks:x.greekBatch.marks.map(m=>({...m,delta:.1}))}};
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};p.getExactListedOptionEvidence=async()=>{calls++;return null};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,tampered,nativeClock())).reason,'SIGNED_GREEK_EVIDENCE_REQUIRED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator requires Greeks for every broker-reported active contract',()=>nativeFixture(async(db,p,x)=>{
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>({...c.risk.broker,reportedOptionPositions:[{instrumentKey:'NSE_FO|999',product:'D',netQuantity:65}]});
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).reason,'SIGNED_GREEK_EVIDENCE_CHANGED_OR_INCOMPLETE');
 assert.deepEqual(counts(db),[0,0,0]);
}));
test('native coordinator rejects Greek issuer trust revoked during broker reads',()=>nativeFixture(async(db,p,x)=>{
 const c=candidate();p.getBoundBrokerEntryEvidence=async()=>{delete process.env.BROKER_GREEK_ISSUER_KEYS;return c.risk.broker};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).reason,'SIGNED_GREEK_EVIDENCE_CHANGED_OR_INCOMPLETE');
 assert.deepEqual(counts(db),[0,0,0]);
}));

test('native evidence receipt stores exact local fingerprints and candidate binding without dispatch',()=>nativeFixture(async(db,p,x)=>{
 const result=await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock());assert.equal(result.status,'PREPARED');
 const row=db.prepare('SELECT * FROM native_candidate_evidence_v1').get() as Record<string,unknown>;
 assert.equal(row.intent_id,x.intentId);assert.equal(row.owner_id,principal.userId);assert.equal(row.auth_epoch,3);assert.equal(row.session_version,2);
 for(const k of ['candidate_hash','equity_hash','greek_hash','receipt_hash'])assert.match(String(row[k]),/^[a-f0-9]{64}$/);
 assert.equal(result.orderAuthorized,false);assert.equal(result.capitalReleaseAuthorized,false);
}));
test('native coordinator denies a legacy candidate without backfilling its evidence receipt',()=>nativeFixture(async(db,p,x)=>{
 assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'PREPARED');
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};p.getExactListedOptionEvidence=async()=>{calls++;return null};
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[1,1,1]);assert.equal(db.prepare('SELECT COUNT(*) FROM native_candidate_evidence_v1').pluck().get(),0);
}));
test('native receipt failure rolls back all local preparation records',()=>nativeFixture(async(db,p,x)=>{
 db.exec("CREATE TRIGGER reject_native_receipt BEFORE INSERT ON native_candidate_evidence_v1 BEGIN SELECT RAISE(ABORT,'receipt fault'); END");
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.deepEqual(counts(db),[0,0,0]);assert.equal(db.prepare('SELECT COUNT(*) FROM native_candidate_evidence_v1').pluck().get(),0);
}));
test('native receipt trigger cannot mutate the paired reservation',()=>nativeFixture(async(db,p,x)=>{
 db.exec("CREATE TRIGGER native_receipt_side_effect AFTER INSERT ON native_candidate_evidence_v1 BEGIN UPDATE capital_reservation_v1 SET state='UNKNOWN' WHERE account_scope=NEW.account_scope; END");
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'DENIED');
 assert.deepEqual(counts(db),[0,0,0]);assert.equal(db.prepare('SELECT COUNT(*) FROM native_candidate_evidence_v1').pluck().get(),0);
}));
test('native receipt corruption and candidate drift deny future preparation reads',()=>nativeFixture(async(db,p,x)=>{
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'PREPARED');
 const original=db.prepare('SELECT greek_hash FROM native_candidate_evidence_v1').pluck().get();
 let calls=0;p.getBoundBrokerEntryEvidence=async()=>{calls++;return null};p.getExactListedOptionEvidence=async()=>{calls++;return null};
 db.prepare('UPDATE native_candidate_evidence_v1 SET greek_hash=?').run('a'.repeat(64));
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,()=>now+2)).status,'DENIED');
 db.prepare('UPDATE native_candidate_evidence_v1 SET greek_hash=?').run(original);
 db.exec('UPDATE candidate_preparation_v1 SET strike=strike+1');
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,()=>now+2)).status,'DENIED');
 assert.equal(calls,0);assert.deepEqual(counts(db),[1,1,1]);
}));

test('native receipt recovery reports empty, matching and corrupt evidence without raw identifiers',()=>nativeFixture(async(db,p,x)=>{
 const inspect=()=>inspectNativeReceiptRecovery(db,'account-a',principal.userId,now+1);
 assert.equal(inspect().status,'EMPTY');
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'PREPARED');
 assert.deepEqual(inspect(),{status:'LOCAL_RECEIPT_MATCHED',orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false});
 db.exec("UPDATE native_candidate_evidence_v1 SET greek_hash='bad'");
 assert.equal(inspect().status,'REVIEW_REQUIRED');
}));
test('native receipt recovery distinguishes legacy and cross-owner evidence',()=>nativeFixture(async(db,p,x)=>{
 assert.equal(prepareAuthenticatedCandidate(db,principal,connection,candidate(),now+1).status,'PREPARED');
 assert.equal(inspectNativeReceiptRecovery(db,'account-a',principal.userId,now+1).status,'LEGACY_RECEIPT_MISSING');
 assert.equal(inspectNativeReceiptRecovery(db,'account-a','different-owner',now+1).status,'UNKNOWN');
}));
test('native receipt recovery reports orphan receipt without granting authority',()=>nativeFixture(async(db,p,x)=>{
 assert.equal((await prepareFromNativeCandidateReads(db,principal,p,x,nativeClock())).status,'PREPARED');
 db.exec('DELETE FROM candidate_preparation_v1');
 assert.equal(inspectNativeReceiptRecovery(db,'account-a',principal.userId,now+1).status,'REVIEW_REQUIRED');
}));
