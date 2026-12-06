import {test} from 'node:test';
import assert from 'node:assert/strict';
import {UpstoxProvider} from '../engine/providers/UpstoxProvider.js';
import {parseNativeGreekObservation,validNativeGreekScope} from '../release/nativeGreekObservation.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
const scope={accountId:'fixture-account',authEpoch:7,instrumentKeys:['NSE_FO|123','BSE_FO|456']};
const one={instrument_token:scope.instrumentKeys[0],delta:.5,gamma:.001,theta:-3,vega:2,iv:.25};
const two={...one,instrument_token:scope.instrumentKeys[1],delta:-.5};
const raw={status:'success',data:{b:two,a:one}};
test('native Greek parser returns exact key order and explicitly uncertified units and time',()=>{
 const r=parseNativeGreekObservation(scope,raw,now,now+1);assert.ok(r);
 assert.deepEqual(r.observations.map(x=>x.instrumentKey),scope.instrumentKeys);
 assert.equal(r.exchangeObservedAt,null);assert.equal(r.exchangeTimestampVerified,false);
 assert.equal(r.normalizationVerified,false);assert.equal(r.riskInputAuthorized,false);assert.equal(r.orderAuthorized,false);
 assert.equal('observedAt' in r.observations[0],false);assert.equal('convention' in r.observations[0],false);
});
test('native Greek parser rejects duplicate, missing and foreign response rows',()=>{
 for(const data of [{a:one},{a:one,b:one},{a:one,b:{...two,instrument_token:'NSE_FO|999'}},{a:one,b:two,c:one},[one,two]])
 assert.equal(parseNativeGreekObservation(scope,{status:'success',data},now,now+1),null);
});
test('native Greek parser does not fabricate zero for missing or malformed values',()=>{
 for(const x of [{delta:null},{gamma:-1},{theta:undefined},{vega:'2'},{iv:NaN},{delta:2}])
 assert.equal(parseNativeGreekObservation(scope,{status:'success',data:{a:{...one,...x},b:two}},now,now+1),null);
 const r=parseNativeGreekObservation(scope,{status:'success',data:{a:{...one,delta:0,gamma:0,theta:0,vega:0,iv:0},b:two}},now,now+1);
 assert.equal(r?.observations[0].delta,0);
});
test('native Greek scope and transport time are bounded',()=>{
 for(const instrumentKeys of [[],['NSE_FO|123','NSE_FO|123'],['NSE_EQ|123'],Array.from({length:51},(_,i)=>'NSE_FO|'+i)])
 assert.equal(validNativeGreekScope({...scope,instrumentKeys}),false);
 assert.equal(parseNativeGreekObservation(scope,raw,now,now-1),null);
 assert.equal(parseNativeGreekObservation(scope,raw,now,now+15001),null);
});
function provider(){const p=new UpstoxProvider();Object.assign(p,{isConnected:true,accessToken:'fixture-only',userId:scope.accountId,historicalFoAuthEpoch:7});return p;}
async function transport(fn:typeof fetch,work:()=>Promise<void>){const old=globalThis.fetch;globalThis.fetch=fn;try{await work()}finally{globalThis.fetch=old}}
test('actual provider performs bounded authenticated GET only, never a broker write',async()=>{
 const p=provider();let calls=0;
 await transport(async(input,init)=>{
  calls++;const url=new URL(String(input));assert.equal(url.origin,'https://api.upstox.com');
  assert.equal(url.pathname,'/v3/market-quote/option-greek');assert.equal(url.searchParams.get('instrument_key'),scope.instrumentKeys.join(','));
  assert.equal(init?.method??'GET','GET');assert.equal(init?.redirect,'error');assert.ok(init?.signal instanceof AbortSignal);
  assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer fixture-only');
  return new Response(JSON.stringify(raw));
 },async()=>{const r=await p.getNativeGreekObservation(scope);assert.ok(r);assert.equal(r.riskInputAuthorized,false);assert.equal(calls,1)});
});
test('wrong account or epoch denies native Greek HTTP request',async()=>{
 const p=provider();let calls=0;
 await transport(async()=>{calls++;throw Error('unexpected')},async()=>{
  assert.equal(await p.getNativeGreekObservation({...scope,accountId:'other'}),null);
  assert.equal(await p.getNativeGreekObservation({...scope,authEpoch:8}),null);assert.equal(calls,0);
 });
});
test('native Greek response cannot survive token, account or epoch rotation',async()=>{
 for(const change of [{accessToken:'rotated'},{userId:'other'},{historicalFoAuthEpoch:8},{isConnected:false}]){
  const p=provider();
  await transport(async()=>{Object.assign(p,change);return new Response(JSON.stringify(raw))},async()=>{
   assert.equal(await p.getNativeGreekObservation(scope),null);
  });
 }
});
test('HTTP failure and malformed JSON never become empty valid Greek evidence',async()=>{
 const p=provider();
 await transport(async()=>new Response('{}',{status:503}),async()=>assert.equal(await p.getNativeGreekObservation(scope),null));
 await transport(async()=>new Response('not-json'),async()=>assert.equal(await p.getNativeGreekObservation(scope),null));
});
