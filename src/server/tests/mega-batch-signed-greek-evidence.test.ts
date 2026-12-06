import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {greekBatchSigningBytes,verifySignedGreekBatch,type SignedGreekBatch} from '../release/signedGreekEvidence.js';
const now=Date.parse('2026-12-06T12:00:00Z');
const binding={ownerId:'owner-a',accountId:'account-a',authEpoch:3,verifiedAt:now};
function fixture(){
 const keys=generateKeyPairSync('ed25519');
 const trust=JSON.stringify([{accountId:'account-a',issuerId:'issuer-a',publicKeyPem:keys.publicKey.export({type:'spki',format:'pem'})}]);
 const base:Omit<SignedGreekBatch,'signature'>={accountId:'account-a',ownerId:'owner-a',authEpoch:3,sessionVersion:2,issuerId:'issuer-a',
  observedAt:now,convention:'PER_UNIT_PER_POINT_PER_DAY_PER_IV_POINT',
  marks:[{instrumentKey:'NSE_FO|123',underlying:'NIFTY',delta:.5,gamma:.001,theta:-1,vega:2}]};
 const make=(patch:Partial<Omit<SignedGreekBatch,'signature'>>={}):SignedGreekBatch=>{
  const x={...base,...patch};return {...x,signature:sign(null,greekBatchSigningBytes(x),keys.privateKey).toString('base64url')};
 };
 const run=(x:SignedGreekBatch=make(),expected=['NSE_FO|123'],at=now,raw:unknown=trust)=>verifySignedGreekBatch(x,binding,2,expected,at,raw);
 return {make,run,base,trust};
}
test('signed Greek verifier authenticates exact normalized marks without authorizing orders or certifying external source',()=>{
 const {run}=fixture();const r=run();assert.ok(r);assert.equal(r.marks[0].observedAt,now);assert.equal(r.marks[0].sessionEpoch,'3');
 assert.equal(r.orderAuthorized,false);assert.equal(r.capitalReleaseAuthorized,false);assert.equal(r.externalSourceIndependentlyVerified,false);
 assert.match(r.fingerprint,/^[a-f0-9]{64}$/);
});
test('signed Greek verifier rejects tampered marks and wrong owner, account, epoch or platform session',()=>{
 const {make,run,base}=fixture();const x=make();assert.equal(run({...x,marks:[{...base.marks[0],delta:.6}]}),null);
 for(const patch of [{ownerId:'owner-b'},{accountId:'account-b'},{authEpoch:4},{sessionVersion:3},{issuerId:'issuer-b'}])assert.equal(run(make(patch)),null);
});
test('signed Greek verifier rejects missing, duplicate and surplus keys',()=>{
 const {make,run,base}=fixture();assert.equal(run(make(),['NSE_FO|123','NSE_FO|456']),null);
 assert.equal(run(make(),['NSE_FO|123','NSE_FO|123']),null);
 const extra={...base.marks[0],instrumentKey:'NSE_FO|456'};
 assert.equal(run(make({marks:[base.marks[0],extra]})),null);
 assert.ok(run(make({marks:[base.marks[0],extra]}),['NSE_FO|456','NSE_FO|123']));
});
test('signed Greek verifier rejects invalid units, source clocks and nonfinite values even when signed',()=>{
 const {make,run,base}=fixture();
 assert.equal(run(make(),['NSE_FO|123'],now+15001),null);assert.equal(run(make({observedAt:now+1})),null);
 assert.equal(run(make({marks:[{...base.marks[0],gamma:Infinity}]})),null);
 assert.equal(run(make({marks:[{...base.marks[0],delta:1.01}]})),null);
 assert.equal(run(make({marks:[{...base.marks[0],underlying:'SENSEX'}]})),null);
 assert.equal(run({...make(),convention:'UNKNOWN'} as unknown as SignedGreekBatch),null);
});
test('signed Greek verifier requires unique deployment-owned issuer mapping and rejects key replacement',()=>{
 const {make,run,trust}=fixture();
 assert.equal(run(make(),['NSE_FO|123'],now,''),null);
 const rows=JSON.parse(trust);assert.equal(run(make(),['NSE_FO|123'],now,JSON.stringify([...rows,...rows])),null);
 const newKeys=generateKeyPairSync('ed25519');rows[0].publicKeyPem=newKeys.publicKey.export({type:'spki',format:'pem'});
 assert.equal(run(make(),['NSE_FO|123'],now,JSON.stringify(rows)),null);
});
