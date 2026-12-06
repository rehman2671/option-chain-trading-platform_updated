import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {generateKeyPairSync,sign} from 'node:crypto';
import {initDurableDrawdownLedger,observeDurableDrawdown,readDurableDrawdown} from '../release/durableDrawdownLedger.js';
import {recordSignedEquityObservation,equityObservationSigningBytes,type SignedEquityObservation} from '../release/signedEquityObservation.js';
const now=Date.parse('2026-12-06T12:00:00Z'),principal={userId:'owner-a',sessionVersion:2},connection={isConnected:true,userId:'account-a',authEpoch:3};
function fixture(fn:(db:Database.Database,make:(sequence:number,equity:number,time:number)=>SignedEquityObservation)=>void){
 const db=new Database(':memory:'),keys=generateKeyPairSync('ed25519'),a=process.env.BROKER_PREPARATION_OWNER_MAP,b=process.env.BROKER_EQUITY_ISSUER_KEYS;
 try{
  process.env.BROKER_PREPARATION_OWNER_MAP=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'}]);
  process.env.BROKER_EQUITY_ISSUER_KEYS=JSON.stringify([{accountId:'account-a',issuerId:'fixture-issuer',publicKeyPem:keys.publicKey.export({type:'spki',format:'pem'})}]);
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER); INSERT INTO users VALUES('owner-a',1,2)");
  initDurableDrawdownLedger(db);
  fn(db,(sequence,adjustedEquityPaise,observedAt)=>{
   const x={accountId:'account-a',ownerId:'owner-a',issuerId:'fixture-issuer',sequence,adjustedEquityPaise,observedAt,basis:'FLOW_ADJUSTED_EQUITY_PAISE_V1' as const};
   return {...x,signature:sign(null,equityObservationSigningBytes(x),keys.privateKey).toString('base64url')};
  });
 }finally{db.close();if(a===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=a;
 if(b===undefined)delete process.env.BROKER_EQUITY_ISSUER_KEYS;else process.env.BROKER_EQUITY_ISSUER_KEYS=b;}
}
const run=(db:Database.Database,x:SignedEquityObservation,t=now)=>recordSignedEquityObservation(db,principal,connection,x,t);
test('signed equity intake records exact attested value without authorizing order or certifying NAV',()=>fixture((db,make)=>{
 const r=run(db,make(1,100000,now));assert.equal(r.status,'RECORDED');assert.equal(r.orderAuthorized,false);assert.equal(r.externalNavIndependentlyVerified,false);
 assert.equal(readDurableDrawdown(db,'account-a',now).equityPaise,100000);
}));
test('signed equity intake denies forged value, missing trust and wrong account',()=>fixture((db,make)=>{
 const x=make(1,100000,now);assert.equal(run(db,{...x,adjustedEquityPaise:200000}).status,'DENIED');
 assert.equal(run(db,{...x,accountId:'other'}).status,'DENIED');
 delete process.env.BROKER_EQUITY_ISSUER_KEYS;assert.equal(run(db,x).status,'DENIED');
 assert.equal(readDurableDrawdown(db,'account-a',now).status,'UNKNOWN');
}));
test('signed equity sequence replay is immutable and gaps or stale times deny',()=>fixture((db,make)=>{
 const x=make(1,100000,now);assert.equal(run(db,x).status,'RECORDED');assert.equal(run(db,x).status,'REPLAY');
 assert.equal(run(db,make(1,100001,now)).status,'DENIED');
 assert.equal(run(db,make(3,100001,now+1),now+1).status,'DENIED');
 assert.equal(run(db,make(2,100001,now),now+1).status,'DENIED');
 assert.equal(run(db,make(2,100001,now+1),now+15002).status,'DENIED');
 assert.equal(run(db,make(2,100001,now+1),now+1).status,'RECORDED');
}));
test('signed observations preserve critical halt after equity recovery',()=>fixture((db,make)=>{
 assert.equal(run(db,make(1,100000,now)).status,'RECORDED');
 assert.equal(run(db,make(2,85000,now+1),now+1).status,'RECORDED');
 assert.equal(readDurableDrawdown(db,'account-a',now+1).halted,true);
 assert.equal(run(db,make(3,120000,now+2),now+2).status,'RECORDED');
 assert.equal(readDurableDrawdown(db,'account-a',now+2).halted,true);
}));
test('existing unsigned drawdown cannot silently become signed baseline',()=>fixture((db,make)=>{
 observeDurableDrawdown(db,{accountScope:'account-a',equityPaise:100000,observedAt:now},now);
 assert.equal(run(db,make(1,120000,now+1),now+1).status,'DENIED');
 assert.equal(readDurableDrawdown(db,'account-a',now+1).equityPaise,100000);
}));
test('signed checkpoint rejects changed underlying drawdown and corrupt signature',()=>fixture((db,make)=>{
 assert.equal(run(db,make(1,100000,now)).status,'RECORDED');
 db.exec("UPDATE account_drawdown_v1 SET equity_paise=99999");
 assert.equal(run(db,make(2,110000,now+1),now+1).status,'DENIED');
 db.exec("UPDATE account_drawdown_v1 SET equity_paise=100000; UPDATE signed_equity_checkpoint_v1 SET signature='bad'");
 assert.equal(run(db,make(2,110000,now+1),now+1).status,'DENIED');
}));
test('signed checkpoint write failure and session revocation roll back drawdown and receipt',()=>fixture((db,make)=>{
 assert.equal(run(db,make(1,100000,now)).status,'RECORDED');
 db.exec("CREATE TRIGGER revoke_equity AFTER UPDATE ON signed_equity_checkpoint_v1 BEGIN UPDATE users SET session_version=3; END");
 assert.equal(run(db,make(2,110000,now+1),now+1).status,'DENIED');
 assert.equal(readDurableDrawdown(db,'account-a',now+1).equityPaise,100000);
 assert.equal(db.prepare('SELECT sequence FROM signed_equity_checkpoint_v1').pluck().get(),1);
 assert.equal(db.prepare('SELECT session_version FROM users').pluck().get(),2);
}));
test('key replacement cannot silently migrate signed equity history',()=>fixture((db,make)=>{
 assert.equal(run(db,make(1,100000,now)).status,'RECORDED');
 const keys=generateKeyPairSync('ed25519');
 process.env.BROKER_EQUITY_ISSUER_KEYS=JSON.stringify([{accountId:'account-a',issuerId:'fixture-issuer',publicKeyPem:keys.publicKey.export({type:'spki',format:'pem'})}]);
 const x=make(2,110000,now+1);x.signature=sign(null,equityObservationSigningBytes(x),keys.privateKey).toString('base64url');
 assert.equal(run(db,x,now+1).status,'DENIED');
}));
