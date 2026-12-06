import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePaperReviewLedger} from '../../lib/paperReviewLedger.js';
const row={positionId:'leg-a',openedAt:'2026-12-01T10:00:00+05:30',closedAt:'2026-12-06T10:00:00+05:30',symbol:'NIFTY',strategyName:'paper',legLabel:'',entryPrice:100,exitPrice:0,modeledGrossPnl:-5000,reason:'Manual close',historicalReviewState:'PENDING'};
const hash='a'.repeat(64);
const page={snapshotHash:hash,source:'LOCAL_MODELED_SETTLEMENT_RECEIPTS',status:'LOCAL_LEDGER',legacyReviewOwnerCertified:false,brokerFillVerified:false,feesVerified:false,orderAuthorized:false,capitalReleaseAuthorized:false,totalRows:1,hasMore:false,items:[row]};
test('detailed receipt parser accepts zero exit and signed modeled gross P&L',()=>{
 assert.deepEqual(parsePaperReviewLedger(page,20,0),{items:[row],totalRows:1,hasMore:false,snapshotHash:hash});
 assert.deepEqual(parsePaperReviewLedger({...page,totalRows:0,items:[]},20,0),{items:[],totalRows:0,hasMore:false,snapshotHash:hash});
 assert.deepEqual(parsePaperReviewLedger({...page,items:[]},20,20),{items:[],totalRows:1,hasMore:false,snapshotHash:hash});
});
test('detailed receipt parser refuses malformed pagination and incomplete pages',()=>{
 for(const raw of [{...page,hasMore:true},{...page,totalRows:2},{...page,totalRows:1001},{...page,items:[]},{...page,totalRows:'1'},{...page,status:'UNAVAILABLE'}])assert.equal(parsePaperReviewLedger(raw,20,0),null);
 assert.equal(parsePaperReviewLedger(page,101,0),null);assert.equal(parsePaperReviewLedger(page,20,-1),null);
});
test('detailed receipt parser refuses missing or asserted authority flags',()=>{
 for(const k of ['legacyReviewOwnerCertified','brokerFillVerified','feesVerified','orderAuthorized','capitalReleaseAuthorized']){
  assert.equal(parsePaperReviewLedger({...page,[k]:true},20,0),null);
  assert.equal(parsePaperReviewLedger({...page,[k]:undefined},20,0),null);
 }
});
test('detailed receipt parser rejects invalid rows, duplicate lifetimes and reversed chronology',()=>{
 for(const bad of [{...row,positionId:''},{...row,openedAt:'invalid'},{...row,closedAt:'2026-11-30'},{...row,entryPrice:0},{...row,exitPrice:-1},{...row,modeledGrossPnl:Infinity},{...row,historicalReviewState:'VERIFIED'},{...row,reason:' '}])
  assert.equal(parsePaperReviewLedger({...page,items:[bad]},20,0),null);
 assert.equal(parsePaperReviewLedger({...page,totalRows:2,items:[row,row]},20,0),null);
 assert.equal(parsePaperReviewLedger({...page,totalRows:2,items:[row,{...row,positionId:'b',closedAt:'2026-12-07T10:00:00+05:30'}]},20,0),null);
});

test('ledger parser requires exact expected snapshot and valid hash',()=>{
 assert.equal(parsePaperReviewLedger(page,20,0,'b'.repeat(64)),null);
 assert.equal(parsePaperReviewLedger({...page,snapshotHash:'invalid'},20,0),null);
 assert.equal(parsePaperReviewLedger({...page,snapshotHash:undefined},20,0),null);
 assert.equal(parsePaperReviewLedger(page,20,0,hash)?.snapshotHash,hash);
});
