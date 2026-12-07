import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseRecoveryResponse,recoveryActionEligibility} from '../../lib/brokerRecoveryView.js';
import {apiFetch,getAuthToken,setAuthToken,isSameOriginApiUrl} from '../../lib/api.js';
const item={intentId:'intent-a',intentState:'CLAIMED_UNRESOLVED',filledQuantity:null,reservedPaise:326000,
 reservationState:'HELD',disposition:'RECONCILIATION_REQUIRED',brokerOrderId:'private-id'};
const envelope={status:'REVIEW_REQUIRED',items:[item],orderAuthorized:false,capitalReleaseAuthorized:false};
test('recovery view preserves unknown and review states; does not expose broker order IDs',()=>{
 const result=parseRecoveryResponse(envelope);assert.ok(result);
 assert.equal(result.items[0].reservedPaise,326000);
 assert.equal('brokerOrderId' in result.items[0],false);
 assert.equal(parseRecoveryResponse({...envelope,status:'EMPTY',items:[]})?.status,'EMPTY');
 assert.equal(parseRecoveryResponse({...envelope,status:'UNKNOWN',items:[]})?.status,'UNKNOWN');
 for(const raw of [null,{}, {...envelope,status:'EMPTY'}, {...envelope,items:[]},
  {...envelope,orderAuthorized:true},{...envelope,capitalReleaseAuthorized:true},
  {...envelope,items:[{...item,reservedPaise:-1}]},{...envelope,items:[{...item,disposition:'RELEASED'}]},
  {...envelope,items:[{...item,reservationState:'RELEASED'}]}])
  assert.equal(parseRecoveryResponse(raw),null);
});
test('browser API origin checks reject external, credentials and protocol-relative attacks',()=>{
 const origin='https://app.example.invalid';
 for(const url of ['/api/auth/me','https://app.example.invalid/api/auth/me'])assert.equal(isSameOriginApiUrl(url,origin),true);
 for(const url of ['https://other.example.invalid/api','//other.example.invalid/api','https://app.example.invalid.evil.invalid/api',
  'https://user@app.example.invalid/api','javascript:alert(1)','http://app.example.invalid/api'])
  assert.equal(isSameOriginApiUrl(url,origin),false);
});
test('session-scoped fallback deletes legacy local token, never caches GET and refuses external request',async()=>{
 const local=new Map([['auth_token','legacy-local']]),session=new Map([['auth_token','session-only']]);
 const storage=(m:Map<string,string>)=>({getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>m.set(k,v),removeItem:(k:string)=>m.delete(k)});
 const prior=Object.getOwnPropertyDescriptor(globalThis,'window'),oldFetch=globalThis.fetch;
 let calls=0;
 try{
  Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'https://app.example.invalid'},localStorage:storage(local),sessionStorage:storage(session)}});
  assert.equal(getAuthToken(),'session-only');assert.equal(local.has('auth_token'),false);
  globalThis.fetch=async(_input,init)=>{
   calls++;assert.equal(init?.cache,'no-store');assert.equal(init?.redirect,'error');assert.equal(init?.credentials,'include');
   const token=new Headers(init?.headers).get('authorization');
   return new Response(JSON.stringify({calls,token}),{headers:{'Cache-Control':'no-store'}});
  };
  setAuthToken('new-token');assert.equal(session.get('auth_token'),'new-token');assert.equal(local.has('auth_token'),false);
  const first=await (await apiFetch('/api/auth/me')).json();
  const second=await (await apiFetch('/api/auth/me')).json();
  assert.equal(first.calls,1);assert.equal(second.calls,2);assert.equal(second.token,'Bearer new-token');
  await assert.rejects(apiFetch('https://other.example.invalid/api'),/Cross-origin/);assert.equal(calls,2);
  setAuthToken(null);assert.equal(getAuthToken(),null);assert.equal(session.has('auth_token'),false);
  assert.equal((await (await apiFetch('/api/auth/me')).json()).token,null);
 }finally{
  setAuthToken(null);globalThis.fetch=oldFetch;
  if(prior)Object.defineProperty(globalThis,'window',prior);else Reflect.deleteProperty(globalThis,'window');
 }
});

const parseItems=(items:unknown[])=>parseRecoveryResponse({...envelope,items});
test('recovery parser rejects unknown intent state and contradictory fill evidence',()=>{
 for(const r of [{...item,intentState:'RELEASED'},{...item,filledQuantity:1},{...item,intentState:'ACKNOWLEDGED',filledQuantity:1,reservationState:'UNKNOWN'},
  {...item,intentState:'PARTIAL_OPEN',filledQuantity:0,reservationState:'UNKNOWN'}])assert.equal(parseItems([r]),null);
});
test('recovery parser rejects mismatched reservation state and amount',()=>{
 for(const r of [{...item,reservedPaise:null},{...item,reservationState:null},{...item,reservedPaise:0}])assert.equal(parseItems([r]),null);
});
test('recovery parser rejects contradictory terminal disposition or held broker evidence',()=>{
 const r={...item,intentState:'TERMINAL_NO_FILL',filledQuantity:0,reservationState:'UNKNOWN',disposition:'TERMINAL_REVIEW_REQUIRED'};
 assert.ok(parseItems([r]));
 assert.equal(parseItems([{...r,reservationState:'HELD'}]),null);
 assert.equal(parseItems([{...r,disposition:'RECONCILIATION_REQUIRED'}]),null);
 assert.equal(parseItems([{...r,disposition:'ORPHAN_REVIEW_REQUIRED'}]),null);
 assert.equal(parseItems([{...item,disposition:'TERMINAL_REVIEW_REQUIRED'}]),null);
});
test('recovery parser refuses duplicate IDs and unsafe aggregate capital',()=>{
 assert.equal(parseItems([item,item]),null);
 assert.equal(parseItems([{...item,reservedPaise:Number.MAX_SAFE_INTEGER},{...item,intentId:'intent-b',reservedPaise:1}]),null);
});
test('valid orphan intent and reservation display but never offer evidence actions',()=>{
 const result=parseItems([{...item,reservedPaise:null,reservationState:null,disposition:'ORPHAN_REVIEW_REQUIRED'},
  {...item,intentId:'intent-b',intentState:null,disposition:'ORPHAN_REVIEW_REQUIRED'}]);
 assert.ok(result);
 for(const r of result.items)assert.deepEqual(recoveryActionEligibility(r),{reconcile:false,capitalReview:false});
 assert.equal(parseItems([{...item,intentState:null,reservedPaise:null,reservationState:null,disposition:'ORPHAN_REVIEW_REQUIRED'}]),null);
});
test('zero-fill capital review is offered only for a coherent paired terminal row',()=>{
 const result=parseItems([{...item,intentState:'TERMINAL_NO_FILL',filledQuantity:0,reservationState:'UNKNOWN',disposition:'TERMINAL_REVIEW_REQUIRED'}]);
 assert.ok(result);assert.deepEqual(recoveryActionEligibility(result.items[0],result),{reconcile:true,capitalReview:false});
 assert.deepEqual(recoveryActionEligibility({...result.items[0],reservedPaise:null,reservationState:null,disposition:'ORPHAN_REVIEW_REQUIRED'}),{reconcile:false,capitalReview:false});
 const normal=parseRecoveryResponse(envelope);assert.ok(normal);assert.deepEqual(recoveryActionEligibility(normal.items[0]),{reconcile:true,capitalReview:false});
});
test('valid partial and terminal partial rows remain reviewable without release authority',()=>{
 for(const [state,disposition] of [['PARTIAL_OPEN','RECONCILIATION_REQUIRED'],['TERMINAL_PARTIAL','TERMINAL_REVIEW_REQUIRED'],['FILLED','TERMINAL_REVIEW_REQUIRED']]){
  const result=parseItems([{...item,intentState:state,filledQuantity:25,reservationState:'UNKNOWN',disposition}]);
  assert.ok(result);assert.deepEqual(recoveryActionEligibility(result.items[0]),{reconcile:true,capitalReview:false});
 }
});

test('native receipt browser diagnostic preserves only safe status and defaults missing evidence to unknown',()=>{
 const d={status:'LOCAL_RECEIPT_MATCHED',orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false,receipt_hash:'private'};
 const view=parseRecoveryResponse({...envelope,nativeReceiptRecovery:d});
 assert.equal(view?.nativeReceiptStatus,'LOCAL_RECEIPT_MATCHED');
 assert.equal(JSON.stringify(view).includes('private'),false);
 assert.equal(parseRecoveryResponse(envelope)?.nativeReceiptStatus,'UNKNOWN');
 for(const status of ['EMPTY','LEGACY_RECEIPT_MISSING','REVIEW_REQUIRED','UNKNOWN'])
  assert.equal(parseRecoveryResponse({...envelope,nativeReceiptRecovery:{...d,status}})?.nativeReceiptStatus,status);
});
test('native receipt browser diagnostic rejects unrecognized or authorizing evidence',()=>{
 const d={status:'LOCAL_RECEIPT_MATCHED',orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false};
 for(const patch of [{status:'CERTIFIED'},{orderAuthorized:true},{capitalReleaseAuthorized:true},{retryAuthorized:true},{accountFlatCertified:true}])
  assert.equal(parseRecoveryResponse({...envelope,nativeReceiptRecovery:{...d,...patch}}),null);
});

const terminalItem={...item,intentState:'TERMINAL_NO_FILL',filledQuantity:0,reservationState:'UNKNOWN',disposition:'TERMINAL_REVIEW_REQUIRED'};
const terminalEnvelope={...envelope,items:[terminalItem]};
const linkedReceipt={status:'LOCAL_RECEIPTS_LINKED',linkedIntentIds:['intent-a'],orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false};
test('linked terminal receipt permits review affordance only for its exact intent',()=>{
 const view=parseRecoveryResponse({...terminalEnvelope,terminalReceiptRecovery:{...linkedReceipt,evidence_hash:'private'}});
 assert.ok(view);assert.equal(view.terminalReceiptStatus,'LOCAL_RECEIPTS_LINKED');
 assert.equal(JSON.stringify(view).includes('private'),false);
 assert.deepEqual(recoveryActionEligibility(view.items[0],view),{reconcile:true,capitalReview:true});
 const missing=parseRecoveryResponse({...terminalEnvelope,terminalReceiptRecovery:{...linkedReceipt,status:'LEGACY_RECEIPT_MISSING',linkedIntentIds:[]}});
 assert.ok(missing);assert.deepEqual(recoveryActionEligibility(missing.items[0],missing),{reconcile:true,capitalReview:false});
});
test('terminal receipt inventory rejects contradictory status and unknown, duplicate or nonterminal IDs',()=>{
 for(const patch of [{linkedIntentIds:['wrong']},{linkedIntentIds:['intent-a','intent-a']},{status:'EMPTY'},{status:'REVIEW_REQUIRED'},{capitalReleaseAuthorized:true},{retryAuthorized:true}])
  assert.equal(parseRecoveryResponse({...terminalEnvelope,terminalReceiptRecovery:{...linkedReceipt,...patch}}),null);
 assert.equal(parseRecoveryResponse({...envelope,terminalReceiptRecovery:linkedReceipt}),null);
});
test('missing terminal inventory from an older server never enables capital review',()=>{
 const view=parseRecoveryResponse(terminalEnvelope);assert.ok(view);assert.equal(view.terminalReceiptStatus,'UNKNOWN');
 assert.equal(recoveryActionEligibility(view.items[0],view).capitalReview,false);
});

const localReservation={status:'LOCAL_RESERVATION_EVIDENCE',heldPaise:326000,unknownPaise:0,totalPaise:326000,count:1,orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,brokerMarginPaise:null};
const journalFlags={orderAuthorized:false,capitalReleaseAuthorized:false,retryAuthorized:false,accountFlatCertified:false};
const consistentJournal={...journalFlags,status:'LOCAL_JOURNALS_CONSISTENT',items:[{intentId:'intent-a',issues:[]}],reservedPaise:326000};
test('reservation and integrity diagnostics preserve exact local totals and redact private fields',()=>{
 const view=parseRecoveryResponse({...envelope,reservationEvidence:{...localReservation,accountScope:'private'},journalIntegrity:{...consistentJournal,receiptHash:'private'}});
 assert.ok(view);assert.equal(view.reservationEvidence.totalPaise,326000);assert.equal(view.journalIntegrity.status,'LOCAL_JOURNALS_CONSISTENT');
 assert.equal(JSON.stringify(view).includes('private'),false);
 const old=parseRecoveryResponse(envelope);assert.equal(old?.reservationEvidence.status,'UNKNOWN');assert.equal(old?.journalIntegrity.status,'UNKNOWN');
});
test('reservation diagnostics reject inconsistent totals, counts, states and authority',()=>{
 for(const patch of [{heldPaise:0,unknownPaise:326000},{totalPaise:1},{count:2},{count:0},{heldPaise:-1},{brokerMarginPaise:10},{retryAuthorized:true},{capitalReleaseAuthorized:true},{status:'UNKNOWN'}])
  assert.equal(parseRecoveryResponse({...envelope,reservationEvidence:{...localReservation,...patch}}),null);
 const unknown={...localReservation,status:'UNKNOWN',heldPaise:null,unknownPaise:null,totalPaise:null,count:null};
 assert.equal(parseRecoveryResponse({...envelope,reservationEvidence:unknown})?.reservationEvidence.status,'UNKNOWN');
});
test('journal diagnostics reject inconsistent totals, issue flags, omitted and duplicate identities',()=>{
 for(const patch of [{reservedPaise:1},{status:'EMPTY'},{status:'REVIEW_REQUIRED'},{items:[]},{items:[{intentId:'intent-b',issues:[]}]},{items:[...consistentJournal.items,...consistentJournal.items]},{items:[{intentId:'intent-a',issues:['BOGUS']}]},{accountFlatCertified:true},{retryAuthorized:true}])
  assert.equal(parseRecoveryResponse({...envelope,journalIntegrity:{...consistentJournal,...patch}}),null);
});
test('journal-only orphan candidate remains visible without synthesizing an actionable recovery record',()=>{
 const journalIntegrity={...journalFlags,status:'REVIEW_REQUIRED',reservedPaise:null,items:[{intentId:'intent-b',issues:['INTENT_MISSING','RESERVATION_MISSING','CANDIDATE_MISMATCH']}]};
 const view=parseRecoveryResponse({...envelope,status:'EMPTY',items:[],journalIntegrity});
 assert.ok(view);assert.equal(view.items.length,0);assert.equal(view.journalIntegrity.items[0].intentId,'intent-b');
 assert.equal(parseRecoveryResponse({...envelope,status:'EMPTY',items:[],journalIntegrity:{...journalIntegrity,items:[{intentId:'intent-b',issues:['CANDIDATE_MISMATCH']}]}}),null);
});
test('mixed held and unresolved reservations reconcile exact totals without implying broker margin',()=>{
 const items=[item,{...terminalItem,intentId:'intent-b',reservedPaise:74000}];
 const reservationEvidence={...localReservation,heldPaise:326000,unknownPaise:74000,totalPaise:400000,count:2};
 const journalIntegrity={...journalFlags,status:'REVIEW_REQUIRED',reservedPaise:null,items:[{intentId:'intent-a',issues:['CANDIDATE_MISSING']},{intentId:'intent-b',issues:[]}]};
 const view=parseRecoveryResponse({...envelope,items,reservationEvidence,journalIntegrity});
 assert.ok(view);assert.equal(view.reservationEvidence.unknownPaise,74000);assert.equal(view.journalIntegrity.items[0].issues[0],'CANDIDATE_MISSING');
 assert.equal(recoveryActionEligibility(view.items[1],view).capitalReview,false);
});
