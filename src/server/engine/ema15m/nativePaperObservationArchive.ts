import type Database from 'better-sqlite3';
import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal} from '../../release/serverBrokerOwnerBinding.js';
import {readPositionalPaperScenario} from './durablePositionalPaperScenario.js';
import {validateBar} from '../historicalCandleArchive.js';

const AUTH={mode:'PAPER_OBSERVATION_ONLY' as const,orderAuthorized:false as const,liveExecutionAuthorized:false as const,brokerFillVerified:false as const,
 exchangeSourceIndependentlyAuthenticated:false as const,listingVerified:false as const,journalMutated:false as const};
const deny=(status:'INVALID'|'DENIED'|'UNAVAILABLE'|'CONFLICT'|'BUSY',reason:string)=>({...AUTH,status,reason});
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const key=(v:unknown):v is string=>typeof v==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(v);
const positive=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=100000;
const qty=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0&&x<=100000000;
const clock=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=946684800000&&x<4102444800000;
const ts=(v:unknown)=>{const b=validateBar([v,1,1,1,1,0]);return b?Date.parse(b.timestamp):NaN;};
const ist=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
export interface NativePaperQuoteProvider{
 getLiveConnectionStatus:()=>{isConnected:boolean;userId?:string};
 getBrokerAuthEpoch:()=>number;
 getLiveOptionQuote:(key:string)=>Promise<unknown>;
}
export type NativePaperObservation={instrumentKey:string;snapshotAt:string;lastTradeAt:string;receivedAt:string;lastPrice:number;
 bid:number;ask:number;bidQty:number;askQty:number;source:'UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5';fullResidualBidDepth:boolean};
export function parseNativePaperObservation(raw:unknown,expectedKey:string,remaining:number,now:number):NativePaperObservation|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!key(expectedKey)||!qty(remaining)||!clock(now))return null;
 const q=raw as Record<string,unknown>;
 if(q.instrumentKey!==expectedKey||q.source!=='UPSTOX_FULL_MARKET_QUOTE_V3_LTP'||q.bookSource!=='UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5'||
  !positive(q.price)||!positive(q.bestBidPrice)||!positive(q.bestAskPrice)||q.bestBidPrice>q.bestAskPrice||
  !qty(q.bestBidQuantity)||!qty(q.bestAskQuantity))return null;
 const snapshot=ts(q.snapshotTimestamp),trade=ts(q.exchangeTimestamp);
 if(!Number.isFinite(snapshot)||!Number.isFinite(trade)||snapshot>now||trade>snapshot||now-snapshot>10000||now-trade>30000)return null;
 return {instrumentKey:expectedKey,snapshotAt:new Date(snapshot).toISOString(),lastTradeAt:new Date(trade).toISOString(),receivedAt:new Date(now).toISOString(),
  lastPrice:q.price,bid:q.bestBidPrice,ask:q.bestAskPrice,bidQty:q.bestBidQuantity,askQty:q.bestAskQuantity,
  source:'UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5',fullResidualBidDepth:q.bestBidQuantity>=remaining};
}
export function initNativePaperObservationArchive(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS native_paper_observation_v1(
 owner_id TEXT NOT NULL,scenario_id TEXT NOT NULL,instrument_key TEXT NOT NULL,snapshot_at TEXT NOT NULL,
 account_scope TEXT NOT NULL,auth_epoch INTEGER NOT NULL,revision INTEGER NOT NULL,tail_hash TEXT NOT NULL,observation_json TEXT NOT NULL,
 PRIMARY KEY(owner_id,scenario_id,snapshot_at))`);
}
function target(db:Database.Database,p:VerifiedPrincipal,provider:NativePaperQuoteProvider,scenarioId:string,now:number){
 const u=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 const c=provider.getLiveConnectionStatus();
 const binding=resolveServerBrokerOwnerBinding(p,u?.session_version??null,{isConnected:c.isConnected,userId:c.userId,authEpoch:provider.getBrokerAuthEpoch()},process.env.BROKER_PREPARATION_OWNER_MAP,now);
 if(!binding)return null;
 const s=readPositionalPaperScenario(db,p,scenarioId,undefined,now);
 if(s.status!=='OK'||!qty(s.report.paperRemainingQuantity))return null;
 const opening=s.journal.entries[0]?.event;
 if(opening?.kind!=='OPEN_PAPER_NRML'||!key(opening.instrumentKey)||ist(now)>opening.expiry)return null;
 // Native observation capture is allowed only in a declared session, but the
 // supplied calendar is not authenticated. Never infer trading-day coverage.
 const session=s.declaredSessions.find(x=>x.sessionDate===ist(now));
 if(!session||now<ts(session.openAt)||now>=ts(session.closeAt))return null;
 return {account:binding.accountId,epoch:binding.authEpoch,instrumentKey:opening.instrumentKey,revision:s.revision,
  tailHash:s.tailHash,remaining:s.report.paperRemainingQuantity,openedAt:ts(opening.at),openAt:ts(session.openAt),closeAt:ts(session.closeAt)};
}
const inFlight=new Set<string>();
/** One explicit read-only native observation. Distinct from the hypothetical
 * journal: never insert an OPTION_L1 event, fake protection, or a paper fill. */
export async function captureNativePaperObservation(db:Database.Database,p:VerifiedPrincipal,provider:NativePaperQuoteProvider,scenarioId:string,time:()=>number=Date.now,stillAuthorized:()=>boolean=()=>true){
 if(!p||!id(p.userId)||!id(scenarioId)||!provider)return deny('INVALID','INVALID_CAPTURE_REQUEST');
 const lock=JSON.stringify([p.userId,scenarioId]);
 if(inFlight.has(lock)||inFlight.size>=4)return deny('BUSY','CAPTURE_ALREADY_ACTIVE');
 inFlight.add(lock);
 try{
  const start=time();if(!clock(start))return deny('INVALID','CAPTURE_CLOCK_INVALID');
  const initial=db.transaction(()=>stillAuthorized()?target(db,p,provider,scenarioId,start):null)();
  if(!initial)return deny('DENIED','OWNER_BINDING_OR_OPEN_SCENARIO_UNAVAILABLE');
  const raw=await provider.getLiveOptionQuote(initial.instrumentKey);
  const now=time();
  if(!clock(now)||now<start||now-start>15000)return deny('UNAVAILABLE','CAPTURE_RESPONSE_STALE');
  const observation=parseNativePaperObservation(raw,initial.instrumentKey,initial.remaining,now);
  if(!observation||ts(observation.snapshotAt)<Math.max(initial.openedAt,initial.openAt,start-10000)||
   ts(observation.snapshotAt)>=initial.closeAt)return deny('UNAVAILABLE','NATIVE_BOOK_UNAVAILABLE');
  return db.transaction(()=>{
   const current=stillAuthorized()?target(db,p,provider,scenarioId,now):null;
   if(!current||JSON.stringify(initial)!==JSON.stringify(current))return deny('CONFLICT','OWNER_SESSION_OR_SCENARIO_CHANGED');
   const prev=db.prepare('SELECT snapshot_at,observation_json FROM native_paper_observation_v1 WHERE owner_id=? AND scenario_id=? ORDER BY snapshot_at DESC LIMIT 1').get(p.userId,scenarioId) as {snapshot_at:string;observation_json:string}|undefined;
   if(prev&&prev.snapshot_at>=observation.snapshotAt)return deny('CONFLICT','NON_MONOTONIC_NATIVE_SNAPSHOT');
   const n=db.prepare('SELECT COUNT(*) AS n FROM native_paper_observation_v1 WHERE owner_id=? AND scenario_id=?').get(p.userId,scenarioId) as {n:number};
   if(n.n>=2000)return deny('CONFLICT','NATIVE_OBSERVATION_LIMIT_REACHED');
   const payload=JSON.stringify(observation);
   const w=db.prepare('INSERT INTO native_paper_observation_v1 VALUES(?,?,?,?,?,?,?,?,?)').run(p.userId,scenarioId,initial.instrumentKey,observation.snapshotAt,initial.account,initial.epoch,initial.revision,initial.tailHash,payload);
   const saved=db.prepare('SELECT observation_json,revision,tail_hash,auth_epoch FROM native_paper_observation_v1 WHERE owner_id=? AND scenario_id=? AND snapshot_at=?').get(p.userId,scenarioId,observation.snapshotAt) as any;
   if(w.changes!==1||saved?.observation_json!==payload||saved.revision!==initial.revision||saved.tail_hash!==initial.tailHash||saved.auth_epoch!==initial.epoch)throw Error('NATIVE_OBSERVATION_WRITE_UNCONFIRMED');
   return {...AUTH,status:'OK' as const,scenarioId,revision:initial.revision,observation};
  }).immediate();
 }catch{return deny('UNAVAILABLE','NATIVE_OBSERVATION_UNAVAILABLE');}finally{inFlight.delete(lock);}
}
/** Historical owner-only observation history, never a current mark or a
 * live authority. No broker account identity or credentials returned. */
export function readNativePaperObservations(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,now=Date.now(),limit=100){
 if(!p||!id(p.userId)||!id(scenarioId)||!clock(now)||!Number.isSafeInteger(limit)||limit<1||limit>2000)return deny('INVALID','INVALID_READ_REQUEST');
 try{return db.transaction(()=>{
  const scenario=readPositionalPaperScenario(db,p,scenarioId,undefined,now);
  if(scenario.status!=='OK')return deny('DENIED','SCENARIO_UNAVAILABLE');
  const rows=db.prepare('SELECT snapshot_at,revision,tail_hash,instrument_key,observation_json FROM native_paper_observation_v1 WHERE owner_id=? AND scenario_id=? ORDER BY snapshot_at DESC LIMIT ?').all(p.userId,scenarioId,limit) as {snapshot_at:string;revision:number;tail_hash:string;instrument_key:string;observation_json:string}[];
  const opening=scenario.journal.entries[0]?.event;
  if(opening?.kind!=='OPEN_PAPER_NRML')return deny('UNAVAILABLE','STORED_SCENARIO_INVALID');
  const observations=[];
  let last=Infinity;
  for(const r of rows){
   if(typeof r.observation_json!=='string'||r.observation_json.length>4096||!Number.isSafeInteger(r.revision)||r.revision<1||r.revision>scenario.revision||scenario.journal.entries[r.revision-1]?.hash!==r.tail_hash||r.instrument_key!==opening.instrumentKey)return deny('UNAVAILABLE','STORED_OBSERVATION_INVALID');
   const q=JSON.parse(r.observation_json) as NativePaperObservation;
   if(!q||q.snapshotAt!==r.snapshot_at||q.source!=='UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5'||q.instrumentKey!==r.instrument_key||
     !positive(q.lastPrice)||!positive(q.bid)||!positive(q.ask)||q.bid>q.ask||!qty(q.bidQty)||!qty(q.askQty)||
     !Number.isFinite(ts(q.snapshotAt))||!Number.isFinite(ts(q.lastTradeAt))||!Number.isFinite(ts(q.receivedAt))||
     ts(q.lastTradeAt)>ts(q.snapshotAt)||ts(q.snapshotAt)>ts(q.receivedAt)||ts(q.receivedAt)>now||ts(q.receivedAt)-ts(q.snapshotAt)>10000||ts(q.receivedAt)-ts(q.lastTradeAt)>30000||
     typeof q.fullResidualBidDepth!=='boolean'||ts(q.snapshotAt)>=last||ts(q.snapshotAt)<ts(opening.at)||ist(ts(q.snapshotAt))>opening.expiry||
     ts(q.receivedAt)<ts(scenario.journal.entries[r.revision-1].event.at))return deny('UNAVAILABLE','STORED_OBSERVATION_INVALID');
   const window=scenario.declaredSessions.find(x=>x.sessionDate===ist(ts(q.snapshotAt)));
   if(!window||ts(q.snapshotAt)<ts(window.openAt)||ts(q.receivedAt)>=ts(window.closeAt))return deny('UNAVAILABLE','STORED_OBSERVATION_SESSION_INVALID');
   let remaining=opening.quantity;
   for(const e of scenario.journal.entries.slice(0,r.revision))if(e.event.kind==='SIMULATED_EXIT_FILL')remaining-=e.event.quantity;
   if(!qty(remaining)||q.fullResidualBidDepth!==(q.bidQty>=remaining))return deny('UNAVAILABLE','STORED_OBSERVATION_DEPTH_INVALID');
   last=ts(q.snapshotAt);
   observations.push({revision:r.revision,observation:{instrumentKey:q.instrumentKey,snapshotAt:q.snapshotAt,lastTradeAt:q.lastTradeAt,receivedAt:q.receivedAt,
    lastPrice:q.lastPrice,bid:q.bid,ask:q.ask,bidQty:q.bidQty,askQty:q.askQty,source:q.source,fullResidualBidDepth:q.fullResidualBidDepth}});
  }
  return {...AUTH,status:'OK' as const,scenarioId,historicalOnly:true,observations};
 })();}catch{return deny('UNAVAILABLE','NATIVE_OBSERVATION_HISTORY_UNAVAILABLE');}
}
