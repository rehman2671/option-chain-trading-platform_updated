import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import type {DailyResearchCycleSummary} from '../learning/continuousResearch.js';

type Claim={day_key:string;token:string;state:'CLAIMED'|'COMPLETED';claimed_at:number;completed_at:number|null;cycle_id:string|null};
type Result={status:'COMPLETED';summary:DailyResearchCycleSummary}|{status:'ALREADY_CLAIMED'|'UNAVAILABLE'};
const civil=(day:string)=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T00:00:00Z'))&&new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day;
const istDay=(ms:number)=>new Date(ms+19800000).toISOString().slice(0,10);
const validClock=(ms:number)=>Number.isSafeInteger(ms)&&ms>0&&ms<8640000000000000-19800000;
const read=(db:Database.Database,day:string)=>db.prepare('SELECT day_key,token,state,claimed_at,completed_at,cycle_id FROM quant_daily_scheduler_claim_v1 WHERE day_key=?').get(day) as Claim|undefined;
const tokenValid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f-]{36}$/.test(v);
const validClaim=(r:Claim,day:string,now:number)=>r.day_key===day&&tokenValid(r.token)&&validClock(r.claimed_at)&&r.claimed_at<=now&&istDay(r.claimed_at)===day&&
 (r.state==='CLAIMED'?r.completed_at===null&&r.cycle_id===null:r.state==='COMPLETED'&&r.completed_at!==null&&validClock(r.completed_at)&&r.completed_at>=r.claimed_at&&r.completed_at<=now&&typeof r.cycle_id==='string'&&r.cycle_id.startsWith('CYCLE-')&&r.cycle_id.length<=128);
function persistedSummary(db:Database.Database,s:DailyResearchCycleSummary,day:string,start:number,end:number):boolean{
 if(!s||s.triggerSource!=='SCHEDULED'||typeof s.cycleId!=='string'||!s.cycleId.startsWith('CYCLE-')||s.cycleId.length>128||
 !['COMPLETED','INSUFFICIENT_DATA'].includes(s.status)||!Number.isSafeInteger(s.tradesAnalyzedCount)||s.tradesAnalyzedCount<0||
 !Number.isFinite(s.totalNetPnlReviewed)||!Number.isFinite(s.winRateRealizedPct)||s.winRateRealizedPct<0||s.winRateRealizedPct>100||
 !Number.isSafeInteger(s.hypothesesGeneratedCount)||s.hypothesesGeneratedCount<0||!Array.isArray(s.topGeneratedHypotheses)||
 typeof s.executionTimestamp!=='string')return false;
 const ts=Date.parse(s.executionTimestamp);
 if(!Number.isFinite(ts)||ts<start||ts>end||istDay(ts)!==day)return false;
 const r=db.prepare('SELECT id,cycle_id,execution_timestamp,trades_analyzed_count,total_net_pnl_reviewed,win_rate_realized_pct,hypotheses_generated_count,top_generated_hypotheses,regime_performance_summary,status FROM quant_research_cycles WHERE cycle_id=? LIMIT 2').all(s.cycleId) as Record<string,unknown>[];
 return r.length===1&&r[0].id===s.cycleId&&r[0].cycle_id===s.cycleId&&r[0].execution_timestamp===s.executionTimestamp&&r[0].trades_analyzed_count===s.tradesAnalyzedCount&&
 r[0].total_net_pnl_reviewed===s.totalNetPnlReviewed&&r[0].win_rate_realized_pct===s.winRateRealizedPct&&r[0].hypotheses_generated_count===s.hypothesesGeneratedCount&&
 r[0].top_generated_hypotheses===JSON.stringify(s.topGeneratedHypotheses)&&r[0].regime_performance_summary===JSON.stringify(s.regimePerformanceSummary)&&r[0].status===s.status;
}
/** At-most-one automatic attempt per IST day on a shared SQLite database.
 * Claim commits before invoking existing research code (which has memory
 * effects and catches some persistence failures). Ambiguous interruption
 * deliberately leaves CLAIMED; no timeout takeover or automatic retry.
 * Manual research remains separate; no order execution authority. */
export function runDurableScheduledResearch(db:Database.Database,day:string,run:()=>DailyResearchCycleSummary,clock:()=>number=Date.now):Result{
 const unavailable=():Result=>({status:'UNAVAILABLE'});
 try{
  const start=clock();
  if(!validClock(start)||!civil(day)||istDay(start)!==day||typeof run!=='function'||db.inTransaction)return unavailable();
  const token=randomUUID();
  const claim=db.transaction(()=>{
   db.exec(`CREATE TABLE IF NOT EXISTS quant_daily_scheduler_claim_v1(
    day_key TEXT PRIMARY KEY,token TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('CLAIMED','COMPLETED')),
    claimed_at INTEGER NOT NULL,completed_at INTEGER,cycle_id TEXT)`);
   const old=read(db,day);
   if(old){if(!validClaim(old,day,start))throw Error('INVALID_DAILY_CLAIM');return false;}
   const w=db.prepare("INSERT INTO quant_daily_scheduler_claim_v1 VALUES(?,?,'CLAIMED',?,NULL,NULL)").run(day,token,start);
   const saved=read(db,day);
   if(w.changes!==1||!saved||!validClaim(saved,day,start)||saved.token!==token||saved.state!=='CLAIMED'||saved.claimed_at!==start)throw Error('DAILY_CLAIM_UNCONFIRMED');
   return true;
  }).immediate();
  if(!claim)return {status:'ALREADY_CLAIMED'};
  const summary=run();
  const end=clock();
  if(!validClock(end)||end<start)return unavailable();
  return db.transaction(():Result=>{
   const saved=read(db,day);
   if(!saved||!validClaim(saved,day,end)||saved.token!==token||saved.state!=='CLAIMED'||saved.claimed_at!==start||!persistedSummary(db,summary,day,start,end))return unavailable();
   const w=db.prepare("UPDATE quant_daily_scheduler_claim_v1 SET state='COMPLETED',completed_at=?,cycle_id=? WHERE day_key=? AND token=? AND state='CLAIMED'").run(end,summary.cycleId,day,token);
   const after=read(db,day);
   if(w.changes!==1||!after||!validClaim(after,day,end)||after.token!==token||after.claimed_at!==start||after.state!=='COMPLETED'||after.completed_at!==end||after.cycle_id!==summary.cycleId||!persistedSummary(db,summary,day,start,end))throw Error('DAILY_COMPLETION_UNCONFIRMED');
   return {status:'COMPLETED',summary};
  }).immediate();
 }catch{return unavailable();}
}

/** Current IST-day read-only claim status, not a research-quality certificate. */
export function inspectDailyScheduledResearch(db:Database.Database,now:number){
 const unknown={status:'UNKNOWN' as const,claimedAt:null,completedAt:null};
 try{
  if(!validClock(now))return unknown;
  const day=istDay(now);
  return db.transaction(()=>{
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quant_daily_scheduler_claim_v1'").get())return {status:'EMPTY' as const,claimedAt:null,completedAt:null};
   const row=read(db,day);
   if(!row)return {status:'EMPTY' as const,claimedAt:null,completedAt:null};
   if(!validClaim(row,day,now))return unknown;
   return {status:row.state==='CLAIMED'?'ACTIVE_REVIEW_REQUIRED' as const:'COMPLETED' as const,claimedAt:row.claimed_at,completedAt:row.completed_at};
  })();
 }catch{return unknown;}
}
