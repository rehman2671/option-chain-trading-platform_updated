import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {analyzeAdaptiveRegime,type ClosedIndexCandle} from './adaptiveMarketRegime.js';
import {rankAdaptiveOptions,positionalHorizonBuckets} from './adaptiveOptionRanker.js';
import {createPositionalPaperScenario} from './durablePositionalPaperScenario.js';
import {validateBar} from '../historicalCandleArchive.js';
import type {VerifiedPrincipal} from '../../release/serverBrokerOwnerBinding.js';

const keys:Record<string,string>={NIFTY:'NSE_INDEX|Nifty 50',BANKNIFTY:'NSE_INDEX|Nifty Bank',SENSEX:'BSE_INDEX|SENSEX'};
const exact=(v:unknown,k:string[]):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const ident=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const units=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const ts=(v:unknown):number=>{
 const bar=validateBar([v,1,1,1,1,0]);
 return bar?Date.parse(bar.timestamp):NaN;
};
const ist=(v:number)=>new Date(v+19800000).toISOString().slice(0,10);
const base={mode:'OFFLINE_PAPER_ONLY' as const,source:'SIMULATED_ADAPTIVE_REPLAY' as const,orderAuthorized:false as const,liveExecutionAuthorized:false as const,brokerAuthenticated:false as const,marketEvidenceAuthenticated:false as const};
const reject=(status:'INVALID'|'DENIED'|'CONFLICT'|'UNAVAILABLE'|'NO_TRADE',reason:string)=>({...base,status,reason});
export function initAdaptivePaperSignalEntry(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS positional_paper_signal_entry_v1(
 owner_id TEXT NOT NULL, instrument TEXT NOT NULL,horizon TEXT NOT NULL,decision_ms INTEGER NOT NULL,
 scenario_id TEXT NOT NULL,evidence_sha256 TEXT NOT NULL,summary_json TEXT NOT NULL,
 PRIMARY KEY(owner_id,instrument,horizon,decision_ms),UNIQUE(owner_id,scenario_id))`);
}
function active(db:Database.Database,p:VerifiedPrincipal){
 if(!p||!ident(p.userId)||p.userId==='GLOBAL'||!Number.isSafeInteger(p.sessionVersion)||p.sessionVersion<0)return false;
 const r=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 return r?.session_version===p.sessionVersion;
}
/** Explicit offline replay only. Supplied historical observations are not
 * authenticated exchange data; a caller cannot set direction, strike, entry
 * price or lot size independently of the selected fixture and next L1.
 * No timer, real account, order transport, network or strategy promotion. */
export function deriveAdaptivePaperEntry(input:unknown,now=Date.now()){
 if(!Number.isSafeInteger(now)||now<=0||!exact(input,['source','instrument','horizon','decisionAt','candles','chainObservedAt','chainAvailableAt','brokerContracts','chainByExpiry','nextQuote','lots','maxPaidDebitPaise','initialStopPercent','policy','sessions'])||
  input.source!=='SIMULATED_ADAPTIVE_REPLAY'||typeof input.instrument!=='string'||!Object.hasOwn(keys,input.instrument)||!positionalHorizonBuckets.some(b=>b.label===input.horizon)||
  !units(input.lots)||input.lots>100||!units(input.maxPaidDebitPaise)||input.maxPaidDebitPaise>1e12||
  !positive(input.initialStopPercent)||input.initialStopPercent>=100||!Array.isArray(input.candles)||input.candles.length<100||input.candles.length>450||
  !Array.isArray(input.brokerContracts)||input.brokerContracts.length>2000||
  !input.chainByExpiry||typeof input.chainByExpiry!=='object'||Array.isArray(input.chainByExpiry)||Object.keys(input.chainByExpiry).length>16||
  Object.values(input.chainByExpiry).some(v=>!Array.isArray(v)||v.length>1000)||!Array.isArray(input.sessions)||input.sessions.length<1||input.sessions.length>120)
  return reject('INVALID','INVALID_REPLAY_ENVELOPE');
 const decision=ts(input.decisionAt),observed=ts(input.chainObservedAt),available=ts(input.chainAvailableAt);
 if(![decision,observed,available].every(Number.isFinite)||decision>now||observed>available||available>decision||decision-observed>60000)
  return reject('INVALID','NONCAUSAL_OR_STALE_CHAIN_FIXTURE');
 const sessions=new Map<string,{open:number;close:number}>();let priorDay='';
 for(const row of input.sessions){
  if(!exact(row,['sessionDate','openAt','closeAt','sourceRecordId'])||typeof row.sessionDate!=='string'||!ident(row.sourceRecordId))return reject('INVALID','INVALID_DECLARED_SESSIONS');
  const a=ts(row.openAt),b=ts(row.closeAt);
  if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||ist(a)!==row.sessionDate||ist(b)!==row.sessionDate||row.sessionDate<=priorDay)return reject('INVALID','INVALID_DECLARED_SESSIONS');
  sessions.set(row.sessionDate,{open:a,close:b});priorDay=row.sessionDate;
 }
 const session=sessions.get(ist(decision));
 if(!session||decision<session.open||decision>=session.close||observed<session.open)return reject('INVALID','DECISION_OUTSIDE_DECLARED_SESSION');
 const candles:ClosedIndexCandle[]=[];let prev=-Infinity;
 for(const row of input.candles){
  if(!exact(row,['timestamp','open','high','low','close','isClosed'])||row.isClosed!==true)return reject('INVALID','INVALID_CLOSED_CANDLE');
  const b=validateBar([row.timestamp,row.open,row.high,row.low,row.close,0]);if(!b)return reject('INVALID','INVALID_CANDLE_OHLC');
  const t=Date.parse(b.timestamp),window=sessions.get(ist(t));
  if(!window||t<window.open||t+900000>Math.min(window.close,decision)||t<=prev||(t-window.open)%900000!==0||
   (Number.isFinite(prev)&&ist(prev)===ist(t)&&t-prev!==900000))return reject('INVALID','CANDLE_GAP_OR_NONCAUSAL_CANDLE');
  prev=t;candles.push({timestamp:b.timestamp,open:b.open,high:b.high,low:b.low,close:b.close,isClosed:true});
 }
 if(ist(prev)!==ist(decision)||decision-(prev+900000)>900000)return reject('INVALID','LATEST_CLOSED_CANDLE_STALE');
 const regime=analyzeAdaptiveRegime(candles,new Date(decision));
 if(regime.candidateSignal==='NO_TRADE')return reject('NO_TRADE','REGIME_NOT_DIRECTIONAL');
 const ranking=rankAdaptiveOptions({brokerContracts:input.brokerContracts,chainByExpiry:input.chainByExpiry,underlyingKey:keys[input.instrument],
  instrument:input.instrument,optionType:regime.candidateSignal,spot:candles.at(-1)!.close,asOf:new Date(decision),
  maxPremiumOutlay:input.maxPaidDebitPaise/100/input.lots,horizonPolicy:'POSITIONAL_V1'});
 const selected=ranking.options.find(x=>x.horizon===input.horizon)?.candidates[0];
 if(!selected)return reject('NO_TRADE','NO_ELIGIBLE_RANKED_CONTRACT');
 const q=input.nextQuote;
 if(!exact(q,['source','observedAt','availableAt','instrumentKey','bid','ask','bidQty','askQty'])||q.source!=='SIMULATED_NEXT_L1'||q.instrumentKey!==selected.instrumentKey||
  !positive(q.bid)||!positive(q.ask)||q.ask>100000||q.ask<=q.bid||(q.ask-q.bid)/q.ask>0.08||
  !units(q.bidQty)||!units(q.askQty)||q.bidQty>10000000||q.askQty>10000000)return reject('INVALID','INVALID_NEXT_L1');
 const event=ts(q.observedAt),received=ts(q.availableAt),quantity=selected.lotSize*input.lots;
 if(!Number.isFinite(event)||!Number.isFinite(received)||event<=decision||received<event||received>now||received-decision>60000||received>=session.close||
  !units(quantity)||quantity>1000000||q.askQty<quantity||q.bidQty<quantity)return reject('INVALID','NEXT_L1_CAUSALITY_OR_DEPTH_INVALID');
 const debit=Math.ceil(q.ask*100)*quantity,stop=Math.floor(q.ask*(1-input.initialStopPercent/100)*100)/100;
 if(!Number.isSafeInteger(debit)||debit>input.maxPaidDebitPaise||!positive(stop)||stop>=q.ask)return reject('NO_TRADE','NEXT_L1_DEBIT_OR_STOP_INVALID');
 const summary={instrument:input.instrument,horizon:input.horizon,decisionAt:new Date(decision).toISOString(),regime:regime.regime,
  optionType:regime.candidateSignal,instrumentKey:selected.instrumentKey,expiry:selected.expiry,lotSize:selected.lotSize,quantity,
  assumedEntryAsk:q.ask,assumedDebitPaise:debit,quoteObservedAt:new Date(event).toISOString(),quoteAvailableAt:new Date(received).toISOString(),
  score:selected.researchScore,calendarAuthenticated:false,feesVerified:false,brokerFillVerified:false};
 return {...base,status:'READY' as const,summary,decisionMs:decision,scenarioInput:{horizon:input.horizon,optionType:regime.candidateSignal,
  maxPaidDebitPaise:input.maxPaidDebitPaise,policy:input.policy,sessions:input.sessions,opening:{at:summary.quoteAvailableAt,
   instrumentKey:selected.instrumentKey,expiry:selected.expiry,lotSize:selected.lotSize,quantity,entryAsk:q.ask,initialStop:stop}}};
}
export function createAdaptivePaperSignalEntry(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!ident(scenarioId))return reject('INVALID','INVALID_SCENARIO_ID');
 try{return db.transaction(()=>{
  if(!active(db,p))return reject('DENIED','SESSION_UNAVAILABLE');
  const serialized=JSON.stringify(input);
  if(typeof serialized!=='string'||serialized.length>524288)return reject('INVALID','REPLAY_FIXTURE_TOO_LARGE');
  const plan=deriveAdaptivePaperEntry(input,now);
  if(plan.status!=='READY')return plan;
  const summary=plan.summary;
  if(db.prepare('SELECT 1 FROM positional_paper_signal_entry_v1 WHERE owner_id=? AND instrument=? AND horizon=? AND decision_ms=?').get(p.userId,summary.instrument,summary.horizon,plan.decisionMs))
   return reject('CONFLICT','PAPER_SIGNAL_ALREADY_USED');
  const created=createPositionalPaperScenario(db,p,scenarioId,plan.scenarioInput,now);
  if(created.status!=='OK')return created;
  const digest=createHash('sha256').update(serialized).digest('hex'),json=JSON.stringify(summary);
  const w=db.prepare('INSERT INTO positional_paper_signal_entry_v1 VALUES(?,?,?,?,?,?,?)').run(p.userId,summary.instrument,summary.horizon,plan.decisionMs,scenarioId,digest,json);
  const saved=db.prepare('SELECT evidence_sha256,summary_json FROM positional_paper_signal_entry_v1 WHERE owner_id=? AND scenario_id=?').get(p.userId,scenarioId) as {evidence_sha256:string;summary_json:string}|undefined;
  if(w.changes!==1||saved?.evidence_sha256!==digest||saved.summary_json!==json)throw Error('SIGNAL_ENTRY_WRITE_UNCONFIRMED');
  return {...created,source:base.source,marketEvidenceAuthenticated:false,signalEvidenceSha256:digest,signalSummary:summary};
 }).immediate();}catch{return reject('UNAVAILABLE','PAPER_SIGNAL_ENTRY_UNAVAILABLE');}
}

/** Owner-only persisted provenance summary. A digest is not a signature. */
export function readAdaptivePaperSignalEntry(db:Database.Database,p:VerifiedPrincipal,scenarioId:string){
 if(!ident(scenarioId))return reject('INVALID','INVALID_SCENARIO_ID');
 try{return db.transaction(()=>{
  if(!active(db,p))return reject('DENIED','SESSION_UNAVAILABLE');
  const row=db.prepare('SELECT evidence_sha256,summary_json FROM positional_paper_signal_entry_v1 WHERE owner_id=? AND scenario_id=?').get(p.userId,scenarioId) as {evidence_sha256:string;summary_json:string}|undefined;
  if(!row)return reject('DENIED','SIGNAL_EVIDENCE_UNAVAILABLE');
  if(!/^[a-f0-9]{64}$/.test(row.evidence_sha256)||typeof row.summary_json!=='string'||row.summary_json.length>8192)return reject('UNAVAILABLE','STORED_SIGNAL_EVIDENCE_INVALID');
  const summary=JSON.parse(row.summary_json);
  if(!summary||summary.calendarAuthenticated!==false||summary.feesVerified!==false||summary.brokerFillVerified!==false)return reject('UNAVAILABLE','STORED_SIGNAL_EVIDENCE_INVALID');
  return {...base,status:'OK' as const,scenarioId,signalEvidenceSha256:row.evidence_sha256,signalSummary:summary};
 })();}catch{return reject('UNAVAILABLE','SIGNAL_EVIDENCE_UNAVAILABLE');}
}
