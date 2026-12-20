import {describePaperPortfolioBreach} from '../../../lib/paperPortfolioBreach.js';
import {validPaperAdmissionPolicy,checkPaperCapitalAdmission,type PaperAdmissionPolicy} from '../../../lib/paperCapitalAdmission.js';
import {summarizePaperReservations,type PaperReservationRowInput} from '../../../lib/paperPortfolioReservations.js';
import {summarizeHorizonRisk,type HorizonRiskInput} from '../../../lib/positionalHorizonRisk.js';
import {reviewPositionalExpiry} from './positionalExpiryReview.js';
import {reviewOvernightStress} from './positionalOvernightStress.js';
import {validRegimeContext,reviewPositionRegime} from './positionalRegimeReview.js';
import {validPartialProfitPolicy,previewPartialProfit} from '../../../lib/partialProfitPolicy.js';
import {validPaperPremiumPolicy} from '../../../lib/paperPremiumPolicy.js';
import {reviewPhase76NrmlPaperRisk,type Phase76PaperQuote,type Phase76PaperPolicy} from './adaptivePhase76NrmlPaperRiskMonitor.js';
import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import type {VerifiedPrincipal} from '../../release/serverBrokerOwnerBinding.js';
import {emptyAdaptivePositionalPaperJournal,appendAdaptivePositionalPaperEvent,replayAdaptivePositionalPaperJournal,
 type PaperPositionalJournal,type PositionalPaperEvent,type PositionalPaperPolicy} from './adaptivePositionalPaperJournal.js';
import type {DeclaredTradingSession} from './adaptiveSessionIntegrity.js';

const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const exact=(v:unknown,keys:string[]):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const units=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const iso=(v:unknown):number=>{
 if(typeof v!=='string')return NaN;
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|([+-])(\d\d):(\d\d))$/.exec(v);
 if(!m)return NaN;
 const t=Date.parse(v),h=Number(m[5]??0),min=Number(m[6]??0);
 if(!Number.isFinite(t)||t<946684800000||t>=4102444800000||h>14||min>59||(h===14&&min!==0))return NaN;
 const offset=m[3]==='Z'?0:(m[4]==='+'?1:-1)*(h*60+min);
 return new Date(t+offset*60000).toISOString().slice(0,23)===m[1]+'.'+(m[2]??'').padEnd(3,'0')?t:NaN;
};
const day=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
const civil=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const scope=(owner:string,scenarioId:string)=>'SIMULATED_'+sha(JSON.stringify([owner,scenarioId]));
const AUTH={mode:'OFFLINE_PAPER_ONLY' as const,orderAuthorized:false as const,liveExecutionAuthorized:false as const,brokerAuthenticated:false as const};
const fail=(status:'DENIED'|'INVALID'|'CONFLICT'|'UNAVAILABLE',reason:string)=>({...AUTH,status,reason});
type Scenario={horizon:'1W'|'2W'|'4W'|'8W';optionType:'CE'|'PE';maxPaidDebitPaise:number;policy:PositionalPaperPolicy;sessions:DeclaredTradingSession[];journal:PaperPositionalJournal};
type Row={payload_json:string;revision:number;tail_hash:string};
const policyKeys=['maxSnapshotAgeMinutes','maxQuoteAgeMinutes','minDeclaredSessionsBeforeExpiry','maximumStressedLossINR','overnightGapStressPercent','maxSimulatedFillDelaySeconds'];
function validPolicy(p:unknown):p is PositionalPaperPolicy{
 return exact(p,policyKeys)&&policyKeys.every(k=>typeof p[k]==='number'&&Number.isFinite(p[k]))&&
 p.maxSnapshotAgeMinutes>0&&p.maxSnapshotAgeMinutes<=60&&p.maxQuoteAgeMinutes>0&&p.maxQuoteAgeMinutes<=60&&
 units(p.minDeclaredSessionsBeforeExpiry)&&p.minDeclaredSessionsBeforeExpiry<=20&&p.maximumStressedLossINR>0&&p.maximumStressedLossINR<=1e10&&
 p.overnightGapStressPercent>=0&&p.overnightGapStressPercent<=100&&p.maxSimulatedFillDelaySeconds>0&&p.maxSimulatedFillDelaySeconds<=60;
}
function validSessions(s:unknown,entry:string,expiry:string):s is DeclaredTradingSession[]{
 if(!Array.isArray(s)||!s.length||s.length>120)return false;
 let prior='';
 for(const x of s){
  if(!exact(x,['sessionDate','openAt','closeAt','sourceRecordId'])||!civil(x.sessionDate)||!id(x.sourceRecordId))return false;
  const a=iso(x.openAt),b=iso(x.closeAt);
  if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||day(a)!==x.sessionDate||day(b)!==x.sessionDate||x.sessionDate<=prior)return false;
  prior=x.sessionDate;
 }
 const first=s.find(x=>x.sessionDate===day(iso(entry)));
 return !!first&&iso(entry)>=iso(first.openAt)&&iso(entry)<iso(first.closeAt)&&s.some(x=>x.sessionDate===expiry);
}
function validEvent(e:unknown):e is PositionalPaperEvent{
 if(!e||typeof e!=='object'||Array.isArray(e))return false;
 const v=e as Record<string,any>;
 if(!Number.isFinite(iso(v.at)))return false;
 switch(v.kind){
 case 'OPEN_PAPER_NRML':return exact(v,['kind','at','positionId','accountScopeId','instrumentKey','expiry','lotSize','quantity','entryAsk','initialStop'])&&
  id(v.positionId)&&id(v.accountScopeId)&&typeof v.instrumentKey==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(v.instrumentKey)&&civil(v.expiry)&&
  units(v.lotSize)&&v.lotSize<=10000&&units(v.quantity)&&v.quantity<=1000000&&v.quantity%v.lotSize===0&&
  positive(v.entryAsk)&&v.entryAsk<=100000&&positive(v.initialStop)&&v.initialStop<v.entryAsk;
 case 'RECOVERY_STARTED':return exact(v,['kind','at']);
 case 'MOCK_BROKER_SNAPSHOT':{
  if(!exact(v,['kind','at','snapshot'])||!exact(v.snapshot,['source','checkedAt','accountScopeId','instrumentKey','productType','accountView','netLongQuantity','netShortQuantity','protectionStatus','protectedQuantity','protectionOrderId','stopTrigger','unresolvedOtherSellOrders']))return false;
  const s=v.snapshot;
  return s.source==='SIMULATED_BROKER_FIXTURE'&&Number.isFinite(iso(s.checkedAt))&&id(s.accountScopeId)&&typeof s.instrumentKey==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(s.instrumentKey)&&
   ['netLongQuantity','netShortQuantity','protectedQuantity','unresolvedOtherSellOrders'].every(k=>Number.isSafeInteger(s[k])&&s[k]>=0&&s[k]<=1000000)&&
   s.productType==='NRML'&&s.accountView==='COMPLETE'&&['ACTIVE_NATIVE_SELL','ABSENT','UNKNOWN','CANCEL_PENDING','CANCELLED','FILLED','REJECTED'].includes(s.protectionStatus)&&
   (s.protectionOrderId===null||id(s.protectionOrderId))&&(s.stopTrigger===null||positive(s.stopTrigger)&&s.stopTrigger<=100000);
 }
 case 'OPTION_L1_OBSERVED':{
  if(!exact(v,['kind','at','quote'])||!exact(v.quote,['observedAt','instrumentKey','bid','ask','bidQty','askQty']))return false;
  const q=v.quote;return Number.isFinite(iso(q.observedAt))&&typeof q.instrumentKey==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(q.instrumentKey)&&
    positive(q.bid)&&positive(q.ask)&&q.ask<=100000&&q.ask>q.bid&&units(q.bidQty)&&units(q.askQty)&&q.bidQty<=10000000&&q.askQty<=10000000;
 }
 case 'OPERATOR_EXIT_REVIEW_REQUESTED':return exact(v,['kind','at','requestId','quantity','reason'])&&id(v.requestId)&&units(v.quantity)&&id(v.reason);
 case 'OPERATOR_EXIT_REVIEW_WITHDRAWN':return exact(v,['kind','at','requestId','reason'])&&id(v.requestId)&&['OPERATOR_WITHDRAWN','STALE_REVIEW'].includes(v.reason);
 case 'SIMULATED_EXIT_FILL':return exact(v,['kind','at','requestId','quantity','quoteObservedAt','bid'])&&id(v.requestId)&&units(v.quantity)&&Number.isFinite(iso(v.quoteObservedAt))&&positive(v.bid)&&v.bid<=100000;
 default:return false;
 }
}
function active(db:Database.Database,p:VerifiedPrincipal){
 if(!p||!id(p.userId)||p.userId==='GLOBAL'||!Number.isSafeInteger(p.sessionVersion)||p.sessionVersion<0)return false;
 const r=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 return r?.session_version===p.sessionVersion;
}
export function initDurablePositionalPaperScenario(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS positional_paper_scenario_v1(
 owner_id TEXT NOT NULL,scenario_id TEXT NOT NULL,revision INTEGER NOT NULL,
 tail_hash TEXT NOT NULL,payload_json TEXT NOT NULL,PRIMARY KEY(owner_id,scenario_id));
 CREATE TABLE IF NOT EXISTS positional_paper_admission_v1(owner_id TEXT PRIMARY KEY,policy_json TEXT NOT NULL,policy_hash TEXT NOT NULL)`);
}
function admissionPolicy(db:Database.Database,owner:string){
 const row=db.prepare('SELECT policy_json,policy_hash FROM positional_paper_admission_v1 WHERE owner_id=?').get(owner) as {policy_json:string;policy_hash:string}|undefined;
 if(!row)return null;
 if(typeof row.policy_json!=='string'||row.policy_json.length>1024||sha(row.policy_json)!==row.policy_hash)throw Error('ADMISSION_POLICY_INVALID');
 const policy:unknown=JSON.parse(row.policy_json);if(!validPaperAdmissionPolicy(policy))throw Error('ADMISSION_POLICY_INVALID');
 return {policy,policyHash:row.policy_hash};
}
/** Opt-in, create-only hypothetical policy; cannot be weakened or removed via the API. */
export function configurePositionalPaperAdmission(db:Database.Database,p:VerifiedPrincipal,input:unknown,now=Date.now()){
 if(!Number.isSafeInteger(now)||now<=0||!validPaperAdmissionPolicy(input))return fail('INVALID','INVALID_ADMISSION_POLICY');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  if(admissionPolicy(db,p.userId))return fail('CONFLICT','ADMISSION_POLICY_ALREADY_CONFIGURED');
  const before=siblingScenarioFingerprint(db,p.userId,'');
  const list=listPositionalPaperScenarios(db,p,now);
  if(list.status!=='OK'||!list.reservationSnapshot)return fail('UNAVAILABLE','ADMISSION_EVIDENCE_UNAVAILABLE');
  if(!checkPaperCapitalAdmission(input,list.reservationSnapshot,'1W',0).allowed)return fail('CONFLICT','EXISTING_EXPOSURE_EXCEEDS_POLICY');
  const json=JSON.stringify(input),hash=sha(json);
  const w=db.prepare('INSERT INTO positional_paper_admission_v1 VALUES(?,?,?)').run(p.userId,json,hash);
  if(w.changes!==1||!active(db,p)||admissionPolicy(db,p.userId)?.policyHash!==hash||siblingScenarioFingerprint(db,p.userId,'')!==before)throw Error('ADMISSION_POLICY_WRITE_UNCONFIRMED');
  return {...AUTH,status:'OK' as const,policy:input,policyHash:hash};
 }).immediate();}catch{return fail('UNAVAILABLE','ADMISSION_POLICY_WRITE_UNAVAILABLE');}
}
const find=(db:Database.Database,owner:string,scenarioId:string)=>db.prepare('SELECT revision,tail_hash,payload_json FROM positional_paper_scenario_v1 WHERE owner_id=? AND scenario_id=?').get(owner,scenarioId) as Row|undefined;
/** Bound owner-only sibling snapshot; do not expose or modify sibling rows.
 * A trigger or schema fault must not silently change other scenarios. */
function siblingScenarioFingerprint(db:Database.Database,owner:string,scenarioId:string):string{
 const rows=db.prepare('SELECT scenario_id,revision,tail_hash,payload_json FROM positional_paper_scenario_v1 WHERE owner_id=? AND scenario_id<>? ORDER BY scenario_id LIMIT 101').all(owner,scenarioId) as (Row&{scenario_id:string})[];
 if(rows.length>100||rows.some(r=>!id(r.scenario_id)||!units(r.revision)||r.revision>256||
   typeof r.tail_hash!=='string'||!/^[a-f0-9]{64}$/.test(r.tail_hash)||typeof r.payload_json!=='string'||r.payload_json.length>262144))
  throw Error('SIBLING_SCENARIO_SNAPSHOT_INVALID');
 return sha(JSON.stringify(rows));
}
function check(s:Scenario,owner:string,scenarioId:string,now:number){
 if(!s||!['1W','2W','4W','8W'].includes(s.horizon)||!['CE','PE'].includes(s.optionType)||!units(s.maxPaidDebitPaise)||s.maxPaidDebitPaise>1e12||
  !validPolicy(s.policy)||!Array.isArray(s.journal?.entries)||!s.journal.entries.length||s.journal.entries.length>256)return null;
 const opening=s.journal.entries[0].event;
 if(!validEvent(opening)||opening.kind!=='OPEN_PAPER_NRML'||opening.positionId!==scenarioId||opening.accountScopeId!==scope(owner,scenarioId)||
  !validSessions(s.sessions,opening.at,opening.expiry))return null;
 const d=(Date.parse(opening.expiry+'T00:00:00Z')-Date.parse(day(iso(opening.at))+'T00:00:00Z'))/86400000;
 const horizon=d>=1&&d<8?'1W':d>=8&&d<18?'2W':d>=18&&d<36?'4W':d>=36&&d<=80?'8W':null;
 const debit=Math.ceil(opening.entryAsk*100)*opening.quantity;
 if(horizon!==s.horizon||!Number.isSafeInteger(debit)||debit>s.maxPaidDebitPaise)return null;
 for(const row of s.journal.entries){
  if(!row||!id(row.eventId)||!validEvent(row.event)||iso(row.event.at)>now)return null;
  const e=row.event;
  // A simulated L1/exit must be in the supplied session and before expiry.
  if(e.kind==='OPTION_L1_OBSERVED'||e.kind==='SIMULATED_EXIT_FILL'){
   const t=iso(e.kind==='OPTION_L1_OBSERVED'?e.quote.observedAt:e.quoteObservedAt);
   const session=s.sessions.find(x=>x.sessionDate===day(t));
   if(!session||day(t)>opening.expiry||iso(e.at)>=iso(session.closeAt)||iso(e.at)<t||t<iso(session.openAt)||t>=iso(session.closeAt))return null;
  }
 }
 const last=s.journal.entries.at(-1)!;
 const report=replayAdaptivePositionalPaperJournal(s.journal,last.event.at,s.policy,s.sessions);
 if(report.status==='INVALID_JOURNAL'||report.journalTailHash!==last.hash)return null;
 return {report,debit,tail:last.hash,revision:s.journal.entries.length};
}
/** Arithmetic over the validated hypothetical event chain only. Conservative
 * integer paise rounding, no assumed statutory cost or actual realized P&L. */
function simulatedCashFlow(s:Scenario){
 const opening=s.journal.entries[0].event;
 if(opening.kind!=='OPEN_PAPER_NRML')return null;
 const entryPaise=BigInt(Math.ceil(opening.entryAsk*100));
 let exited=0,proceeds=0n;
 for(const row of s.journal.entries){
  const e=row.event;if(e.kind!=='SIMULATED_EXIT_FILL')continue;
  exited+=e.quantity;proceeds+=BigInt(Math.floor(e.bid*100))*BigInt(e.quantity);
 }
 if(!Number.isSafeInteger(exited)||exited<0||exited>opening.quantity)return null;
 const debit=entryPaise*BigInt(opening.quantity),gross=proceeds-entryPaise*BigInt(exited);
 if([debit,proceeds,gross].some(x=>x>BigInt(Number.MAX_SAFE_INTEGER)||x< -BigInt(Number.MAX_SAFE_INTEGER)))return null;
 return {assumedOpeningDebitPaise:Number(debit),simulatedExitProceedsPaise:Number(proceeds),simulatedGrossClosedPnlPaise:Number(gross),
  simulatedExitedQuantity:exited,remainingPremiumCostPaise:Number(entryPaise*BigInt(opening.quantity-exited)),
  actualRealizedPnlPaise:null,feesVerified:false,brokerFillVerified:false};
}
function view(s:Scenario,owner:string,scenarioId:string,now:number,asOf?:string){
 const v=check(s,owner,scenarioId,now);
 if(!v)return fail('UNAVAILABLE','STORED_SCENARIO_INVALID');
 const evalAt=asOf===undefined?new Date(now).toISOString():asOf;
 if(!Number.isFinite(iso(evalAt))||iso(evalAt)>now||iso(evalAt)<iso(s.journal.entries.at(-1)!.event.at))return fail('INVALID','EVALUATION_CLOCK_INVALID');
 const report=replayAdaptivePositionalPaperJournal(s.journal,evalAt,s.policy,s.sessions);
 const latestRequest=[...s.journal.entries].reverse().find(e=>e.event.kind==='OPERATOR_EXIT_REVIEW_REQUESTED')?.event;
 const pendingExitReviewId=report.openExitRequestQuantity>0&&latestRequest?.kind==='OPERATOR_EXIT_REVIEW_REQUESTED'?latestRequest.requestId:null;
 if(report.openExitRequestQuantity>0&&!pendingExitReviewId)return fail('UNAVAILABLE','PENDING_REVIEW_IDENTITY_UNAVAILABLE');
 return {...AUTH,status:'OK' as const,pendingExitReviewId,scenarioId,revision:v.revision,tailHash:v.tail,horizon:s.horizon,optionType:s.optionType,
  simulatedScope:scope(owner,scenarioId),assumedPaidDebitPaise:v.debit,maxPaidDebitPaise:s.maxPaidDebitPaise,
  feesVerified:false,calendarAuthenticated:false,simulatedCashFlow:simulatedCashFlow(s),policy:s.policy,declaredSessions:s.sessions,report,journal:s.journal};
}
function decode(r:Row,owner:string,scenarioId:string,now:number):Scenario|null{
 if(!r||typeof r.payload_json!=='string'||r.payload_json.length>262144)return null;
 const s=JSON.parse(r.payload_json) as Scenario,v=check(s,owner,scenarioId,now);
 return v&&v.revision===r.revision&&v.tail===r.tail_hash?s:null;
}
export function createPositionalPaperScenario(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0||!exact(input,['horizon','optionType','maxPaidDebitPaise','policy','sessions','opening'])||
  !exact(input.opening,['at','instrumentKey','expiry','lotSize','quantity','entryAsk','initialStop']))return fail('INVALID','INVALID_SCENARIO_INPUT');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  if(find(db,p.userId,scenarioId))return fail('CONFLICT','SCENARIO_ALREADY_EXISTS');
  const siblingBefore=siblingScenarioFingerprint(db,p.userId,scenarioId);
  const count=db.prepare('SELECT COUNT(*) AS n FROM positional_paper_scenario_v1 WHERE owner_id=?').get(p.userId) as {n:number};
  if(count.n>=100)return fail('CONFLICT','SCENARIO_LIMIT_REACHED');
  const open={...input.opening,kind:'OPEN_PAPER_NRML',positionId:scenarioId,accountScopeId:scope(p.userId,scenarioId)} as PositionalPaperEvent;
  if(!validEvent(open))return fail('INVALID','OPENING_INVALID');
  const s:Scenario={horizon:input.horizon,optionType:input.optionType,maxPaidDebitPaise:input.maxPaidDebitPaise,policy:input.policy,sessions:input.sessions,
   journal:appendAdaptivePositionalPaperEvent(emptyAdaptivePositionalPaperJournal(),'OPEN',open)};
  const v=check(s,p.userId,scenarioId,now);if(!v)return fail('INVALID','HORIZON_BUDGET_CALENDAR_OR_OPEN_INVALID');
  const admission=admissionPolicy(db,p.userId);
  if(admission){
   const list=listPositionalPaperScenarios(db,p,now);
   if(list.status!=='OK'||!list.reservationSnapshot)return fail('UNAVAILABLE','ADMISSION_EVIDENCE_UNAVAILABLE');
   const result=checkPaperCapitalAdmission(admission.policy,list.reservationSnapshot,s.horizon,v.debit);
   if(!result.allowed)return fail('CONFLICT','PAPER_CAPITAL_ADMISSION_LIMIT');
  }
  const payload=JSON.stringify(s);if(payload.length>262144)return fail('INVALID','SCENARIO_TOO_LARGE');
  const w=db.prepare('INSERT INTO positional_paper_scenario_v1 VALUES(?,?,?,?,?)').run(p.userId,scenarioId,v.revision,v.tail,payload);
  const saved=find(db,p.userId,scenarioId);
  if(w.changes!==1||saved?.payload_json!==payload||saved.revision!==v.revision||saved.tail_hash!==v.tail||
    !active(db,p)||siblingScenarioFingerprint(db,p.userId,scenarioId)!==siblingBefore||admissionPolicy(db,p.userId)?.policyHash!==admission?.policyHash)throw Error('WRITE_UNCONFIRMED');
  return view(s,p.userId,scenarioId,now,open.at);
 }).immediate();}catch{return fail('UNAVAILABLE','SCENARIO_WRITE_UNAVAILABLE');}
}
export function appendPositionalPaperScenario(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0||!exact(input,['expectedRevision','expectedTailHash','eventId','event'])||
  !units(input.expectedRevision)||typeof input.expectedTailHash!=='string'||!/^[a-f0-9]{64}$/.test(input.expectedTailHash)||!id(input.eventId)||
  !validEvent(input.event)||input.event.kind==='OPEN_PAPER_NRML')return fail('INVALID','INVALID_EVENT_INPUT');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  const row=find(db,p.userId,scenarioId);if(!row)return fail('DENIED','SCENARIO_UNAVAILABLE');
  const s=decode(row,p.userId,scenarioId,now);if(!s)return fail('UNAVAILABLE','STORED_SCENARIO_INVALID');
  if(row.revision!==input.expectedRevision||row.tail_hash!==input.expectedTailHash)return fail('CONFLICT','SCENARIO_REVISION_CHANGED');
  if(s.journal.entries.some(e=>e.eventId===input.eventId)||row.revision>=256)return fail('CONFLICT','DUPLICATE_EVENT_OR_LIMIT');
  if(input.event.kind==='SIMULATED_EXIT_FILL'){
   // A prior partial simulated fill must be reconciled again. A request or
   // a quote alone cannot promote an unreconciled scenario to a fill.
   const prior=replayAdaptivePositionalPaperJournal(s.journal,input.event.at,s.policy,s.sessions);
   if(!['PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'].includes(prior.status))return fail('INVALID','SIMULATED_FILL_REQUIRES_RECONCILED_REVIEW');
  }
  const siblingBefore=siblingScenarioFingerprint(db,p.userId,scenarioId);
  s.journal=appendAdaptivePositionalPaperEvent(s.journal,input.eventId,input.event);
  const v=check(s,p.userId,scenarioId,now);if(!v)return fail('INVALID','EVENT_REPLAY_REJECTED');
  const payload=JSON.stringify(s);if(payload.length>262144)return fail('INVALID','SCENARIO_TOO_LARGE');
  const w=db.prepare('UPDATE positional_paper_scenario_v1 SET revision=?,tail_hash=?,payload_json=? WHERE owner_id=? AND scenario_id=? AND revision=? AND tail_hash=?')
   .run(v.revision,v.tail,payload,p.userId,scenarioId,row.revision,row.tail_hash);
  const saved=find(db,p.userId,scenarioId);
  if(w.changes!==1||saved?.payload_json!==payload||saved.revision!==v.revision||saved.tail_hash!==v.tail||
    !active(db,p)||siblingScenarioFingerprint(db,p.userId,scenarioId)!==siblingBefore)throw Error('WRITE_UNCONFIRMED');
  return view(s,p.userId,scenarioId,now,input.event.at);
 }).immediate();}catch{return fail('UNAVAILABLE','SCENARIO_WRITE_UNAVAILABLE');}
}
export function readPositionalPaperScenario(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,asOf?:string,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0)return fail('INVALID','INVALID_SCENARIO_ID');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  const row=find(db,p.userId,scenarioId);if(!row)return fail('DENIED','SCENARIO_UNAVAILABLE');
  const s=decode(row,p.userId,scenarioId,now);
  return s?view(s,p.userId,scenarioId,now,asOf):fail('UNAVAILABLE','STORED_SCENARIO_INVALID');
 })();}catch{return fail('UNAVAILABLE','SCENARIO_READ_UNAVAILABLE');}
}

const exposureHorizon=['1W','2W','4W','8W'] as const;
type ExposureHorizon=typeof exposureHorizon[number];
type ExposureTotals={scenarioCount:number;openScenarios:number;closedScenarios:number;assumedOpeningDebitPaise:bigint;simulatedExitProceedsPaise:bigint;simulatedGrossClosedPnlPaise:bigint;remainingPremiumCostPaise:bigint};
const emptyExposure=():ExposureTotals=>({scenarioCount:0,openScenarios:0,closedScenarios:0,assumedOpeningDebitPaise:0n,simulatedExitProceedsPaise:0n,simulatedGrossClosedPnlPaise:0n,remainingPremiumCostPaise:0n});
const exposureFlags={source:'VALIDATED_HYPOTHETICAL_SCENARIO_JOURNALS' as const,sharedCapitalLedger:false as const,feesVerified:false as const,calendarAuthenticated:false as const,actualRealizedPnlPaise:null,brokerMarginPaise:null,capitalReleaseAuthorized:false as const,orderAuthorized:false as const};
function publicExposure(t:ExposureTotals){
 const {assumedOpeningDebitPaise,simulatedExitProceedsPaise,simulatedGrossClosedPnlPaise,remainingPremiumCostPaise,...counts}=t;
 const amounts=[assumedOpeningDebitPaise,simulatedExitProceedsPaise,simulatedGrossClosedPnlPaise,remainingPremiumCostPaise];
 if(amounts.some(x=>x>BigInt(Number.MAX_SAFE_INTEGER)||x< -BigInt(Number.MAX_SAFE_INTEGER))||
  assumedOpeningDebitPaise<0n||simulatedExitProceedsPaise<0n||remainingPremiumCostPaise<0n||
  simulatedExitProceedsPaise-assumedOpeningDebitPaise+remainingPremiumCostPaise!==simulatedGrossClosedPnlPaise)
  throw Error('EXPOSURE_TOTAL_INVALID');
 return {...counts,assumedOpeningDebitPaise:Number(assumedOpeningDebitPaise),simulatedExitProceedsPaise:Number(simulatedExitProceedsPaise),
  simulatedGrossClosedPnlPaise:Number(simulatedGrossClosedPnlPaise),remainingPremiumCostPaise:Number(remainingPremiumCostPaise)};
}
function addExposure(t:ExposureTotals,flow:NonNullable<ReturnType<typeof simulatedCashFlow>>){
 t.scenarioCount++;
 if(flow.remainingPremiumCostPaise>0)t.openScenarios++;else t.closedScenarios++;
 t.assumedOpeningDebitPaise+=BigInt(flow.assumedOpeningDebitPaise);
 t.simulatedExitProceedsPaise+=BigInt(flow.simulatedExitProceedsPaise);
 t.simulatedGrossClosedPnlPaise+=BigInt(flow.simulatedGrossClosedPnlPaise);
 t.remainingPremiumCostPaise+=BigInt(flow.remainingPremiumCostPaise);
}
/** Read-only capital evidence over a single owner snapshot. Offline scenarios
 * can overlap and are not a shared funded account; no margin or release authority. */
export function listPositionalPaperScenarios(db:Database.Database,p:VerifiedPrincipal,now=Date.now()){
 if(!Number.isSafeInteger(now)||now<=0)return fail('INVALID','INVALID_CLOCK');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  const rows=db.prepare('SELECT scenario_id,revision,tail_hash,payload_json FROM positional_paper_scenario_v1 WHERE owner_id=? ORDER BY scenario_id LIMIT 101').all(p.userId) as (Row&{scenario_id:string})[];
  if(rows.length>100)return fail('UNAVAILABLE','SCENARIO_LIMIT_INVALID');
  const total=emptyExposure(),byHorizon=new Map<ExposureHorizon,ExposureTotals>(exposureHorizon.map(h=>[h,emptyExposure()]));
  let invalidCount=0;
  const horizonInputs:HorizonRiskInput[]=[];
  const reviewItems:{scenarioId:string;horizon:ExposureHorizon;expiry:string;remainingQuantity:number;lifecycleStatus:string;declaredSessionsRemaining:number|null;expirySessionEnded:boolean;priority:string;reasons:string[]}[]=[];
  const priorities=['EXPIRED_RESIDUAL','EXPIRY_NEAR','RECONCILIATION','PROTECTION','EXIT_REVIEW','CLOSED_REVIEW','HOLD','CLOSED'];
  const items=rows.map(r=>{
   try{
    const s=id(r.scenario_id)?decode(r,p.userId,r.scenario_id,now):null;
    const flow=s?simulatedCashFlow(s):null;
    if(!s||!flow)throw Error('SCENARIO_INVALID');
    const opening=s.journal.entries[0].event;
    if(opening.kind!=='OPEN_PAPER_NRML')throw Error('SCENARIO_INVALID');
    const lifecycle=replayAdaptivePositionalPaperJournal(s.journal,new Date(now).toISOString(),s.policy,s.sessions);
    if(lifecycle.status==='INVALID_JOURNAL'||lifecycle.journalTailHash!==r.tail_hash||
      lifecycle.paperRemainingQuantity!==opening.quantity-flow.simulatedExitedQuantity)throw Error('SCENARIO_EXPOSURE_INVALID');
    const expirySession=s.sessions.find(x=>x.sessionDate===opening.expiry);
    if(!expirySession)throw Error('SCENARIO_EXPIRY_SESSION_INVALID');
    const expirySessionEnded=now>=iso(expirySession.closeAt);
    const remaining=lifecycle.paperRemainingQuantity;
    const sessionsRemaining=lifecycle.declaredTradingSessionsUntilExpiry;
    const priority=remaining===0?(lifecycle.status==='PAPER_CLOSED_RECONCILED'?'CLOSED':'CLOSED_REVIEW'):
      expirySessionEnded?'EXPIRED_RESIDUAL':
      sessionsRemaining!==null&&sessionsRemaining<=s.policy.minDeclaredSessionsBeforeExpiry?'EXPIRY_NEAR':
      lifecycle.status==='WAITING_FOR_RECONCILIATION'?'RECONCILIATION':
      lifecycle.status==='BLOCKED_PROTECTION'?'PROTECTION':
      ['EXIT_REVIEW','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'].includes(lifecycle.status)?'EXIT_REVIEW':'HOLD';
    reviewItems.push({scenarioId:r.scenario_id,horizon:s.horizon,expiry:opening.expiry,remainingQuantity:remaining,lifecycleStatus:lifecycle.status,
      declaredSessionsRemaining:sessionsRemaining,expirySessionEnded,priority,reasons:lifecycle.reasons});
    const expiryReview=reviewPositionalExpiry({asOf:new Date(now).toISOString(),expiry:opening.expiry,sessions:s.sessions,entryAsk:opening.entryAsk,policy:s.policy,report:lifecycle});
    const stressedLossPaise=lifecycle.simulatedStressedLossINR===null?null:Math.round(lifecycle.simulatedStressedLossINR*100);
    const horizonInput={horizon:s.horizon,remainingQuantity:remaining,remainingPremiumCostPaise:flow.remainingPremiumCostPaise,priority,
      declaredSessionsRemaining:expiryReview.remainingDeclaredSessions,remainingDeclaredMinutes:expiryReview.remainingDeclaredMinutes,stressedLossPaise};
    horizonInputs.push(horizonInput);
    addExposure(total,flow);addExposure(byHorizon.get(s.horizon)!,flow);
    return {scenarioId:r.scenario_id,revision:r.revision,tailHash:r.tail_hash,horizon:s.horizon,optionType:s.optionType,
     status:'STORED_SIMULATION',lifecycleStatus:lifecycle.status,remainingQuantity:lifecycle.paperRemainingQuantity,simulatedCashFlow:flow,horizonRiskInput:horizonInput};
   }catch{invalidCount++;return {scenarioId:r.scenario_id,status:'UNAVAILABLE'};}
  });
  let exposure;
  if(invalidCount)exposure={...exposureFlags,status:'UNAVAILABLE' as const,reason:'INCOMPLETE_SCENARIO_EVIDENCE',invalidCount,totals:null,byHorizon:null};
  else{
   try{exposure={...exposureFlags,status:'HYPOTHETICAL_COMPLETE' as const,reason:null,invalidCount:0,totals:publicExposure(total),
    byHorizon:exposureHorizon.map(horizon=>({horizon,...publicExposure(byHorizon.get(horizon)!)}))};}
   catch{exposure={...exposureFlags,status:'UNAVAILABLE' as const,reason:'EXPOSURE_TOTAL_INVALID',invalidCount:0,totals:null,byHorizon:null};}
  }
  const reviewQueue={source:'DECLARED_OFFLINE_SCENARIO_REPLAY' as const,asOf:new Date(now).toISOString(),calendarAuthenticated:false as const,
    orderAuthorized:false as const,capitalReleaseAuthorized:false as const,automaticSquareOff:false as const,
    status:invalidCount?'UNAVAILABLE' as const:'HYPOTHETICAL_COMPLETE' as const,
    items:invalidCount?null:reviewItems.sort((a,b)=>priorities.indexOf(a.priority)-priorities.indexOf(b.priority)||a.expiry.localeCompare(b.expiry)||a.scenarioId.localeCompare(b.scenarioId))};
  const horizonRows=invalidCount||exposure.status!=='HYPOTHETICAL_COMPLETE'?null:summarizeHorizonRisk(horizonInputs);
  const horizonRisk={source:'DECLARED_OFFLINE_SCENARIO_REPLAY' as const,asOf:new Date(now).toISOString(),status:horizonRows?'HYPOTHETICAL_COMPLETE' as const:'UNAVAILABLE' as const,
    rows:horizonRows,sharedCapitalLedger:false as const,calendarAuthenticated:false as const,orderAuthorized:false as const,optimalHorizon:null,empiricalProfitabilityProven:false as const};
  const reservationSnapshot=horizonRows?summarizePaperReservations(items as PaperReservationRowInput[],new Date(now).toISOString()):null;
  const storedAdmission=admissionPolicy(db,p.userId);
  return {...AUTH,status:'OK' as const,items,exposure,reviewQueue,horizonRisk,reservationSnapshot,admissionPolicy:storedAdmission,portfolioBreach:describePaperPortfolioBreach(reservationSnapshot,storedAdmission)};
 })();}catch{return fail('UNAVAILABLE','SCENARIO_LIST_UNAVAILABLE');}
}


/** Apply a small explicit batch atomically. Every event is checked using the
 * existing replay and revision fences; one rejected event rolls back all. */
export function appendPositionalPaperBatch(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0||!exact(input,['expectedRevision','expectedTailHash','events'])||
  !units(input.expectedRevision)||typeof input.expectedTailHash!=='string'||!/^[a-f0-9]{64}$/.test(input.expectedTailHash)||
  !Array.isArray(input.events)||input.events.length<1||input.events.length>16||
  input.events.some(e=>!exact(e,['eventId','event'])||!id(e.eventId)||!validEvent(e.event)||e.event.kind==='OPEN_PAPER_NRML')||
  new Set(input.events.map(e=>e.eventId)).size!==input.events.length)return fail('INVALID','INVALID_EVENT_BATCH');
 let failure:ReturnType<typeof fail>|null=null;
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  let revision=input.expectedRevision,tail=input.expectedTailHash;
  let last:ReturnType<typeof appendPositionalPaperScenario>|null=null;
  for(const e of input.events){
   last=appendPositionalPaperScenario(db,p,scenarioId,{expectedRevision:revision,expectedTailHash:tail,eventId:e.eventId,event:e.event},now);
   if(last.status!=='OK'){failure=fail(last.status,last.reason);throw Error('ROLLBACK_EVENT_BATCH');}
   revision=last.revision;tail=last.tailHash;
  }
  if(!last||last.status!=='OK')throw Error('EMPTY_EVENT_BATCH');
  return {...last,appliedEvents:input.events.length};
 }).immediate();}catch{return failure??fail('UNAVAILABLE','SCENARIO_BATCH_UNAVAILABLE');}
}

/** Explicit operator request to derive one simulated fill from the existing
 * pending exit and stored quote, never accept caller-provided fill price or
 * quantity. No provider, live dispatcher, or automatic order is involved. */
export function simulatePendingPositionalExit(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0||!exact(input,['expectedRevision','expectedTailHash','eventId','at'])||
  !units(input.expectedRevision)||typeof input.expectedTailHash!=='string'||!/^[a-f0-9]{64}$/.test(input.expectedTailHash)||!id(input.eventId)||
  !Number.isFinite(iso(input.at))||iso(input.at)>now)return fail('INVALID','INVALID_SIMULATED_EXIT_REQUEST');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  const row=find(db,p.userId,scenarioId);if(!row)return fail('DENIED','SCENARIO_UNAVAILABLE');
  const s=decode(row,p.userId,scenarioId,now);if(!s)return fail('UNAVAILABLE','STORED_SCENARIO_INVALID');
  if(row.revision!==input.expectedRevision||row.tail_hash!==input.expectedTailHash)return fail('CONFLICT','SCENARIO_REVISION_CHANGED');
  const report=replayAdaptivePositionalPaperJournal(s.journal,input.at,s.policy,s.sessions);
  const quoteBlock=report.reasons.find(reason=>reason.startsWith('EXIT_REVIEW_FIRST_QUOTE_')||reason==='EXIT_REVIEW_AWAITING_FIRST_ELIGIBLE_QUOTE');
  if(quoteBlock)return fail('INVALID',quoteBlock);
  if(!['PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'].includes(report.status))return fail('INVALID','SIMULATED_FILL_REQUIRES_RECONCILED_REVIEW');
  const request=[...s.journal.entries].reverse().find(e=>e.event.kind==='OPERATOR_EXIT_REVIEW_REQUESTED')?.event;
  const quote=[...s.journal.entries].reverse().find(e=>e.event.kind==='OPTION_L1_OBSERVED')?.event;
  if(request?.kind!=='OPERATOR_EXIT_REVIEW_REQUESTED'||quote?.kind!=='OPTION_L1_OBSERVED')return fail('INVALID','PENDING_REVIEW_OR_QUOTE_MISSING');
  const quantity=report.openExitRequestQuantity;
  if(!units(quantity)||quantity>report.paperRemainingQuantity||quantity>quote.quote.bidQty)return fail('INVALID','SIMULATED_EXIT_DEPTH_UNAVAILABLE');
  // Existing append revalidates first unconsumed post-request quote,
  // latency, session, remaining quantity and the whole hash chain.
  return appendPositionalPaperScenario(db,p,scenarioId,{expectedRevision:row.revision,expectedTailHash:row.tail_hash,eventId:input.eventId,
   event:{kind:'SIMULATED_EXIT_FILL',at:input.at,requestId:request.requestId,quantity,quoteObservedAt:quote.quote.observedAt,bid:quote.quote.bid}},now);
 }).immediate();}catch{return fail('UNAVAILABLE','SIMULATED_EXIT_UNAVAILABLE');}
}


/** Evaluate the current hypothetical residual position from its durable L1
 * observations. A restart or partial exit clears the prior confirmation
 * window. Caller supplies a paper-only review policy, never marks or fills. */
export function reviewStoredPositionalPremiumRisk(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<=0||!(exact(input,['asOf','policy'])||exact(input,['asOf','policy','partialProfit'])||exact(input,['asOf','policy','regimeContext'])||exact(input,['asOf','policy','partialProfit','regimeContext']))||
  (Object.hasOwn(input,'partialProfit')&&!validPartialProfitPolicy(input.partialProfit))||
  (Object.hasOwn(input,'regimeContext')&&!validRegimeContext(input.regimeContext))||
  !Number.isFinite(iso(input.asOf))||iso(input.asOf)>now||
  !validPaperPremiumPolicy(input.policy))
  return fail('INVALID','INVALID_PREMIUM_REVIEW_INPUT');
 try{return db.transaction(()=>{
  if(!active(db,p))return fail('DENIED','SESSION_UNAVAILABLE');
  const row=find(db,p.userId,scenarioId);if(!row)return fail('DENIED','SCENARIO_UNAVAILABLE');
  const s=decode(row,p.userId,scenarioId,now);if(!s)return fail('UNAVAILABLE','STORED_SCENARIO_INVALID');
  if(iso(input.asOf)<iso(s.journal.entries.at(-1)!.event.at))return fail('INVALID','EVALUATION_CLOCK_INVALID');
  const lifecycle=replayAdaptivePositionalPaperJournal(s.journal,input.asOf,s.policy,s.sessions);
  const opening=s.journal.entries[0].event;
  if(opening.kind!=='OPEN_PAPER_NRML'||!units(lifecycle.paperRemainingQuantity)||lifecycle.paperRemainingQuantity%opening.lotSize!==0)
   return fail('INVALID','NO_OPEN_SIMULATED_RESIDUAL');
  let quotes:Phase76PaperQuote[]=[];
  let confirmationBoundary=-Infinity;
  for(const row of s.journal.entries){
   const e=row.event;
   if(e.kind==='RECOVERY_STARTED'||e.kind==='SIMULATED_EXIT_FILL'){
    quotes=[];confirmationBoundary=iso(e.at);continue;
   }
   // Receipt after a reset is insufficient: the observation must also be
   // strictly newer than the simulated fill or recovery boundary.
   if(e.kind==='OPTION_L1_OBSERVED'&&iso(e.quote.observedAt)>confirmationBoundary)quotes.push({
    source:'MANUAL_OR_SYNTHETIC_PAPER_MARK_NOT_VERIFIED_L1',
    observedAt:e.quote.observedAt,receivedAt:e.at,bestBidPremiumPoints:e.quote.bid,
    displayedBestBidDepthLots:Math.floor(e.quote.bidQty/opening.lotSize)
   });
  }
  const risk=reviewPhase76NrmlPaperRisk({mode:'OFFLINE_NRML_PAPER_RISK_REVIEW_V1',evaluationAt:input.asOf,
   position:{source:'HYPOTHETICAL_LONG_OPTION_NOT_BROKER_POSITION',instrumentKey:opening.instrumentKey,horizon:s.horizon,optionType:s.optionType,
    enteredAt:opening.at,assumedExchangeExpiryDateIST:opening.expiry,lotSize:opening.lotSize,lots:lifecycle.paperRemainingQuantity/opening.lotSize,
    assumedEntryAskPremiumPoints:opening.entryAsk,assumedNonRecoverableFeesINR:0},policy:input.policy as unknown as Phase76PaperPolicy,quotes});
  if(risk.status==='INVALID_INPUT')return fail('INVALID','PREMIUM_REVIEW_POLICY_OR_QUOTE_INVALID');
  // The confirmed paper high-water mark may persist overnight; a recent bid
  // from a closed or previous declared session is NOT a current mark.
  const evaluation=iso(input.asOf);
  const currentSession=s.sessions.find(x=>x.sessionDate===day(evaluation)&&evaluation>=iso(x.openAt)&&evaluation<iso(x.closeAt)&&x.sessionDate<=opening.expiry);
  const lastQuote=quotes.at(-1);
  const markInDeclaredSession=!!currentSession&&!!lastQuote&&iso(lastQuote.observedAt)>=iso(currentSession.openAt)&&iso(lastQuote.observedAt)<iso(currentSession.closeAt);
  if(!markInDeclaredSession){
   risk.latestIndicativeBidMarkINR=null;
   risk.latestIndicativePnLAfterFeesINR=null;
   risk.volatilitySampleCount=0;risk.meanAbsoluteBidChangePoints=null;
   if(risk.trailingDistanceMode==='VOLATILITY_AWARE'&&!risk.alerts.includes('VOLATILITY_EVIDENCE_INSUFFICIENT_REVIEW'))risk.alerts.push('VOLATILITY_EVIDENCE_INSUFFICIENT_REVIEW');
   risk.status='PAPER_REVIEW_REQUIRED';
   if(!risk.alerts.includes('STALE_OR_MISSING_QUOTE_REVIEW'))risk.alerts.push('STALE_OR_MISSING_QUOTE_REVIEW');
   risk.alerts=risk.alerts.filter(a=>!['INDICATIVE_LOSS_BUDGET_REVIEW','TRAIL_BREACH_REVIEW','PRE_TARGET_GIVEBACK_REVIEW','OVERNIGHT_GAP_THROUGH_TRAIL_REVIEW'].includes(a));
   risk.reasonCodes.push('CURRENT_MARK_OUTSIDE_DECLARED_SESSION_OR_UNAVAILABLE');
  }
  const expiryReview=reviewPositionalExpiry({asOf:input.asOf,expiry:opening.expiry,sessions:s.sessions,entryAsk:opening.entryAsk,policy:s.policy,report:lifecycle});
  const overnightStress=reviewOvernightStress({asOf:input.asOf,expiry:opening.expiry,sessions:s.sessions,quote:lastQuote,lotSize:opening.lotSize,entryAsk:opening.entryAsk,policy:s.policy,report:lifecycle});
  const regimeContext=validRegimeContext(input.regimeContext)?reviewPositionRegime(input.regimeContext,input.asOf,s.sessions,s.optionType):null;
  const partialProfit=validPartialProfitPolicy(input.partialProfit)?previewPartialProfit({
   policy:input.partialProfit,lotSize:opening.lotSize,openingQuantity:opening.quantity,remainingQuantity:lifecycle.paperRemainingQuantity,
   lifecycleStatus:lifecycle.status,pendingQuantity:lifecycle.openExitRequestQuantity,markInSession:markInDeclaredSession,
   currentBid:risk.latestIndicativeBidMarkINR===null?null:lastQuote?.bestBidPremiumPoints??null,entryAsk:opening.entryAsk,
   confirmedGain:risk.confirmedPeakPremiumGainPoints===null?null:risk.confirmedPeakPremiumGainPoints-0.005,trail:risk.hypotheticalTrailAlertPremiumPoints,
   armGain:input.policy.armGainPremiumPoints,targetGain:input.policy.targetAlertPremiumPoints,alerts:risk.alerts}):null;
  return {...AUTH,status:'OK' as const,scenarioId,revision:row.revision,tailHash:row.tail_hash,asOf:input.asOf,evaluatedPolicy:{...input.policy},evaluatedPartialProfitPolicy:input.partialProfit??null,partialProfit,regimeContext,overnightStress,expiryReview,lifecycleStatus:lifecycle.status,
   feesExcluded:true,calendarAuthenticated:false,confirmationWindowResetAfterPartialOrRecovery:true,markInDeclaredSession,review:risk};
 })();}catch{return fail('UNAVAILABLE','PREMIUM_REVIEW_UNAVAILABLE');}
}
