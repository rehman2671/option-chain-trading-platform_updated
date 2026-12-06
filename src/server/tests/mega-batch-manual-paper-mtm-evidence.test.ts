import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {PaperPosition,OptionChainSnapshot,OptionContract} from '../../types.js';
import {deriveManualPaperMark,manualPaperSnapshotExpiry} from '../engine/manualPaperMtmEvidence.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
const pos:PaperPosition={id:'leg',symbol:'NIFTY',strategyName:'paper',strikePrice:25000,type:'CE',action:'BUY',quantity:50,lotSize:50,
 entryPrice:100,currentPrice:75,pnl:-1250,pnlPercent:-25,status:'OPEN',openedAt:'2026-12-01T10:00:00+05:30',expiry:'2026-12-24',stopLoss:80,targetPrice:130};
function chain(price=120,mode:'PRACTICE'|'LIVE'='PRACTICE'):OptionChainSnapshot{
 const ce={strikePrice:25000,type:'CE',ltp:price,available:true,ltpAvailable:true,quoteSource:mode==='PRACTICE'?'PRACTICE':'UPSTOX_CHAIN_UNTIMED'} as OptionContract;
 const pe={...ce,type:'PE',ltp:60} as OptionContract;
 return {symbol:'NIFTY',selectedExpiry:pos.expiry,providerMode:mode,isBrokerConnected:true,timestamp:new Date(now).toISOString(),strikes:[{strikePrice:25000,ce,pe}]} as OptionChainSnapshot;
}
test('manual paper MTM refuses nearest-expiry, ambiguous CURRENT and wrong symbol instead of repricing stored leg',()=>{
 assert.equal(manualPaperSnapshotExpiry(pos),'2026-12-24');
 assert.equal(manualPaperSnapshotExpiry({...pos,expiry:'CURRENT'}),null);
 assert.equal(manualPaperSnapshotExpiry({...pos,expiry:'2026-02-30'}),null);
 assert.equal(deriveManualPaperMark(pos,{...chain(),selectedExpiry:'2026-12-10'},now),null);
 assert.equal(deriveManualPaperMark(pos,{...chain(),symbol:'BANKNIFTY'},now),null);
 assert.equal(deriveManualPaperMark({...pos,expiry:'2026-12-01'},{...chain(),selectedExpiry:'2026-12-01'},now),null);
});
test('stale or missing snapshots never retrigger risk checks on retained stop-loss price',()=>{
 assert.equal(deriveManualPaperMark(pos,null,now),null);
 assert.equal(deriveManualPaperMark(pos,{...chain(75),timestamp:new Date(now-15001).toISOString()},now),null);
 assert.equal(deriveManualPaperMark(pos,{...chain(75),timestamp:new Date(now+1).toISOString()},now),null);
 assert.equal(deriveManualPaperMark(pos,{...chain(75),strikes:[]},now),null);
 assert.equal(deriveManualPaperMark(pos,chain(120),now)?.autoCloseReason,null);
});
test('fresh exact modeled CE and PE marks compute signed P&L and practice-only risk settlement',()=>{
 assert.deepEqual(deriveManualPaperMark(pos,chain(75),now),{currentPrice:75,pnl:-1250,source:'PRACTICE_MODELED',autoCloseReason:'Stop Loss Hit'});
 assert.equal(deriveManualPaperMark(pos,chain(130),now)?.autoCloseReason,'Target Hit');
 const short={...pos,action:'SELL' as const,type:'PE' as const,stopLoss:120,targetPrice:60};
 assert.deepEqual(deriveManualPaperMark(short,chain(),now),{currentPrice:60,pnl:2000,source:'PRACTICE_MODELED',autoCloseReason:'Target Hit'});
});
test('untimed live chain evidence remains indicative and cannot auto settle a paper stop or target',()=>{
 assert.deepEqual(deriveManualPaperMark(pos,chain(75,'LIVE'),now),{currentPrice:75,pnl:-1250,source:'UNTIMED_CHAIN_INDICATIVE',autoCloseReason:null});
 assert.equal(deriveManualPaperMark(pos,chain(140,'LIVE'),now)?.autoCloseReason,null);
 assert.equal(deriveManualPaperMark(pos,{...chain(75,'LIVE'),isBrokerConnected:false},now),null);
});
test('unavailable, duplicated, wrong-side or unverified chain contracts suppress mutation',()=>{
 const s=chain(75),row=s.strikes[0];
 for(const ce of [{...row.ce,available:false},{...row.ce,ltpAvailable:false},{...row.ce,quoteSource:'UNVERIFIED' as const},{...row.ce,type:'PE' as const},{...row.ce,strikePrice:25100},{...row.ce,ltp:NaN}]){
  assert.equal(deriveManualPaperMark(pos,{...s,strikes:[{...row,ce}]},now),null);
 }
 assert.equal(deriveManualPaperMark(pos,{...s,strikes:[row,row]},now),null);
});
