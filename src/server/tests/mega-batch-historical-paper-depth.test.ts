import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {parseNativeHistoricalBars,archiveNativeBars,readNativeBars,historicalWindow,validateBar} from '../engine/historicalCandleArchive.js';
import {simulateDepthRoundTrip} from '../engine/paperDepthFill.js';
const now=Date.parse('2026-12-01T05:00:00Z'),day='2026-11-30',key='NSE_INDEX|Nifty 50';
const a=['2026-11-30T09:15:00+05:30',100,110,90,105,0];
const b=['2026-11-30T09:30:00+05:30',105,112,104,110,null];
const raw=(candles:unknown[])=>({status:'success',data:{candles}});
test('native historical parser canonicalizes clocks, sorts, keeps real zero and missing volume distinct',()=>{
 const rows=parseNativeHistoricalBars(raw([b,a,a]),'15minute',day,day,now);
 assert.ok(rows);assert.equal(rows.length,2);assert.equal(rows[0].timestamp,'2026-11-30T03:45:00.000Z');
 assert.equal(rows[0].volume,0);assert.equal(rows[1].volume,null);
});
test('reject impossible dates, invalid OHLC, conflicting duplicates and out-of-range bars',()=>{
 assert.equal(historicalWindow('2026-02-30',day,now),null);
 assert.equal(historicalWindow(day,'2026-11-29',now),null);
 assert.equal(validateBar(['2026-11-31T09:15:00+05:30',100,110,90,105,0]),null);
 for(const row of [[a[0],100,99,90,105,0],[a[0],100,110,106,105,0],[a[0],100,110,90,105,-1],
 [a[0],100,110,90,Infinity,0],['2026-11-29T09:15:00+05:30',100,110,90,105,0]])
  assert.equal(parseNativeHistoricalBars(raw([row]),'15minute',day,day,now),null);
 assert.equal(parseNativeHistoricalBars(raw([a,[a[0],100,111,90,105,0]]),'15minute',day,day,now),null);
});
test('forming bars never enter historical archive',()=>{
 const at=Date.parse('2026-11-30T09:35:00+05:30');
 const rows=parseNativeHistoricalBars(raw([b,a]),'15minute',day,day,at);
 assert.equal(rows?.length,1);
});
test('same instrument/time in different intervals stays isolated; duplicates idempotent; conflicting batch rolls back',()=>{
 const db=new Database(':memory:');try{
  const rows=parseNativeHistoricalBars(raw([a,b]),'15minute',day,day,now)!;
  assert.deepEqual(archiveNativeBars(db,key,'15minute',rows),{inserted:2,existing:0});
  assert.deepEqual(archiveNativeBars(db,key,'15minute',rows),{inserted:0,existing:2});
  assert.deepEqual(archiveNativeBars(db,key,'5minute',[rows[0]]),{inserted:1,existing:0});
  assert.equal(readNativeBars(db,key,'5minute',day,day,now).length,1);
  const newRow={...rows[0],timestamp:'2026-11-30T04:15:00.000Z'};
  assert.equal(archiveNativeBars(db,key,'15minute',[newRow,{...rows[0],high:111}]),null);
  assert.equal(readNativeBars(db,key,'15minute',day,day,now).length,2);
  assert.equal(readNativeBars(db,'OTHER|1','15minute',day,day,now).length,0);
 }finally{db.close();}
});
const book=(bid:number,ask:number,bid_qty=65,ask_qty=65)=>({bid,ask,bid_qty,ask_qty});
test('round trip uses ask for buys and bid for sells; per-leg-side fees are explicit',()=>{
 const x=simulateDepthRoundTrip([{action:'BUY',quantity:65,entry:book(99,100),exit:book(110,111)},
 {action:'SELL',quantity:65,entry:book(40,41),exit:book(35,36)}],0,2000);
 assert.ok(x);assert.equal(x.grossPaise,91000);assert.equal(x.feePaise,8000);assert.equal(x.netPaise,83000);
 assert.equal(x.brokerFillVerified,false);assert.equal(x.statutoryCostsVerified,false);assert.equal(x.orderAuthorized,false);
});
test('reject shallow side, crossed book, invalid quantity and adverse slippage cannot improve PnL',()=>{
 const leg={action:'BUY' as const,quantity:65,entry:book(99,100),exit:book(110,111)};
 assert.equal(simulateDepthRoundTrip([{...leg,entry:book(99,100,65,64)}],0,2000),null);
 assert.equal(simulateDepthRoundTrip([{...leg,exit:book(110,109)}],0,2000),null);
 assert.equal(simulateDepthRoundTrip([{...leg,quantity:0}],0,2000),null);
 assert.equal(simulateDepthRoundTrip([leg],-1,2000),null);
 assert.ok(simulateDepthRoundTrip([leg],100,2000)!.netPaise<simulateDepthRoundTrip([leg],0,2000)!.netPaise);
});
