import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePaperReviewSummary} from '../../lib/paperReviewSummary.js';
const summary={source:'LOCAL_MODELED_SETTLEMENT_RECEIPTS',legacyReviewOwnerCertified:false,brokerFillVerified:false,orderAuthorized:false,capitalReleaseAuthorized:false,status:'LOCAL_RECEIPTS_PRESENT',receiptCount:3,pendingCount:2,matchingLegacyReviewCount:1};
test('browser review summary accepts bounded complete historical counts and explicit empty state',()=>{
 assert.deepEqual(parsePaperReviewSummary(summary),{receiptCount:3,pendingCount:2,matchingLegacyReviewCount:1});
 assert.deepEqual(parsePaperReviewSummary({...summary,status:'EMPTY',receiptCount:0,pendingCount:0,matchingLegacyReviewCount:0}),{receiptCount:0,pendingCount:0,matchingLegacyReviewCount:0});
});
test('browser review summary rejects inconsistent, unavailable, oversized or coerced counts',()=>{
 for(const r of [null,[],{...summary,pendingCount:1},{...summary,receiptCount:1001},{...summary,pendingCount:'2'},{...summary,pendingCount:-1},{...summary,receiptCount:NaN},{...summary,status:'UNAVAILABLE'},{...summary,status:'EMPTY'}])assert.equal(parsePaperReviewSummary(r),null);
});
test('browser review summary refuses missing or affirmative authority flags',()=>{
 for(const k of ['legacyReviewOwnerCertified','brokerFillVerified','orderAuthorized','capitalReleaseAuthorized']){
  assert.equal(parsePaperReviewSummary({...summary,[k]:true}),null);
  assert.equal(parsePaperReviewSummary({...summary,[k]:undefined}),null);
 }
 assert.equal(parsePaperReviewSummary({...summary,source:'BROKER_FILL'}),null);
});
