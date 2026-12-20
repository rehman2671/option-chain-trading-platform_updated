import type Database from 'better-sqlite3';
import {listPositionalPaperScenarios} from './durablePositionalPaperScenario.js';
/** Local diagnostic incident lifecycle, never an order or notification dispatcher. */
export function initPaperBreachIncidents(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS paper_breach_incident_v1(
 id INTEGER PRIMARY KEY,owner_id TEXT NOT NULL,opened_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,
 resolved_at INTEGER,reason_json TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS paper_breach_one_open_v1 ON paper_breach_incident_v1(owner_id) WHERE resolved_at IS NULL;`);
}
export function observePaperBreach(db:Database.Database,ownerId:string,now=Date.now()){
 try{return db.transaction(()=>{
  const u=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(ownerId) as {session_version:number}|undefined;
  if(!u||!Number.isSafeInteger(now)||now<=0)return 'UNAVAILABLE';
  const list=listPositionalPaperScenarios(db,{userId:ownerId,sessionVersion:u.session_version},now);
  if(list.status!=='OK')return 'UNAVAILABLE';
  const report=list.portfolioBreach;
  if(!('breaches' in report))return 'UNAVAILABLE';
  const open=db.prepare('SELECT id,last_seen_at FROM paper_breach_incident_v1 WHERE owner_id=? AND resolved_at IS NULL').get(ownerId) as {id:number;last_seen_at:number}|undefined;
  if(open&&now<open.last_seen_at)return 'UNAVAILABLE';
  if(report.status==='BUDGET_BREACHED'){
   const reasons=JSON.stringify(report.breaches);
   if(open)db.prepare('UPDATE paper_breach_incident_v1 SET last_seen_at=?,reason_json=? WHERE id=?').run(now,reasons,open.id);
   else db.prepare('INSERT INTO paper_breach_incident_v1(owner_id,opened_at,last_seen_at,reason_json) VALUES(?,?,?,?)').run(ownerId,now,now,reasons);
   return open?'ONGOING':'OPENED';
  }
  if(open){db.prepare('UPDATE paper_breach_incident_v1 SET resolved_at=?,last_seen_at=? WHERE id=?').run(now,now,open.id);return 'RESOLVED';}
  return 'CLEAR';
 }).immediate();}catch{return 'UNAVAILABLE';}
}
export function installPaperBreachWorker(db:Database.Database,enabled:()=>boolean){
 initPaperBreachIncidents(db);
 let cursor='';
 const tick=()=>{
  if(!enabled())return;
  try{
   const owners=db.prepare('SELECT a.owner_id FROM positional_paper_admission_v1 a JOIN users u ON u.id=a.owner_id WHERE u.is_active=1 AND a.owner_id>? ORDER BY a.owner_id LIMIT 20').all(cursor) as {owner_id:string}[];
   for(const owner of owners){observePaperBreach(db,owner.owner_id);cursor=owner.owner_id;}
   if(owners.length<20)cursor='';
  }catch{/* retry on next bounded tick */}
 };
 const timer=setInterval(tick,30000);timer.unref();
 return ()=>clearInterval(timer);
}
