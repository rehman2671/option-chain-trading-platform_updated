import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readOwnerRecoverySnapshot} from '../release/ownerRecoverySnapshot.js';
import type {VerifiedPrincipal} from '../release/serverBrokerOwnerBinding.js';
const mapping=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'}]);
const now=Date.parse('2026-12-07T05:00:00Z');
function fixture(){
 const state={principal:{userId:'owner-a',sessionVersion:2} as VerifiedPrincipal|null,epoch:3,account:'account-a',connected:true,mapping,now,reads:0,loads:0};
 const value={status:'REVIEW_REQUIRED',items:[],orderAuthorized:false,capitalReleaseAuthorized:false};
 const provider={getLiveConnectionStatus:()=>({isConnected:state.connected,userId:state.account}),getBrokerAuthEpoch:()=>state.epoch};
 const deps={principal:()=>state.principal,loadProvider:async()=>{state.loads++;return provider;},
  inspect:()=>{state.reads++;return value as typeof value|null;},mapping:()=>state.mapping,clock:()=>state.now};
 return {state,provider,deps,value};
}
test('stable recovery read returns only the existing local evidence response',async()=>{
 const {state,deps,value}=fixture();
 assert.deepEqual(await readOwnerRecoverySnapshot(deps),{status:200,value});
 assert.equal(state.loads,1);assert.equal(state.reads,1);
});
test('anonymous session cannot load provider or read journal',async()=>{
 const {state,deps}=fixture();state.principal=null;
 assert.equal((await readOwnerRecoverySnapshot(deps)).status,401);assert.equal(state.loads,0);assert.equal(state.reads,0);
});
test('owner replacement or session rotation during provider import denies journal access',async()=>{
 for(const replacement of [null,{userId:'owner-b',sessionVersion:2},{userId:'owner-a',sessionVersion:3}]){
  const {state,deps,provider}=fixture();
  deps.loadProvider=async()=>{state.principal=replacement;return provider;};
  assert.equal((await readOwnerRecoverySnapshot(deps)).status,401);assert.equal(state.reads,0);
 }
});
test('wrong mapping, disconnected provider and unstable native epoch cannot read recovery',async()=>{
 for(const mutation of ['mapping','disconnected','epoch'] as const){
  const {state,deps,provider}=fixture();
  if(mutation==='mapping')state.mapping='[]';
  if(mutation==='disconnected')state.connected=false;
  if(mutation==='epoch')provider.getBrokerAuthEpoch=()=>state.epoch++;
  assert.equal((await readOwnerRecoverySnapshot(deps)).status,mutation==='mapping'?403:503);
  assert.equal(state.reads,0);
 }
});
test('session revocation or replacement during journal read suppresses evidence',async()=>{
 for(const replacement of [null,{userId:'owner-b',sessionVersion:2},{userId:'owner-a',sessionVersion:3}]){
  const {state,deps,value}=fixture();
  deps.inspect=()=>{state.principal=replacement;return value;};
  const result=await readOwnerRecoverySnapshot(deps);
  assert.equal(result.status,401);assert.equal('value' in result,false);
 }
});
test('broker identity, epoch, connection or mapping drift during journal read suppresses evidence',async()=>{
 for(const mutate of [(s:ReturnType<typeof fixture>['state'])=>{s.account='account-b';},(s:ReturnType<typeof fixture>['state'])=>{s.epoch++;},
  (s:ReturnType<typeof fixture>['state'])=>{s.connected=false;},(s:ReturnType<typeof fixture>['state'])=>{s.mapping='[]';}]){
  const {state,deps,value}=fixture();
  deps.inspect=()=>{mutate(state);return value;};
  const result=await readOwnerRecoverySnapshot(deps);
  assert.equal(result.status,503);assert.equal('value' in result,false);
 }
});
test('clock reversal, excessive read duration and missing local evidence fail closed',async()=>{
 for(const delta of [-1,15001,NaN]){
  const {state,deps,value}=fixture();
  deps.inspect=()=>{state.now+=delta;return value;};
  assert.equal((await readOwnerRecoverySnapshot(deps)).status,503);
 }
 const {deps}=fixture();deps.inspect=()=>null;
 assert.equal((await readOwnerRecoverySnapshot(deps)).status,403);
});
test('provider or journal exception returns generic failure without private evidence',async()=>{
 const {deps}=fixture();deps.inspect=()=>{throw Error('private account evidence');};
 const result=await readOwnerRecoverySnapshot(deps);assert.equal(result.status,503);
 assert.equal(JSON.stringify(result).includes('private'),false);
});
