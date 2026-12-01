import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initDurablePositionalPaperScenario,createPositionalPaperScenario,readPositionalPaperScenario,appendPositionalPaperScenario} from '../engine/ema15m/durablePositionalPaperScenario.js';
import {initNativePaperObservationArchive,captureNativePaperObservation,readNativePaperObservations,parseNativePaperObservation,type NativePaperQuoteProvider} from '../engine/ema15m/nativePaperObservationArchive.js';
const now=Date.parse('2026-11-25T04:30:00Z'),key='NSE_FO|123',principal={userId:'owner-a',sessionVersion:2},other={userId:'owner-b',sessionVersion:2};
const stamp=(offset=0)=>new Date(now+offset).toISOString();
const raw=()=>({instrumentKey:key,source:'UPSTOX_FULL_MARKET_QUOTE_V3_LTP',bookSource:'UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5',
 price:102,exchangeTimestamp:stamp(-3000),snapshotTimestamp:stamp(-1000),bestBidPrice:101,bestAskPrice:103,bestBidQuantity:130,bestAskQuantity:130});
async function fixture(fn:(db:Database.Database,p:NativePaperQuoteProvider,scenario:any)=>Promise<void>){
 const db=new Database(':memory:'),old=process.env.BROKER_PREPARATION_OWNER_MAP;
 try{
  process.env.BROKER_PREPARATION_OWNER_MAP=JSON.stringify([{ownerId:'owner-a',accountId:'account-a'},{ownerId:'owner-b',accountId:'account-b'}]);
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER,session_version INTEGER);INSERT INTO users VALUES('owner-a',1,2),('owner-b',1,2)");
  initDurablePositionalPaperScenario(db);initNativePaperObservationArchive(db);
  const scenario=createPositionalPaperScenario(db,principal,'scenario-a',{horizon:'1W',optionType:'CE',maxPaidDebitPaise:1400000,
   policy:{maxSnapshotAgeMinutes:10,maxQuoteAgeMinutes:10,minDeclaredSessionsBeforeExpiry:2,maximumStressedLossINR:10000,overnightGapStressPercent:25,maxSimulatedFillDelaySeconds:60},
   sessions:['2026-11-25','2026-11-26','2026-12-02'].map(d=>({sessionDate:d,openAt:d+'T09:15:00+05:30',closeAt:d+'T15:30:00+05:30',sourceRecordId:'SIMULATED_'+d})),
   opening:{at:stamp(-1800000),instrumentKey:key,expiry:'2026-12-02',lotSize:65,quantity:130,entryAsk:100,initialStop:80}},now);
  assert.equal(scenario.status,'OK');
  const p:NativePaperQuoteProvider={getLiveConnectionStatus:()=>({isConnected:true,userId:'account-a'}),getBrokerAuthEpoch:()=>2,getLiveOptionQuote:async k=>{assert.equal(k,key);return raw();}};
  await fn(db,p,scenario);
 }finally{db.close();if(old===undefined)delete process.env.BROKER_PREPARATION_OWNER_MAP;else process.env.BROKER_PREPARATION_OWNER_MAP=old;}
}
test('native depth and trade clocks validated independently; thin depth recorded as unavailable for full residual',()=>{
 const q=parseNativePaperObservation(raw(),key,130,now);assert.ok(q);assert.equal(q.fullResidualBidDepth,true);
 assert.equal(parseNativePaperObservation({...raw(),bestBidQuantity:65},key,130,now)?.fullResidualBidDepth,false);
 for(const r of [{...raw(),bookSource:'PRACTICE'},{...raw(),instrumentKey:'NSE_FO|999'},
 {...raw(),snapshotTimestamp:stamp(-10001)},{...raw(),snapshotTimestamp:stamp(1)},
 {...raw(),exchangeTimestamp:stamp(-500)},{...raw(),exchangeTimestamp:stamp(-30001)},
 {...raw(),bestBidPrice:104},{...raw(),bestAskQuantity:0},{...raw(),bestBidQuantity:'130'}])
  assert.equal(parseNativePaperObservation(r,key,130,now),null);
});
test('capture exact stored key and archive separately; duplicate snapshot cannot mutate journal',()=>fixture(async(db,p,scenario)=>{
 const v=await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now);
 assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('capture failed');
 assert.equal(v.journalMutated,false);assert.equal(v.orderAuthorized,false);assert.equal(v.brokerFillVerified,false);
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'CONFLICT');
 const r=readNativePaperObservations(db,principal,'scenario-a',now);assert.equal(r.status,'OK');
 if(r.status!=='OK')throw Error('read failed');
 assert.equal(r.observations.length,1);assert.equal(r.historicalOnly,true);
 assert.equal(JSON.stringify(r).includes('account-a'),false);
 const s=readPositionalPaperScenario(db,principal,'scenario-a',undefined,now);
 assert.equal(s.status,'OK');if(s.status!=='OK')throw Error('journal unavailable');
 assert.equal(s.revision,scenario.revision);assert.equal(s.tailHash,scenario.tailHash);
 assert.equal(readNativePaperObservations(db,other,'scenario-a',now).status,'DENIED');
}));
test('unmapped owner, revoked session and missing scenario cannot trigger provider read',()=>fixture(async(db,p)=>{
 let calls=0;p.getLiveOptionQuote=async()=>{calls++;return raw();};
 for(const who of [other,{...principal,sessionVersion:1}])assert.equal((await captureNativePaperObservation(db,who,p,'scenario-a',()=>now)).status,'DENIED');
 assert.equal((await captureNativePaperObservation(db,principal,p,'missing',()=>now)).status,'DENIED');assert.equal(calls,0);
}));
test('generation change or scenario revision change during native read prevents persistence',()=>fixture(async(db,p,s)=>{
 let epoch=2;p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveOptionQuote=async()=>{epoch++;return raw();};
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'CONFLICT');
 epoch=2;p.getLiveOptionQuote=async()=>{
  assert.equal(appendPositionalPaperScenario(db,principal,'scenario-a',{expectedRevision:s.revision,expectedTailHash:s.tailHash,eventId:'recovery',event:{kind:'RECOVERY_STARTED',at:stamp(-100)}},now).status,'OK');
  return raw();
 };
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'CONFLICT');
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM native_paper_observation_v1').get() as any).n,0);
}));
test('single-flight capture, bounded time and historical revision integrity',()=>fixture(async(db,p)=>{
 let resolve:(x:unknown)=>void=()=>{};
 p.getLiveOptionQuote=()=>new Promise(r=>{resolve=r;});
 const first=captureNativePaperObservation(db,principal,p,'scenario-a',()=>now);
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'BUSY');
 resolve(raw());assert.equal((await first).status,'OK');
 db.prepare("UPDATE native_paper_observation_v1 SET tail_hash='bad'").run();
 assert.equal(readNativePaperObservations(db,principal,'scenario-a',now).status,'UNAVAILABLE');
 p.getLiveOptionQuote=async()=>raw();let calls=0;
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now+16000*calls++)).status,'UNAVAILABLE');
}));

test('browser accepts stored native history only when every authority flag and chronology remain negative',()=>fixture(async(db,p)=>{
 const {parseNativePaperObservationHistory}=await import('../../components/NativePaperObservationPanel.js');
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'OK');
 const r=readNativePaperObservations(db,principal,'scenario-a',now);
 assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('unavailable');
 assert.equal(parseNativePaperObservationHistory(r,'scenario-a')?.length,1);
 assert.equal(parseNativePaperObservationHistory({...r,brokerFillVerified:true},'scenario-a'),null);
 assert.equal(parseNativePaperObservationHistory({...r,journalMutated:true},'scenario-a'),null);
 assert.equal(parseNativePaperObservationHistory(r,'other'),null);
 assert.equal(parseNativePaperObservationHistory({...r,observations:[...r.observations,...r.observations]},'scenario-a'),null);
}));

test('worker is opt-in, bounded by cadence and separates native observations from simulated journal',()=>fixture(async(db,p,s)=>{
 const {NativePaperObservationWorker,initNativePaperObservationWorker}=await import('../engine/ema15m/nativePaperObservationWorker.js');
 initNativePaperObservationWorker(db);
 let t=now,enabled=false,calls=0;
 p.getLiveOptionQuote=async()=>{calls++;return {...raw(),snapshotTimestamp:new Date(t-1000).toISOString(),exchangeTimestamp:new Date(t-3000).toISOString()};};
 const w=new NativePaperObservationWorker(db,p,()=>enabled,()=>t);
 await w.tick();assert.equal(calls,0);
 assert.equal(w.configure(principal,'scenario-a',true).status,'UNAVAILABLE');
 enabled=true;assert.equal(w.configure(other,'scenario-a',true).status,'DENIED');
 assert.equal(w.configure(principal,'scenario-a',true).status,'OK');
 await w.tick();await w.tick();assert.equal(calls,1);
 t+=60000;await w.tick();assert.equal(calls,2);
 const status=w.status(principal,'scenario-a');assert.equal(status.status,'OK');if(status.status!=='OK')throw Error('unavailable');
 assert.equal(status.attempts,2);assert.equal(status.successes,2);assert.equal(status.orderAuthorized,false);
 const journal=readPositionalPaperScenario(db,principal,'scenario-a',undefined,t);
 assert.equal(journal.status,'OK');if(journal.status!=='OK')throw Error('unavailable');
 assert.equal(journal.revision,s.revision);
 assert.equal(w.configure(principal,'scenario-a',false).status,'OK');t+=60000;await w.tick();assert.equal(calls,2);
}));
test('explicit stop during in-flight native GET prevents archive commit',()=>fixture(async(db,p)=>{
 const {NativePaperObservationWorker,initNativePaperObservationWorker}=await import('../engine/ema15m/nativePaperObservationWorker.js');
 initNativePaperObservationWorker(db);
 const w=new NativePaperObservationWorker(db,p,()=>true,()=>now);
 let release:(v:unknown)=>void=()=>{};
 p.getLiveOptionQuote=()=>new Promise(r=>{release=r;});
 assert.equal(w.configure(principal,'scenario-a',true).status,'OK');
 const pending=w.tick();assert.equal(w.configure(principal,'scenario-a',false).status,'OK');
 release(raw());await pending;
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM native_paper_observation_v1').get() as any).n,0);
 const status=w.status(principal,'scenario-a');assert.equal(status.status,'OK');if(status.status!=='OK')throw Error('unavailable');
 assert.equal(status.enabled,false);assert.equal(status.lastStatus,'STOPPED');
}));
test('worker generation rotation, revocation and restart require explicit re-arm',()=>fixture(async(db,p)=>{
 const {NativePaperObservationWorker,initNativePaperObservationWorker}=await import('../engine/ema15m/nativePaperObservationWorker.js');
 initNativePaperObservationWorker(db);
 let epoch=2,calls=0;p.getBrokerAuthEpoch=()=>epoch;p.getLiveOptionQuote=async()=>{calls++;return raw();};
 const a=new NativePaperObservationWorker(db,p,()=>true,()=>now);
 assert.equal(a.configure(principal,'scenario-a',true).status,'OK');
 const b=new NativePaperObservationWorker(db,p,()=>true,()=>now);
 await b.tick();assert.equal(calls,0);
 const old=b.status(principal,'scenario-a');assert.equal(old.status,'OK');if(old.status!=='OK')throw Error('unavailable');
 assert.equal(old.enabled,false);assert.equal(old.lastStatus,'REARM_AFTER_RESTART');
 assert.equal(b.configure(principal,'scenario-a',true).status,'OK');await a.tick();assert.equal(calls,0);
 epoch++;await b.tick();assert.equal(calls,0);
 const rotated=b.status(principal,'scenario-a');assert.equal(rotated.status,'OK');if(rotated.status!=='OK')throw Error('unavailable');
 assert.equal(rotated.enabled,false);assert.equal(rotated.lastStatus,'IDENTITY_CHANGED');
 assert.equal(b.configure(principal,'scenario-a',true).status,'OK');
 db.prepare("UPDATE users SET session_version=3 WHERE id='owner-a'").run();
 await b.tick();assert.equal(calls,0);
 assert.equal(b.status(principal,'scenario-a').status,'DENIED');
}));
test('worker attempt cap and expiry do not cause further reads; browser rejects positive authority',()=>fixture(async(db,p)=>{
 const {NativePaperObservationWorker,initNativePaperObservationWorker}=await import('../engine/ema15m/nativePaperObservationWorker.js');
 const {parseNativePaperWorkerStatus}=await import('../../components/NativePaperWorkerControls.js');
 initNativePaperObservationWorker(db);let t=now,calls=0;
 p.getLiveOptionQuote=async()=>{calls++;return raw();};
 const w=new NativePaperObservationWorker(db,p,()=>true,()=>t);
 assert.equal(w.configure(principal,'scenario-a',true).status,'OK');
 db.prepare('UPDATE native_paper_worker_v1 SET attempts=120').run();
 await w.tick();assert.equal(calls,0);
 const r=w.status(principal,'scenario-a');assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('unavailable');
 assert.equal(r.enabled,false);assert.equal(r.lastStatus,'ATTEMPT_LIMIT');
 assert.ok(parseNativePaperWorkerStatus(r));assert.equal(parseNativePaperWorkerStatus({...r,liveExecutionAuthorized:true}),null);
 assert.equal(w.configure(principal,'scenario-a',true).status,'OK');
 t+=8*60*60000;await w.tick();assert.equal(calls,0);
}));

const nativeRiskPolicy={source:'PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP',armGainPremiumPoints:20,givebackAlertPremiumPoints:10,targetAlertPremiumPoints:100,
 minimumConfirmGapSeconds:5,minimumBidDepthLotsForIndicativeMark:1,maximumQuoteAgeSeconds:120,maximumPaidDebitPlusFeesINR:20000,maximumIndicativeLossINR:10000,expiryReviewCalendarDays:2};
test('native review uses causal archive only, confirms lower pair and exposes explicit fee scenario',()=>fixture(async(db,p,s)=>{
 const {reviewNativePaperRisk}=await import('../engine/ema15m/nativePaperRiskReview.js');
 let t=now,bid=140;
 p.getLiveOptionQuote=async()=>({...raw(),bestBidPrice:bid,bestAskPrice:bid+2,snapshotTimestamp:new Date(t-1000).toISOString(),exchangeTimestamp:new Date(t-3000).toISOString()});
 const review=(at:number)=>reviewNativePaperRisk(db,principal,'scenario-a',{asOf:new Date(at).toISOString(),policy:nativeRiskPolicy,assumedExitFeePaise:2000},t);
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>t)).status,'OK');
 t+=60000;bid=142;assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>t)).status,'OK');
 const v=review(t);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('review unavailable');
 assert.equal(v.risk.confirmedPeakPremiumGainPoints,40);assert.equal(v.risk.hypotheticalTrailAlertPremiumPoints,130);
 assert.equal(v.exitPreview?.indicativeBidProceedsPaise,1846000);assert.equal(v.exitPreview?.illustrativeNetPnlPaise,544000);
 assert.equal(v.exitPreview?.actualRealizedPnlPaise,null);assert.equal(v.journalMutated,false);assert.equal(v.feesVerified,false);
 const prior=review(now);assert.equal(prior.status,'OK');if(prior.status!=='OK')throw Error('prior unavailable');
 assert.equal(prior.observationCount,1);assert.equal(prior.risk.confirmedPeakPremiumGainPoints,null);
 const j=readPositionalPaperScenario(db,principal,'scenario-a',undefined,t);assert.equal(j.status,'OK');if(j.status!=='OK')throw Error('journal unavailable');
 assert.equal(j.revision,s.revision);assert.equal(j.tailHash,s.tailHash);
 t+=11000;const stale=review(t);assert.equal(stale.status,'OK');if(stale.status!=='OK')throw Error('review unavailable');
 assert.equal(stale.exitPreview,null);assert.equal(stale.currentMarkAvailable,false);assert.equal(stale.risk.latestIndicativeBidMarkINR,null);
}));
test('native review resets after generation change and simulated recovery; never imports caller marks',()=>fixture(async(db,p,s)=>{
 const {reviewNativePaperRisk}=await import('../engine/ema15m/nativePaperRiskReview.js');
 let t=now,epoch=2;
 p.getBrokerAuthEpoch=()=>epoch;
 p.getLiveOptionQuote=async()=>({...raw(),bestBidPrice:150,bestAskPrice:152,snapshotTimestamp:new Date(t-1000).toISOString(),exchangeTimestamp:new Date(t-3000).toISOString()});
 const input=()=>({asOf:new Date(t).toISOString(),policy:nativeRiskPolicy,assumedExitFeePaise:0});
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>t)).status,'OK');
 t+=60000;epoch++;assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>t)).status,'OK');
 const r=reviewNativePaperRisk(db,principal,'scenario-a',input(),t);assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('review unavailable');
 assert.equal(r.observationCount,1);assert.equal(r.risk.confirmedPeakPremiumGainPoints,null);
 assert.equal(reviewNativePaperRisk(db,other,'scenario-a',input(),t).status,'DENIED');
 assert.equal(reviewNativePaperRisk(db,principal,'scenario-a',{...input(),quotes:[]},t).status,'INVALID');
 t+=1000;assert.equal(appendPositionalPaperScenario(db,principal,'scenario-a',{expectedRevision:s.revision,expectedTailHash:s.tailHash,eventId:'recovery',event:{kind:'RECOVERY_STARTED',at:new Date(t).toISOString()}},t).status,'OK');
 const v=reviewNativePaperRisk(db,principal,'scenario-a',input(),t);assert.equal(v.status,'OK');if(v.status!=='OK')throw Error('review unavailable');
 assert.equal(v.observationCount,0);assert.equal(v.exitPreview,null);
}));
test('native archive rejects tampered full residual depth and review refuses thin book',()=>fixture(async(db,p)=>{
 const {reviewNativePaperRisk}=await import('../engine/ema15m/nativePaperRiskReview.js');
 p.getLiveOptionQuote=async()=>({...raw(),bestBidQuantity:65});
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'OK');
 const input={asOf:stamp(),policy:nativeRiskPolicy,assumedExitFeePaise:0};
 const r=reviewNativePaperRisk(db,principal,'scenario-a',input,now);assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('review unavailable');
 assert.equal(r.exitPreview,null);assert.equal(r.currentMarkAvailable,false);
 const row=db.prepare('SELECT observation_json FROM native_paper_observation_v1').get() as any;
 const q=JSON.parse(row.observation_json);q.fullResidualBidDepth=true;
 db.prepare('UPDATE native_paper_observation_v1 SET observation_json=?').run(JSON.stringify(q));
 assert.equal(readNativePaperObservations(db,principal,'scenario-a',now).status,'UNAVAILABLE');
 assert.equal(reviewNativePaperRisk(db,principal,'scenario-a',input,now).status,'UNAVAILABLE');
}));

test('native risk dashboard accepts only non-authorizing review and internally consistent hypothetical cost',()=>fixture(async(db,p)=>{
 const {reviewNativePaperRisk}=await import('../engine/ema15m/nativePaperRiskReview.js');
 const {parseNativePaperRiskReview}=await import('../../components/NativePaperRiskReviewPanel.js');
 assert.equal((await captureNativePaperObservation(db,principal,p,'scenario-a',()=>now)).status,'OK');
 const r=reviewNativePaperRisk(db,principal,'scenario-a',{asOf:stamp(),policy:nativeRiskPolicy,assumedExitFeePaise:20},now);
 assert.equal(r.status,'OK');if(r.status!=='OK')throw Error('unavailable');
 assert.ok(parseNativePaperRiskReview(r,'scenario-a')?.exitPreview);
 assert.equal(parseNativePaperRiskReview({...r,feesVerified:true},'scenario-a'),null);
 assert.equal(parseNativePaperRiskReview({...r,risk:{...r.risk,brokerOrderInstruction:'SELL'}},'scenario-a'),null);
 assert.equal(parseNativePaperRiskReview({...r,exitPreview:{...r.exitPreview,illustrativeNetPnlPaise:123456}},'scenario-a'),null);
 assert.equal(parseNativePaperRiskReview(r,'other'),null);
}));
