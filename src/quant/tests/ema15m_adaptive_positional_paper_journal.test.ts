import { describe,it } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyAdaptivePositionalPaperJournal,
  appendAdaptivePositionalPaperEvent,
  replayAdaptivePositionalPaperJournal,
  type PaperPositionalJournal,type PositionalPaperEvent,
  type PositionalPaperPolicy,type MockBrokerSnapshot
} from '../../server/engine/ema15m/adaptivePositionalPaperJournal.js';
import type { DeclaredTradingSession } from '../../server/engine/ema15m/adaptiveSessionIntegrity.js';

const iso=(d:number,m:number)=>new Date(Date.UTC(2026,10,d,4,m)).toISOString();
const asOf=iso(16,12);
const policy:PositionalPaperPolicy={
  maxSnapshotAgeMinutes:10,maxQuoteAgeMinutes:10,
  minDeclaredSessionsBeforeExpiry:2,
  maximumStressedLossINR:10000,overnightGapStressPercent:25,
  maxSimulatedFillDelaySeconds:60
};
const sessions:DeclaredTradingSession[]=[];
for(let d=16;d<=30;d++)sessions.push({
  sessionDate:'2026-11-'+String(d).padStart(2,'0'),
  openAt:new Date(Date.UTC(2026,10,d,3,45)).toISOString(),
  closeAt:new Date(Date.UTC(2026,10,d,10,0)).toISOString(),
  sourceRecordId:'SYNTHETIC_CALENDAR_'+d
});
const scope='SIMULATED_TEST_ACCOUNT_ONLY';
const instrument='NSE_FO|123456';
const open:PositionalPaperEvent={
  kind:'OPEN_PAPER_NRML',at:iso(16,0),
  positionId:'paper-pos-001',accountScopeId:scope,instrumentKey:instrument,
  expiry:'2026-11-30',lotSize:65,quantity:130,entryAsk:100,initialStop:80
};
function snap(at:string,quantity:number,overrides:Partial<MockBrokerSnapshot>={}):
 MockBrokerSnapshot{
  return{
    source:'SIMULATED_BROKER_FIXTURE',checkedAt:at,
    accountScopeId:scope,instrumentKey:instrument,productType:'NRML',
    accountView:'COMPLETE',netLongQuantity:quantity,netShortQuantity:0,
    protectionStatus:'ACTIVE_NATIVE_SELL',protectedQuantity:quantity,
    protectionOrderId:'SIMULATED-STOP-ID',stopTrigger:85,
    unresolvedOtherSellOrders:0,...overrides
  };
}
function bid(at:string,price=105,qty=130){
  return {observedAt:at,instrumentKey:instrument,
    bid:price,ask:price+1,bidQty:qty,askQty:qty};
}
function add(journal:PaperPositionalJournal,id:string,event:PositionalPaperEvent){
  return appendAdaptivePositionalPaperEvent(journal,id,event);
}
function journalBase():PaperPositionalJournal{
  return add(emptyAdaptivePositionalPaperJournal(),'open1',open);
}
function evidence():PaperPositionalJournal{
  let j=journalBase();
  j=add(j,'broker1',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
    snapshot:snap(iso(16,10),130)});
  j=add(j,'l1',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),
    quote:bid(iso(16,11))});
  return j;
}
const audit=(j:PaperPositionalJournal,t=asOf,p=policy,s=sessions)=>
  replayAdaptivePositionalPaperJournal(j,t,p,s);

describe('Adaptive Phase 9 offline NRML paper journal invariants',()=>{
  it('never treats PAPER OPEN as a broker confirmed or protected position',()=>{
    const r=audit(journalBase());
    assert.equal(r.status,'WAITING_FOR_RECONCILIATION');
    assert.equal(r.executionAuthorized,false);
    assert.equal(r.productionSafe,false);
    assert.equal(r.brokerAuthenticated,false);
    assert.equal(r.brokerStopInstalled,false);
    assert.equal(r.orderInstruction,null);
    assert.equal(r.paperRemainingQuantity,130);
    assert.ok(r.reasons.includes('MOCK_BROKER_RECONCILIATION_MISSING_OR_STALE'));
  });
  it('rejects real-account-shaped scope, cash instrument keys and non-lot quantities',()=>{
    for(const change of [
      {accountScopeId:'ACTUAL_ACCOUNT_ID'},
      {instrumentKey:'NSE_EQ|123456'},
      {quantity:131}
    ]){
      const item={...open,...change} as PositionalPaperEvent;
      const j=add(emptyAdaptivePositionalPaperJournal(),
        'bad-entry',item);
      const r=audit(j);
      assert.equal(r.status,'INVALID_JOURNAL');
      assert.ok(r.errors.includes('INVALID_OR_SECOND_PAPER_NRML_ENTRY'));
    }
  });
  it('holds only under a fresh matching complete SIMULATED snapshot and option L1',()=>{
    const r=audit(evidence());
    assert.equal(r.status,'RECONCILED_PAPER_HOLD');
    assert.equal(r.paperRemainingQuantity,130);
    assert.equal(r.lastSimulatedProtectionId,'SIMULATED-STOP-ID');
    assert.equal(r.lastObservedBid,105);
    assert.equal(r.recoveredAfterRestart,false);
    assert.equal(r.brokerAuthenticated,false);
    assert.equal(r.brokerStopInstalled,false);
  });
  it('requires a NEW mock reconciliation and bid observation after a restart',()=>{
    let j=evidence();
    j=add(j,'restart',{kind:'RECOVERY_STARTED',at:iso(16,12)});
    const blocked=audit(j,iso(16,13));
    assert.equal(blocked.status,'WAITING_FOR_RECONCILIATION');
    assert.equal(blocked.recoveredAfterRestart,false);
    j=add(j,'broker2',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,14),
      snapshot:snap(iso(16,14),130)});
    assert.equal(audit(j,iso(16,14)).status,'WAITING_FOR_RECONCILIATION');
    j=add(j,'l2',{kind:'OPTION_L1_OBSERVED',at:iso(16,15),
      quote:bid(iso(16,15),106)});
    const ready=audit(j,iso(16,16));
    assert.equal(ready.status,'RECONCILED_PAPER_HOLD');
    assert.equal(ready.recoveredAfterRestart,true);
    // A serialized journal must deterministically reconstruct the same state.
    assert.deepEqual(audit(JSON.parse(JSON.stringify(j)),iso(16,16)),ready);
  });
  it('blocks cancel-pending protection and any duplicate SELL order conflict',()=>{
    for(const override of [
      {protectionStatus:'CANCEL_PENDING' as const},
      {unresolvedOtherSellOrders:1}
    ]){
      let j=journalBase();
      j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
        snapshot:snap(iso(16,10),130,override)});
      j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),
        quote:bid(iso(16,11))});
      const r=audit(j);
      assert.equal(r.status,'BLOCKED_PROTECTION');
      assert.equal(r.executionAuthorized,false);
    }
  });
  it('fails closed on incomplete, cross-account and wrong-product simulated snapshots',()=>{
    for(const change of [
      {accountView:'PARTIAL' as const},
      {accountScopeId:'OTHER_ACCOUNT'},
      {productType:'MIS' as const},
      {source:'REAL_BROKER_CLAIM' as any}
    ]){
      let j=journalBase();
      j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
        snapshot:snap(iso(16,10),130,change)});
      const r=audit(j);
      assert.equal(r.status,'INVALID_JOURNAL');
      assert.ok(r.errors.includes('INVALID_OR_UNTRUSTED_SIMULATED_BROKER_SNAPSHOT'));
    }
  });
  it('mismatch/stale broker quantity or option premium evidence cannot authorize hold',()=>{
    let j=journalBase();
    j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
      snapshot:snap(iso(16,10),65)});
    j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),
      quote:bid(iso(16,11))});
    assert.equal(audit(j).status,'WAITING_FOR_RECONCILIATION');
    assert.equal(audit(evidence(),iso(16,35)).status,'WAITING_FOR_RECONCILIATION');
  });
  it('flags overnight gap stress, observed stop breach and near-expiry without AUTO SELL',()=>{
    let j=journalBase();
    j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
      snapshot:snap(iso(16,10),130)});
    j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),
      quote:bid(iso(16,11),75)});
    let r=audit(j);
    assert.equal(r.status,'EXIT_REVIEW');
    assert.ok(r.reasons.includes('OBSERVED_BID_AT_OR_BELOW_SIMULATED_STOP_REVIEW_ONLY'));
    assert.equal(r.orderInstruction,null);
    const tight={...policy,maximumStressedLossINR:100};
    r=audit(evidence(),asOf,tight);
    assert.equal(r.status,'EXIT_REVIEW');
    assert.ok(r.reasons.includes('SIMULATED_OVERNIGHT_STRESSED_LOSS_LIMIT_EXCEEDED'));
    const next=iso(29,12);
    let k=journalBase();
    k=add(k,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(29,10),
      snapshot:snap(iso(29,10),130)});
    k=add(k,'q',{kind:'OPTION_L1_OBSERVED',at:iso(29,11),
      quote:bid(iso(29,11))});
    const expiry=audit(k,next);
    assert.equal(expiry.status,'EXIT_REVIEW');
    assert.ok(expiry.reasons.includes('EXPIRY_TRADING_SESSIONS_NEAR_OR_PASSED'));
  });
  it('does not mask cancel-pending stop protection behind an operator exit request',()=>{
    let j=journalBase();
    j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),
      snapshot:snap(iso(16,10),130,{protectionStatus:'CANCEL_PENDING'})});
    j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),
      quote:bid(iso(16,11),105)});
    j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),
      requestId:'REVIEW_UNPROTECTED',quantity:130,reason:'MANUAL_REVIEW'});
    const r=audit(j,iso(16,14));
    assert.equal(r.status,'BLOCKED_PROTECTION');
    assert.equal(r.openExitRequestQuantity,130);
    assert.ok(r.reasons.includes('SIMULATED_NATIVE_PROTECTION_UNCONFIRMED_OR_CANCEL_PENDING'));
    assert.equal(r.executionAuthorized,false);
  });
  it('permits a separately declared paper exit request but not an imaginary fill',()=>{
    let j=evidence();
    j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',
      at:iso(16,13),requestId:'REVIEW-1',quantity:130,reason:'OPERATOR_TEST'});
    const r=audit(j,iso(16,14));
    assert.equal(r.status,'PAPER_EXIT_REVIEW_PENDING');
    assert.equal(r.openExitRequestQuantity,130);
    // Cannot fill against the pre-request 04:11 L1.
    j=add(j,'badFill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),
      requestId:'REVIEW-1',quantity:65,
      quoteObservedAt:iso(16,11),bid:105});
    assert.equal(audit(j,iso(16,15)).status,'INVALID_JOURNAL');
  });
  it('handles partial fills with a new post-request L1 and broker re-reconciliation',()=>{
    let j=evidence();
    j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',
      at:iso(16,13),requestId:'REVIEW-1',quantity:130,reason:'MANUAL_EXIT_REVIEW'});
    j=add(j,'newQuote',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),
      quote:bid(iso(16,14),103,130)});
    j=add(j,'fill1',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),
      requestId:'REVIEW-1',quantity:65,quoteObservedAt:iso(16,14),bid:103});
    // Old protection was for 130 contracts, so broker state is no longer reconciled.
    assert.equal(audit(j,iso(16,15)).status,'WAITING_FOR_RECONCILIATION');
    j=add(j,'rebalance',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,16),
      snapshot:snap(iso(16,16),65,{protectedQuantity:65})});
    j=add(j,'newBid2',{kind:'OPTION_L1_OBSERVED',at:iso(16,17),
      quote:bid(iso(16,17),102,65)});
    const partial=audit(j,iso(16,18));
    assert.equal(partial.status,'PAPER_PARTIAL_EXIT');
    assert.equal(partial.openExitRequestQuantity,65);
    assert.equal(partial.paperRemainingQuantity,65);
    j=add(j,'fill2',{kind:'SIMULATED_EXIT_FILL',at:iso(16,18),
      requestId:'REVIEW-1',quantity:65,quoteObservedAt:iso(16,17),bid:102});
    let closed=audit(j,iso(16,19));
    assert.equal(closed.status,'PAPER_CLOSED_PENDING_RECONCILIATION');
    // Paper close is NOT a native broker cancellation acknowledgement.
    j=add(j,'cleared',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,20),
      snapshot:snap(iso(16,20),0,{protectionStatus:'CANCELLED',
        protectedQuantity:0,protectionOrderId:null,stopTrigger:null})});
    closed=audit(j,iso(16,21));
    assert.equal(closed.status,'PAPER_CLOSED_RECONCILED');
    assert.equal(closed.paperRemainingQuantity,0);
    assert.equal(closed.brokerStopInstalled,false);
  });
  it('never reuses a prior quote for a second partial SELL fill',()=>{
    let j=evidence();
    j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',
      at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
    j=add(j,'q2',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),
      quote:bid(iso(16,14),103,130)});
    j=add(j,'first',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),
      requestId:'X',quantity:65,quoteObservedAt:iso(16,14),bid:103});
    j=add(j,'second',{kind:'SIMULATED_EXIT_FILL',at:iso(16,15),
      requestId:'X',quantity:65,quoteObservedAt:iso(16,14),bid:103});
    const result=audit(j,iso(16,16));
    assert.equal(result.status,'INVALID_JOURNAL');
    assert.ok(result.errors.includes('SIMULATED_FILL_LACKS_POST_REQUEST_L1_OR_DEPTH'));
  });
  it('cannot cherry-pick a later favorable quote when the first post-request L1 was thin',()=>{
    let j=evidence();
    j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),
      requestId:'THIN-FIRST-QUOTE',quantity:130,reason:'PAPER_REVIEW'});
    j=add(j,'thin',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),
      quote:bid(iso(16,14),90,1)});
    j=add(j,'later',{kind:'OPTION_L1_OBSERVED',at:iso(16,15),
      quote:bid(iso(16,15),110,130)});
    j=add(j,'optimistic',{kind:'SIMULATED_EXIT_FILL',at:iso(16,15),
      requestId:'THIN-FIRST-QUOTE',quantity:130,
      quoteObservedAt:iso(16,15),bid:110});
    const r=audit(j,iso(16,16));
    assert.equal(r.status,'INVALID_JOURNAL');
    assert.ok(r.errors.includes('SIMULATED_FILL_LACKS_POST_REQUEST_L1_OR_DEPTH'));
  });
  it('rejects journal mutation, out-of-order events and duplicate event IDs',()=>{
    let j=evidence();
    assert.throws(()=>add(j,'l1',{kind:'RECOVERY_STARTED',at:iso(16,12)}),
      /DUPLICATE_OFFLINE_PAPER_EVENT/);
    const changed=JSON.parse(JSON.stringify(j)) as PaperPositionalJournal;
    (changed.entries[1].event as any).snapshot.netLongQuantity=0;
    assert.equal(audit(changed).status,'INVALID_JOURNAL');
    assert.ok(audit(changed).errors.includes('JOURNAL_ORDER_HASH_CLOCK_OR_EVENT_ID_INVALID'));
    j=add(j,'past',{kind:'RECOVERY_STARTED',at:iso(16,1)});
    assert.equal(audit(j).status,'INVALID_JOURNAL');
  });
  it('is not exposed to old intraday 15:15 square-off and requires explicit calendar',()=>{
    const t='2026-11-16T09:50:00.000Z'; // 15:20 IST
    let j=journalBase();
    j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:'2026-11-16T09:48:00Z',
      snapshot:snap('2026-11-16T09:48:00Z',130)});
    j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:'2026-11-16T09:49:00Z',
      quote:bid('2026-11-16T09:49:00Z',105)});
    assert.equal(audit(j,t).status,'RECONCILED_PAPER_HOLD');
    assert.equal(audit(j,t,policy,[]).status,'WAITING_FOR_RECONCILIATION');
    assert.ok(audit(j,t,policy,[]).reasons.includes('EXCHANGE_SESSION_WINDOWS_REQUIRED'));
  });
});

it('shallow residual bid depth cannot certify a full-position paper hold or stressed mark',()=>{
 let j=journalBase();
 j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),snapshot:snap(iso(16,10),130)});
 j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:iso(16,11),quote:bid(iso(16,11),105,65)});
 const r=audit(j);
 assert.equal(r.status,'WAITING_FOR_RECONCILIATION');
 assert.equal(r.simulatedStressedLossINR,null);
 assert.ok(r.reasons.includes('FULL_REMAINING_BID_DEPTH_UNAVAILABLE'));
 assert.equal(r.executionAuthorized,false);
});

it('does not promote a recent closing-session quote to an overnight current mark',()=>{
 const t='2026-11-16T09:59:00Z';
 let j=journalBase();
 j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:t,snapshot:snap(t,130)});
 j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:t,quote:bid(t)});
 assert.equal(audit(j,t).status,'RECONCILED_PAPER_HOLD');
 const r=audit(j,'2026-11-16T10:00:00Z');
 assert.equal(r.status,'WAITING_FOR_RECONCILIATION');
 assert.equal(r.simulatedStressedLossINR,null);
 assert.equal(r.paperRemainingQuantity,130);
 assert.ok(r.reasons.includes('DECLARED_TRADING_SESSION_INACTIVE'));
 assert.equal(r.orderInstruction,null);
});
it('expired residual stays unresolved despite fresh hypothetical broker snapshot',()=>{
 const t='2026-11-30T09:59:00Z';
 let j=journalBase();
 j=add(j,'b',{kind:'MOCK_BROKER_SNAPSHOT',at:t,snapshot:snap(t,130)});
 j=add(j,'q',{kind:'OPTION_L1_OBSERVED',at:t,quote:bid(t)});
 const r=audit(j,'2026-11-30T10:00:00Z');
 assert.equal(r.status,'WAITING_FOR_RECONCILIATION');
 assert.ok(r.reasons.includes('EXPIRED_RESIDUAL_REQUIRES_SETTLEMENT_REVIEW'));
 assert.equal(r.paperRemainingQuantity,130);
 assert.equal(r.orderInstruction,null);
});
it('rejects a hypothetical fill exactly at session close even with a recent quote',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:'2026-11-16T09:58:00Z',requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'q2',{kind:'OPTION_L1_OBSERVED',at:'2026-11-16T09:59:30Z',quote:bid('2026-11-16T09:59:30Z')});
 j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:'2026-11-16T10:00:00Z',requestId:'X',quantity:130,quoteObservedAt:'2026-11-16T09:59:30Z',bid:105});
 assert.equal(audit(j,'2026-11-16T10:00:00Z').status,'INVALID_JOURNAL');
});
it('rejects hypothetical fills on a declared session after contract expiry',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'q2',{kind:'OPTION_L1_OBSERVED',at:'2026-12-01T04:00:00Z',quote:bid('2026-12-01T04:00:00Z')});
 j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:'2026-12-01T04:00:01Z',requestId:'X',quantity:130,quoteObservedAt:'2026-12-01T04:00:00Z',bid:105});
 const extended=[...sessions,{sessionDate:'2026-12-01',openAt:'2026-12-01T03:45:00Z',closeAt:'2026-12-01T10:00:00Z',sourceRecordId:'FIXTURE_AFTER_EXPIRY'}];
 assert.equal(audit(j,'2026-12-01T04:00:01Z',policy,extended).status,'INVALID_JOURNAL');
});

it('withdraws only the unfilled paper review and requires a new request identity',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'withdraw',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,14),requestId:'X',reason:'OPERATOR_WITHDRAWN'});
 const result=audit(j,iso(16,14));
 assert.equal(result.openExitRequestQuantity,0);
 assert.equal(result.paperRemainingQuantity,130);
 assert.equal(result.orderInstruction,null);
 assert.equal(result.executionAuthorized,false);
 const duplicate=add(j,'reuse',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,15),requestId:'X',quantity:130,reason:'TEST'});
 assert.equal(audit(duplicate,iso(16,15)).status,'INVALID_JOURNAL');
 const next=add(j,'new',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,15),requestId:'Y',quantity:130,reason:'TEST'});
 assert.equal(audit(next,iso(16,15)).status,'PAPER_EXIT_REVIEW_PENDING');
});
it('rejects unknown or duplicate withdrawals without changing paper quantity',()=>{
 let j=evidence();
 const unknown=add(j,'unknown',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,12),requestId:'X',reason:'STALE_REVIEW'});
 assert.equal(audit(unknown,iso(16,12)).status,'INVALID_JOURNAL');
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
 const wrong=add(j,'wrong',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,14),requestId:'Y',reason:'STALE_REVIEW'});
 assert.equal(audit(wrong,iso(16,14)).status,'INVALID_JOURNAL');
 j=add(j,'withdraw',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,14),requestId:'X',reason:'STALE_REVIEW'});
 const duplicate=add(j,'dup',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,15),requestId:'X',reason:'STALE_REVIEW'});
 assert.equal(audit(duplicate,iso(16,15)).status,'INVALID_JOURNAL');
});
it('replacement review cannot reuse the previous request quote or old request ID',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'q2',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),quote:bid(iso(16,14))});
 j=add(j,'withdraw',{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at:iso(16,14),requestId:'X',reason:'STALE_REVIEW'});
 j=add(j,'new',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,15),requestId:'Y',quantity:130,reason:'TEST'});
 const stale=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,15),requestId:'Y',quantity:130,quoteObservedAt:iso(16,14),bid:105});
 assert.equal(audit(stale,iso(16,15)).status,'INVALID_JOURNAL');
 j=add(j,'q3',{kind:'OPTION_L1_OBSERVED',at:iso(16,16),quote:bid(iso(16,16))});
 const old=add(j,'oldfill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,16),requestId:'X',quantity:130,quoteObservedAt:iso(16,16),bid:105});
 assert.equal(audit(old,iso(16,16)).status,'INVALID_JOURNAL');
});

it('pure replay rejects historical simulated fills without prior fresh matching protection',()=>{
 for(const override of [null,{protectionStatus:'CANCEL_PENDING' as const},{protectedQuantity:65},{netLongQuantity:65},{netShortQuantity:65},{unresolvedOtherSellOrders:1}]){
  let j=journalBase();
  if(override)j=add(j,'broker',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,10),snapshot:snap(iso(16,10),130,override)});
  j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
  j=add(j,'quote',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),quote:bid(iso(16,14))});
  j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),requestId:'X',quantity:65,quoteObservedAt:iso(16,14),bid:105});
  j=add(j,'later',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,15),snapshot:snap(iso(16,15),65)});
  const result=audit(j,iso(16,15));
  assert.equal(result.status,'INVALID_JOURNAL');
  assert.ok(result.errors.includes('SIMULATED_FILL_REQUIRES_CAUSAL_RECONCILIATION'));
  assert.equal(result.orderInstruction,null);
 }
});
it('pure replay rejects stale pre-fill snapshot even if post-request quote is current',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,29),requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'quote',{kind:'OPTION_L1_OBSERVED',at:iso(16,30),quote:bid(iso(16,30))});
 j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,30),requestId:'X',quantity:130,quoteObservedAt:iso(16,30),bid:105});
 assert.ok(audit(j,iso(16,30)).errors.includes('SIMULATED_FILL_REQUIRES_CAUSAL_RECONCILIATION'));
});
it('pure replay rejects a partial fill against insufficient full-residual depth',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:65,reason:'TEST'});
 j=add(j,'quote',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),quote:bid(iso(16,14),105,65)});
 j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),requestId:'X',quantity:65,quoteObservedAt:iso(16,14),bid:105});
 assert.ok(audit(j,iso(16,14)).errors.includes('SIMULATED_FILL_REQUIRES_CAUSAL_RECONCILIATION'));
});
it('second fill requires a new snapshot observed strictly after first fill, not merely after its quote',()=>{
 let j=evidence();
 j=add(j,'req',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,13),requestId:'X',quantity:130,reason:'TEST'});
 j=add(j,'quote',{kind:'OPTION_L1_OBSERVED',at:iso(16,14),quote:bid(iso(16,14))});
 j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,15),requestId:'X',quantity:65,quoteObservedAt:iso(16,14),bid:105});
 j=add(j,'oldSnapshot',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,16),snapshot:snap(iso(16,15),65)});
 j=add(j,'nextQuote',{kind:'OPTION_L1_OBSERVED',at:iso(16,17),quote:bid(iso(16,17),105,65)});
 assert.equal(audit(j,iso(16,17)).status,'WAITING_FOR_RECONCILIATION');
 const invalid=add(j,'second',{kind:'SIMULATED_EXIT_FILL',at:iso(16,17),requestId:'X',quantity:65,quoteObservedAt:iso(16,17),bid:105});
 assert.ok(audit(invalid,iso(16,17)).errors.includes('SIMULATED_FILL_REQUIRES_CAUSAL_RECONCILIATION'));
 j=add(j,'freshSnapshot',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,18),snapshot:snap(iso(16,18),65)});
 j=add(j,'second',{kind:'SIMULATED_EXIT_FILL',at:iso(16,18),requestId:'X',quantity:65,quoteObservedAt:iso(16,17),bid:105});
 assert.equal(audit(j,iso(16,18)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
});

it('requires the exact expiry session rather than merely a later calendar date',()=>{
 const missing=sessions.filter(s=>s.sessionDate!=='2026-11-30').concat({sessionDate:'2026-12-01',openAt:'2026-12-01T03:45:00Z',closeAt:'2026-12-01T10:00:00Z',sourceRecordId:'LATER_FIXTURE'});
 const r=audit(evidence(),asOf,policy,missing);
 assert.equal(r.status,'WAITING_FOR_RECONCILIATION');
 assert.ok(r.reasons.includes('EXPIRY_SESSION_COVERAGE_UNVERIFIED'));
 assert.equal(r.declaredTradingSessionsUntilExpiry,null);
});
it('rejects openings at the declared closing instant',()=>{
 const j=add(emptyAdaptivePositionalPaperJournal(),'close-open',{...open,at:'2026-11-16T10:00:00Z'} as PositionalPaperEvent);
 assert.ok(audit(j,'2026-11-16T10:00:00Z').errors.includes('PAPER_OPEN_OUTSIDE_DECLARED_SESSION'));
});
it('rejects quotes observed or received outside the same declared active session',()=>{
 for(const [observedAt,receivedAt] of [
  ['2026-11-16T10:00:00Z','2026-11-16T10:00:00Z'],
  ['2026-11-16T09:59:00Z','2026-11-16T10:00:00Z'],
  ['2026-11-16T09:59:00Z','2026-11-17T04:00:00Z'],
  ['2026-11-17T03:44:00Z','2026-11-17T04:00:00Z']
 ]){
  const j=add(journalBase(),'bad-quote',{kind:'OPTION_L1_OBSERVED',at:receivedAt,quote:bid(observedAt)});
  assert.ok(audit(j,receivedAt).errors.includes('OPTION_L1_OUTSIDE_DECLARED_SESSION'));
 }
});

describe('Post-fill and recovery quote causal boundaries',()=>{
 it('residual cannot reuse consumed quote after a fresh simulated snapshot',()=>{
  let j=evidence();
  j=add(j,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'X',quantity:130,reason:'TEST'});
  j=add(j,'post',{kind:'OPTION_L1_OBSERVED',at:iso(16,13),quote:bid(iso(16,13))});
  j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),requestId:'X',quantity:65,quoteObservedAt:iso(16,13),bid:105});
  j=add(j,'snapshot2',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,15),snapshot:snap(iso(16,15),65)});
  const blocked=audit(j,iso(16,15));
  assert.equal(blocked.status,'WAITING_FOR_RECONCILIATION');assert.equal(blocked.simulatedStressedLossINR,null);
  assert.equal(blocked.paperRemainingQuantity,65);assert.ok(blocked.reasons.includes('OPTION_BID_MISSING_OR_STALE'));
  j=add(j,'delayed',{kind:'OPTION_L1_OBSERVED',at:iso(16,16),quote:bid(iso(16,14),106,65)});
  assert.equal(audit(j,iso(16,16)).status,'WAITING_FOR_RECONCILIATION');
  j=add(j,'fresh',{kind:'OPTION_L1_OBSERVED',at:iso(16,17),quote:bid(iso(16,17),106,65)});
  assert.equal(audit(j,iso(16,17)).status,'PAPER_PARTIAL_EXIT');
  const finished=add(j,'fill2',{kind:'SIMULATED_EXIT_FILL',at:iso(16,17),requestId:'X',quantity:65,quoteObservedAt:iso(16,17),bid:106});
  assert.equal(audit(finished,iso(16,17)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
 });
 it('restart with pending request discards old first-quote watermark without cancelling request',()=>{
  let j=evidence();
  j=add(j,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'X',quantity:130,reason:'TEST'});
  j=add(j,'before',{kind:'OPTION_L1_OBSERVED',at:iso(16,13),quote:bid(iso(16,13))});
  j=add(j,'restart',{kind:'RECOVERY_STARTED',at:iso(16,14)});
  j=add(j,'snapshot2',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,15),snapshot:snap(iso(16,15),130)});
  j=add(j,'sameBoundary',{kind:'OPTION_L1_OBSERVED',at:iso(16,15),quote:bid(iso(16,14))});
  const stale=audit(j,iso(16,15));assert.equal(stale.status,'WAITING_FOR_RECONCILIATION');assert.equal(stale.openExitRequestQuantity,130);
  j=add(j,'fresh',{kind:'OPTION_L1_OBSERVED',at:iso(16,16),quote:bid(iso(16,16))});
  assert.equal(audit(j,iso(16,16)).status,'PAPER_EXIT_REVIEW_PENDING');
  j=add(j,'fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,16),requestId:'X',quantity:130,quoteObservedAt:iso(16,16),bid:105});
  assert.equal(audit(j,iso(16,16)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
 });
});

describe('Pending paper exit first-quote readiness',()=>{
 it('distinguishes pending request from first eligible quote readiness',()=>{
  let j=evidence();
  j=add(j,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'X',quantity:130,reason:'TEST'});
  assert.ok(audit(j,iso(16,12)).reasons.includes('EXIT_REVIEW_AWAITING_FIRST_ELIGIBLE_QUOTE'));
  j=add(j,'first',{kind:'OPTION_L1_OBSERVED',at:iso(16,13),quote:bid(iso(16,13))});
  assert.equal(audit(j,iso(16,13)).reasons.some(r=>r.startsWith('EXIT_REVIEW_')),false);
  assert.equal(audit(j,iso(16,14)).reasons.some(r=>r.startsWith('EXIT_REVIEW_')),false);
  const expired=audit(j,iso(16,15));
  assert.ok(expired.reasons.includes('EXIT_REVIEW_FIRST_QUOTE_EXPIRED'));
  assert.equal(expired.openExitRequestQuantity,130);
  assert.equal(expired.executionAuthorized,false);
 });
 it('does not reprice a missed first quote to a newer favorable bid',()=>{
  let j=evidence();
  j=add(j,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'X',quantity:130,reason:'TEST'});
  const first='2026-11-16T04:13:00Z',later='2026-11-16T04:13:30Z';
  j=add(j,'first',{kind:'OPTION_L1_OBSERVED',at:first,quote:bid(first,105)});
  j=add(j,'later',{kind:'OPTION_L1_OBSERVED',at:later,quote:bid(later,120)});
  const r=audit(j,later);assert.ok(r.reasons.includes('EXIT_REVIEW_FIRST_QUOTE_SUPERSEDED'));
  assert.equal(r.openExitRequestQuantity,130);
  const invalid=add(j,'optimistic',{kind:'SIMULATED_EXIT_FILL',at:later,requestId:'X',quantity:130,quoteObservedAt:later,bid:120});
  assert.equal(audit(invalid,later).status,'INVALID_JOURNAL');
 });
 it('insufficient full residual depth is a review blocker, not automatic partial exit',()=>{
  let j=evidence();
  j=add(j,'request',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'X',quantity:65,reason:'TEST'});
  j=add(j,'thin',{kind:'OPTION_L1_OBSERVED',at:iso(16,13),quote:bid(iso(16,13),105,65)});
  const r=audit(j,iso(16,13));assert.ok(r.reasons.includes('EXIT_REVIEW_FIRST_QUOTE_DEPTH_INSUFFICIENT'));
  assert.equal(r.paperRemainingQuantity,130);assert.equal(r.openExitRequestQuantity,65);
 });
});


describe('Causal simulated close clearance',()=>{
 function closedJournal(){
  let j=evidence();
  j=add(j,'close-review',{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at:iso(16,12),requestId:'CLOSE',quantity:130,reason:'TEST'});
  j=add(j,'close-quote',{kind:'OPTION_L1_OBSERVED',at:iso(16,13),quote:bid(iso(16,13))});
  return add(j,'close-fill',{kind:'SIMULATED_EXIT_FILL',at:iso(16,14),requestId:'CLOSE',quantity:130,quoteObservedAt:iso(16,13),bid:105});
 }
 const clear=(captured:string)=>snap(captured,0,{protectionStatus:'CANCELLED',protectedQuantity:0,protectionOrderId:null,stopTrigger:null});
 it('accepts delayed fresh post-fill capture without treating receipt time as capture time',()=>{
  let j=closedJournal();
  j=add(j,'clear',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,17),snapshot:clear(iso(16,15))});
  assert.equal(audit(j,iso(16,17)).status,'PAPER_CLOSED_RECONCILED');
  j=add(j,'later-mark',{kind:'OPTION_L1_OBSERVED',at:iso(16,18),quote:bid(iso(16,18))});
  assert.equal(audit(j,iso(16,18)).status,'PAPER_CLOSED_RECONCILED');
  assert.equal(audit(j,iso(16,26)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
 });
 it('rejects same-fill and same-restart captures for closed clearance',()=>{
  let j=closedJournal();
  j=add(j,'same-fill',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,15),snapshot:clear(iso(16,14))});
  assert.equal(audit(j,iso(16,15)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
  j=add(j,'restart',{kind:'RECOVERY_STARTED',at:iso(16,16)});
  j=add(j,'same-restart',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,16),snapshot:clear(iso(16,16))});
  const blocked=audit(j,iso(16,16));
  assert.equal(blocked.status,'PAPER_CLOSED_PENDING_RECONCILIATION');
  assert.equal(blocked.recoveredAfterRestart,false);
  assert.ok(blocked.reasons.includes('MOCK_BROKER_RECONCILIATION_MISSING_OR_STALE'));
  j=add(j,'fresh',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,18),snapshot:clear(iso(16,17))});
  const r=audit(j,iso(16,18));assert.equal(r.status,'PAPER_CLOSED_RECONCILED');
  assert.equal(r.recoveredAfterRestart,true);assert.equal(r.executionAuthorized,false);
 });
 it('does not clear a contradictory or competing-sell snapshot after close',()=>{
  for(const patch of [{netLongQuantity:65},{netShortQuantity:65},{unresolvedOtherSellOrders:1},{protectedQuantity:65},{protectionStatus:'ACTIVE_NATIVE_SELL' as const}]){
   const j=add(closedJournal(),'contradiction',{kind:'MOCK_BROKER_SNAPSHOT',at:iso(16,16),snapshot:{...clear(iso(16,15)),...patch}});
   assert.equal(audit(j,iso(16,16)).status,'PAPER_CLOSED_PENDING_RECONCILIATION');
  }
 });
});
