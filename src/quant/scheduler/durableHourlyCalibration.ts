import type Database from 'better-sqlite3';
import type {CalibrationReport} from '../learning/calibrationEngine.js';

type Summary=Pick<CalibrationReport,'asOf'|'overallBrierScore'|'reliabilityStatus'>;
type Result={status:'COMPUTED';report:CalibrationReport}|{status:'EXISTING';summary:Summary}|{status:'UNAVAILABLE'};
type Row={hour_key:string;as_of:string;score:number;reliability:string;recorded_ms:number};
const clockValid=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<8640000000000000-19800000;
function hourKey(ms:number):string{
 const d=new Date(ms+19800000);
 return d.toISOString().slice(0,10)+'_'+d.getUTCHours();
}
const reliability=(v:unknown):v is Summary['reliabilityStatus']=>typeof v==='string'&&['EXCELLENT','ACCEPTABLE','DEGRADED','INSUFFICIENT_DATA'].includes(v);
const score=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const validSummary=(s:Summary,key:string,now:number)=>!!s&&typeof s.asOf==='string'&&Number.isFinite(Date.parse(s.asOf))&&Date.parse(s.asOf)<=now&&hourKey(Date.parse(s.asOf))===key&&score(s.overallBrierScore)&&reliability(s.reliabilityStatus);
const decode=(r:Row)=>({asOf:r.as_of,overallBrierScore:r.score,reliabilityStatus:r.reliability as Summary['reliabilityStatus']});
/** Shared-SQLite hourly calibration checkpoint. Callback must be synchronous
 * read-only calibration, not external I/O, broker work or mutation of model
 * parameters. Only summary telemetry is stored; not proof of model quality. */
export function runDurableHourlyCalibration(db:Database.Database,key:string,compute:()=>CalibrationReport,clock:()=>number=Date.now):Result{
 try{
  const start=clock();
  if(!clockValid(start)||hourKey(start)!==key||typeof compute!=='function'||db.inTransaction)return {status:'UNAVAILABLE'};
  return db.transaction(():Result=>{
   db.exec(`CREATE TABLE IF NOT EXISTS quant_hourly_calibration_v1(hour_key TEXT PRIMARY KEY,as_of TEXT NOT NULL,score REAL NOT NULL,reliability TEXT NOT NULL,recorded_ms INTEGER NOT NULL)`);
   const read=()=>db.prepare('SELECT hour_key,as_of,score,reliability,recorded_ms FROM quant_hourly_calibration_v1 WHERE hour_key=?').get(key) as Row|undefined;
   const old=read();
   if(old){
    const summary=decode(old);
    if(old.hour_key!==key||!clockValid(old.recorded_ms)||old.recorded_ms>start||hourKey(old.recorded_ms)!==key||!validSummary(summary,key,old.recorded_ms))throw Error('CALIBRATION_CHECKPOINT_INVALID');
    return {status:'EXISTING',summary};
   }
   const report=compute(),end=clock();
   if(!clockValid(end)||end<start||hourKey(end)!==key||!validSummary(report,key,end)||Date.parse(report.asOf)<start||read())throw Error('CALIBRATION_RESULT_INVALID');
   const w=db.prepare('INSERT INTO quant_hourly_calibration_v1 VALUES(?,?,?,?,?)').run(key,report.asOf,report.overallBrierScore,report.reliabilityStatus,end);
   const saved=read();
   if(w.changes!==1||!saved||saved.hour_key!==key||saved.as_of!==report.asOf||saved.score!==report.overallBrierScore||saved.reliability!==report.reliabilityStatus||saved.recorded_ms!==end)throw Error('CALIBRATION_CHECKPOINT_UNCONFIRMED');
   return {status:'COMPUTED',report};
  }).immediate();
 }catch{return {status:'UNAVAILABLE'};}
}

/** Current IST-hour checkpoint presence; no model reliability authorization. */
export function inspectHourlyCalibration(db:Database.Database,now:number){
 const unknown={status:'UNKNOWN' as const,recordedAt:null};
 try{
  if(!clockValid(now))return unknown;
  const key=hourKey(now);
  return db.transaction(()=>{
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='quant_hourly_calibration_v1'").get())return {status:'EMPTY' as const,recordedAt:null};
   const row=db.prepare('SELECT hour_key,as_of,score,reliability,recorded_ms FROM quant_hourly_calibration_v1 WHERE hour_key=?').get(key) as Row|undefined;
   if(!row)return {status:'EMPTY' as const,recordedAt:null};
   if(row.hour_key!==key||!clockValid(row.recorded_ms)||row.recorded_ms>now||hourKey(row.recorded_ms)!==key||!validSummary(decode(row),key,row.recorded_ms))return unknown;
   return {status:'RECORDED' as const,recordedAt:row.recorded_ms};
  })();
 }catch{return unknown;}
}
