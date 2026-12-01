import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {deriveAdaptivePaperEntry,createAdaptivePaperSignalEntry,readAdaptivePaperSignalEntry,initAdaptivePaperSignalEntry} from '../engine/ema15m/adaptivePaperSignalEntry.js';
import {initDurablePositionalPaperScenario,listPositionalPaperScenarios} from '../engine/ema15m/durablePositionalPaperScenario.js';
const decision='2026-11-20T06:15:00.000Z',now=Date.parse('2026-11-20T06:16:00Z');
const principal={userId:'owner-a',sessionVersion:2},other={userId:'owner-b',sessionVersion:2};
const policy={maxSnapshotAgeMinutes:10,maxQuoteAgeMinutes:10,minDeclaredSessionsBeforeExpiry:2,maximumStressedLossINR:10000,overnightGapStressPercent:25,maxSimulatedFillDelaySeconds:60};
function fixture(){
 const sessions=[] as any[],candles=[] as any[];
 let last=25000;
 for(let day=0;day<15;day++){
  const d=new Date(Date.UTC(2026,10,6+day)).toISOString().slice(0,10);
  sessions.push({sessionDate:d,openAt:d+'T09:15:00+05:30',closeAt:d+'T15:30:00+05:30',sourceRecordId:'SIMULATED_'+d});
  for(let i=0;i<(day===14?10:25);i++){
   const c=last+7;
   candles.push({timestamp:new Date(Date.UTC(2026,10,6+day,3,45+i*15)).toISOString(),open:last,high:c+12,low:last-12,close:c,isClosed:true});last=c;
  }
 }
 const expiry='2026-11-27',underlying='NSE_INDEX|Nifty 50',key='NSE_FO|123',strike=Math.round(last/50)*50;
 sessions.push({sessionDate:expiry,openAt:expiry+'T09:15:00+05:30',closeAt:expiry+'T15:30:00+05:30',sourceRecordId:'SIMULATED_EXPIRY'});
 return {source:'SIMULATED_ADAPTIVE_REPLAY',instrument:'NIFTY',horizon:'1W',decisionAt:decision,candles,chainObservedAt:'2026-11-20T06:14:40Z',chainAvailableAt:'2026-11-20T06:14:50Z',
  brokerContracts:[{underlying_symbol:'NIFTY',underlying_key:underlying,segment:'NSE_FO',instrument_type:'CE',strike_price:strike,expiry,instrument_key:key,trading_symbol:'NIFTY FIXTURE CE',lot_size:65,tick_size:5}],
  chainByExpiry:{[expiry]:[{expiry,underlying_key:underlying,underlying_spot_price:last,strike_price:strike,call_options:{instrument_key:key,market_data:{bid_price:199,ask_price:200,bid_qty:1000,ask_qty:1000,volume:20000,oi:300000},option_greeks:{delta:.59,theta:-4,iv:18}}}]},
  nextQuote:{source:'SIMULATED_NEXT_L1',observedAt:'2026-11-20T06:15:10Z',availableAt:'2026-11-20T06:15:12Z',instrumentKey:key,bid:204,ask:205,bidQty:1000,askQty:1000},
  lots:1,maxPaidDebitPaise:1400000,initialStopPercent:20,policy,sessions};
}
function init(db:Database.Database){
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER);INSERT INTO users VALUES('owner-a',1,2),('owner-b',1,2)");
 initDurablePositionalPaperScenario(db);initAdaptivePaperSignalEntry(db);
}
test('direction, exact horizon, contract, quantity and later ask are derived from explicit simulated fixture',()=>{
 const r=deriveAdaptivePaperEntry(fixture(),now);
 assert.equal(r.status,'READY');if(r.status!=='READY')throw Error('expected ready');
 assert.equal(r.summary.regime,'TREND_UP');assert.equal(r.summary.optionType,'CE');
 assert.equal(r.summary.assumedEntryAsk,205);assert.equal(r.summary.assumedDebitPaise,1332500);
 assert.equal(r.scenarioInput.opening.initialStop,164);assert.equal(r.orderAuthorized,false);
 assert.equal(r.marketEvidenceAuthenticated,false);
});
test('reject stale chain, forming candle, interior gap, wrong next quote, shallow depth and same-decision fill',()=>{
 const base=fixture();
 for(const f of [{...base,chainAvailableAt:'2026-11-20T06:15:01Z'},
 {...base,chainObservedAt:'2026-11-20T06:00:00Z'},
 {...base,candles:base.candles.map((c,i)=>i===10?{...c,isClosed:false}:c)},
 {...base,candles:base.candles.filter((_,i)=>i!==10)},
 {...base,nextQuote:{...base.nextQuote,instrumentKey:'NSE_FO|999'}},
 {...base,nextQuote:{...base.nextQuote,askQty:64}},
 {...base,nextQuote:{...base.nextQuote,observedAt:decision}},
 {...base,nextQuote:{...base.nextQuote,availableAt:'2026-11-20T06:16:01Z'}}])assert.equal(deriveAdaptivePaperEntry(f,now).status,'INVALID');
});
test('no eligible contract or post-decision debit over budget creates no trade',()=>{
 const f=fixture();
 assert.equal(deriveAdaptivePaperEntry({...f,horizon:'2W'},now).status,'NO_TRADE');
 assert.equal(deriveAdaptivePaperEntry({...f,maxPaidDebitPaise:1310000},now).status,'NO_TRADE');
 const chop={...f,candles:f.candles.map((c,i)=>({...c,open:25000,close:25000+(i%2?5:-5),high:25020,low:24980}))};
 assert.equal(deriveAdaptivePaperEntry(chop,now).status,'NO_TRADE');
});
test('scenario and signal receipt persist atomically, same owner decision cannot be reused under new ID',()=>{
 const db=new Database(':memory:');init(db);
 try{
  const f=fixture(),r=createAdaptivePaperSignalEntry(db,principal,'signal-a',f,now);
  assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('expected scenario');
  assert.equal(r.report.status,'WAITING_FOR_RECONCILIATION');
  assert.equal(r.assumedPaidDebitPaise,1332500);
  assert.equal(createAdaptivePaperSignalEntry(db,principal,'signal-b',f,now).status,'CONFLICT');
  assert.equal((listPositionalPaperScenarios(db,principal,now) as any).items.length,1);
  assert.equal(readAdaptivePaperSignalEntry(db,principal,'signal-a').status,'OK');
  assert.equal(readAdaptivePaperSignalEntry(db,other,'signal-a').status,'DENIED');
  assert.equal(createAdaptivePaperSignalEntry(db,{...principal,sessionVersion:1},'revoked',f,now).status,'DENIED');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM positional_paper_signal_entry_v1').get() as any).n,1);
 }finally{db.close();}
});
test('receipt write failure rolls back newly created scenario',()=>{
 const db=new Database(':memory:');init(db);
 try{
  db.exec("CREATE TRIGGER reject_signal BEFORE INSERT ON positional_paper_signal_entry_v1 BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
  assert.equal(createAdaptivePaperSignalEntry(db,principal,'signal-a',fixture(),now).status,'UNAVAILABLE');
  assert.equal((listPositionalPaperScenarios(db,principal,now) as any).items.length,0);
 }finally{db.close();}
});
