import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseOwnerReviewCoverage} from '../../lib/ownerReviewCoverage.js';
const base={source:'LOCAL_MODELED_REVIEW_PROJECTION',legacyReviewOwnerCertified:false,brokerFillVerified:false,feesVerified:false,orderAuthorized:false,capitalReleaseAuthorized:false,status:'LOCAL_COVERAGE_COMPLETE',receiptCount:3,matchingCount:3,missingCount:0,conflictCount:0,orphanCount:0};
test('owner review coverage accepts complete and explicit empty snapshots',()=>{
 assert.deepEqual(parseOwnerReviewCoverage(base,200),{status:'LOCAL_COVERAGE_COMPLETE',receiptCount:3,matchingCount:3,missingCount:0,conflictCount:0,orphanCount:0});
 assert.equal(parseOwnerReviewCoverage({...base,receiptCount:0,matchingCount:0},200)?.receiptCount,0);
});
test('owner review coverage distinguishes incomplete from conflict and validates HTTP status',()=>{
 const incomplete={...base,status:'INCOMPLETE',matchingCount:2,missingCount:1};
 assert.equal(parseOwnerReviewCoverage(incomplete,200)?.status,'INCOMPLETE');
 assert.equal(parseOwnerReviewCoverage(incomplete,409),null);
 const conflict={...base,status:'CONFLICT',matchingCount:1,missingCount:1,conflictCount:1,orphanCount:2};
 assert.equal(parseOwnerReviewCoverage(conflict,409)?.orphanCount,2);
 assert.equal(parseOwnerReviewCoverage(conflict,200),null);
 const orphan={...base,status:'CONFLICT',receiptCount:0,matchingCount:0,orphanCount:1};
 assert.equal(parseOwnerReviewCoverage(orphan,409)?.status,'CONFLICT');
});
test('owner review coverage rejects missing authority flags and incorrect sources',()=>{
 for(const key of ['legacyReviewOwnerCertified','brokerFillVerified','feesVerified','orderAuthorized','capitalReleaseAuthorized']){
  assert.equal(parseOwnerReviewCoverage({...base,[key]:true},200),null);
  assert.equal(parseOwnerReviewCoverage({...base,[key]:undefined},200),null);
 }
 assert.equal(parseOwnerReviewCoverage({...base,source:'BROKER_FILL'},200),null);
});
test('owner review coverage rejects inconsistent totals, unsafe counts and false complete status',()=>{
 for(const raw of [null,[],{...base,matchingCount:2},{...base,receiptCount:1001},{...base,matchingCount:'3'},{...base,missingCount:-1},{...base,missingCount:NaN},{...base,status:'INCOMPLETE'},{...base,status:'UNAVAILABLE'},{...base,orphanCount:1},{...base,matchingCount:2,missingCount:1}]){
  assert.equal(parseOwnerReviewCoverage(raw,200),null);
 }
 assert.equal(parseOwnerReviewCoverage({...base,status:'CONFLICT',receiptCount:1000,matchingCount:1000,orphanCount:1},409),null);
 assert.equal(parseOwnerReviewCoverage(base,503),null);
});
