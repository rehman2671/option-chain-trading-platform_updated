import type Database from 'better-sqlite3';
import {listPositionalPaperScenarios} from './durablePositionalPaperScenario.js';
/** Local diagnostic incident lifecycle, never an order or notification dispatcher. */
export function initPaperBreachIncidents(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS paper_breach_incident_v1(
 id INTEGER PRIMARY KEY,owner_id TEXT NOT NULL,opened_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,
 resolved_at INTEGER,reason_json TEXT NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS paper_breach_one_open_v1 ON paper_breach_incident_v1(owner_id) WHERE resolved_at IS NULL;
 CREATE TABLE IF NOT EXISTS paper_breach_ack_v1(incident_id INTEGER PRIMARY KEY,owner_id TEXT NOT NULL,acknowledged_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS paper_breach_outbox_v1(incident_id INTEGER NOT NULL,owner_id TEXT NOT NULL,event_kind TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(incident_id,event_kind));
 CREATE TABLE IF NOT EXISTS paper_breach_health_v1(owner_id TEXT PRIMARY KEY,observed_at INTEGER NOT NULL,outcome TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS paper_breach_delivery_v1(incident_id INTEGER NOT NULL,event_kind TEXT NOT NULL,owner_id TEXT NOT NULL,attempts INTEGER NOT NULL,next_at INTEGER NOT NULL,delivered_at INTEGER,PRIMARY KEY(incident_id,event_kind));
 CREATE TABLE IF NOT EXISTS paper_breach_inbox_v1(incident_id INTEGER NOT NULL,event_kind TEXT NOT NULL,owner_id TEXT NOT NULL,received_at INTEGER NOT NULL,PRIMARY KEY(incident_id,event_kind));
 CREATE TABLE IF NOT EXISTS paper_breach_retry_audit_v1(incident_id INTEGER NOT NULL,event_kind TEXT NOT NULL,owner_id TEXT NOT NULL,retried_at INTEGER NOT NULL,PRIMARY KEY(incident_id,event_kind));`);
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
   else {
    const inserted=db.prepare('INSERT INTO paper_breach_incident_v1(owner_id,opened_at,last_seen_at,reason_json) VALUES(?,?,?,?)').run(ownerId,now,now,reasons);
    db.prepare("INSERT INTO paper_breach_outbox_v1 VALUES(?,?,'OPENED',?)").run(inserted.lastInsertRowid,ownerId,now);
   }
   return open?'ONGOING':'OPENED';
  }
  if(open){db.prepare('UPDATE paper_breach_incident_v1 SET resolved_at=?,last_seen_at=? WHERE id=?').run(now,now,open.id);db.prepare("INSERT INTO paper_breach_outbox_v1 VALUES(?,?,'RESOLVED',?)").run(open.id,ownerId,now);return 'RESOLVED';}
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
   for(const owner of owners){const at=Date.now(),outcome=observePaperBreach(db,owner.owner_id,at);
    db.prepare('INSERT INTO paper_breach_health_v1 VALUES(?,?,?) ON CONFLICT(owner_id) DO UPDATE SET observed_at=excluded.observed_at,outcome=excluded.outcome WHERE excluded.observed_at>=observed_at').run(owner.owner_id,at,outcome);
    cursor=owner.owner_id;}
   if(owners.length<20)cursor='';
   deliverPaperInboxBatch(db);
  }catch{/* retry on next bounded tick */}
 };
 const timer=setInterval(tick,30000);timer.unref();
 return ()=>clearInterval(timer);
}

type Principal={userId:string;sessionVersion:number};
const flags={orderAuthorized:false as const,liveExecutionAuthorized:false as const};
function authorized(db:Database.Database,p:Principal){
 const u=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 return !!u&&u.session_version===p.sessionVersion;
}
export function readPaperIncidents(db:Database.Database,p:Principal){
 try{initPaperBreachIncidents(db);return db.transaction(()=>{
  if(!authorized(db,p))return {...flags,status:'DENIED' as const};
  const items=db.prepare('SELECT i.id,i.opened_at,i.last_seen_at,i.resolved_at,i.reason_json,a.acknowledged_at FROM paper_breach_incident_v1 i LEFT JOIN paper_breach_ack_v1 a ON a.incident_id=i.id AND a.owner_id=i.owner_id WHERE i.owner_id=? ORDER BY (i.resolved_at IS NULL) DESC,i.id DESC LIMIT 100').all(p.userId);
  const notifications=db.prepare('SELECT incident_id,event_kind,created_at FROM paper_breach_outbox_v1 WHERE owner_id=? ORDER BY created_at DESC,incident_id DESC LIMIT 100').all(p.userId);
  const inbox=db.prepare('SELECT incident_id,event_kind,received_at FROM paper_breach_inbox_v1 WHERE owner_id=? ORDER BY received_at DESC,incident_id DESC LIMIT 100').all(p.userId);
  const exhausted=db.prepare('SELECT d.incident_id,d.event_kind,d.next_at,d.attempts,CASE WHEN a.incident_id IS NULL THEN 1 ELSE 0 END AS retry_available FROM paper_breach_delivery_v1 d LEFT JOIN paper_breach_retry_audit_v1 a ON a.incident_id=d.incident_id AND a.event_kind=d.event_kind WHERE d.owner_id=? AND d.delivered_at IS NULL AND d.attempts>=5 ORDER BY d.next_at DESC LIMIT 100').all(p.userId);
  const health=db.prepare('SELECT observed_at,outcome FROM paper_breach_health_v1 WHERE owner_id=?').get(p.userId)??null;
  return {...flags,status:'OK' as const,items,notifications,inbox,exhausted,health,workerConfigured:process.env.PAPER_BREACH_WORKER_ENABLED==='true'&&process.env.PAPER_STAGING_MODE!=='1'&&process.env.PAPER_RC_LOCKED!=='1'};
 })();}catch{return {...flags,status:'UNAVAILABLE' as const};}
}
export function acknowledgePaperIncident(db:Database.Database,p:Principal,id:number,expectedLastSeen:number,now=Date.now()){
 if(![id,expectedLastSeen,now].every(x=>Number.isSafeInteger(x)&&x>0)||now<expectedLastSeen)return {...flags,status:'INVALID' as const};
 try{initPaperBreachIncidents(db);return db.transaction(()=>{
  if(!authorized(db,p))return {...flags,status:'DENIED' as const};
  const row=db.prepare('SELECT last_seen_at,resolved_at FROM paper_breach_incident_v1 WHERE id=? AND owner_id=?').get(id,p.userId) as {last_seen_at:number;resolved_at:number|null}|undefined;
  if(!row||row.resolved_at!==null||row.last_seen_at!==expectedLastSeen)return {...flags,status:'CONFLICT' as const};
  db.prepare('INSERT OR IGNORE INTO paper_breach_ack_v1(incident_id,owner_id,acknowledged_at) VALUES(?,?,?)').run(id,p.userId,now);
  return {...flags,status:'OK' as const};
 }).immediate();}catch{return {...flags,status:'UNAVAILABLE' as const};}
}

/** Atomic local inbox delivery. No network side effects; rollback permits safe retry. */
export function deliverPaperInboxBatch(db:Database.Database,now=Date.now()){
 if(!Number.isSafeInteger(now)||now<=0)return 0;
 const rows=db.prepare(`SELECT o.incident_id,o.event_kind,o.owner_id FROM paper_breach_outbox_v1 o JOIN users u ON u.id=o.owner_id AND u.is_active=1 LEFT JOIN paper_breach_delivery_v1 d ON d.incident_id=o.incident_id AND d.event_kind=o.event_kind WHERE o.created_at<=? AND (d.incident_id IS NULL OR (d.delivered_at IS NULL AND d.attempts<5 AND d.next_at<=?)) ORDER BY o.created_at,o.incident_id,o.event_kind LIMIT 20`).all(now,now) as {incident_id:number;event_kind:string;owner_id:string}[];
 let delivered=0;
 for(const r of rows){
  try{
   const done=db.transaction(()=>{
    const current=db.prepare('SELECT attempts,next_at,delivered_at FROM paper_breach_delivery_v1 WHERE incident_id=? AND event_kind=?').get(r.incident_id,r.event_kind) as {attempts:number;next_at:number;delivered_at:number|null}|undefined;
    if(current&&(current.delivered_at!==null||current.attempts>=5||current.next_at>now))return false;
    if(!db.prepare('SELECT 1 FROM users WHERE id=? AND is_active=1').get(r.owner_id))return false;
    db.prepare('INSERT OR IGNORE INTO paper_breach_inbox_v1 VALUES(?,?,?,?)').run(r.incident_id,r.event_kind,r.owner_id,now);
    db.prepare('INSERT INTO paper_breach_delivery_v1 VALUES(?,?,?,?,?,?) ON CONFLICT(incident_id,event_kind) DO UPDATE SET attempts=excluded.attempts,delivered_at=excluded.delivered_at').run(r.incident_id,r.event_kind,r.owner_id,(current?.attempts??0)+1,now,now);
    return true;
   }).immediate();
   if(done)delivered++;
  }catch{
   try{db.transaction(()=>{
    const d=db.prepare('SELECT attempts,next_at,delivered_at FROM paper_breach_delivery_v1 WHERE incident_id=? AND event_kind=?').get(r.incident_id,r.event_kind) as {attempts:number;next_at:number;delivered_at:number|null}|undefined;
    if(d&&(d.delivered_at!==null||d.attempts>=5||d.next_at>now))return;
    const attempts=(d?.attempts??0)+1;
    db.prepare('INSERT INTO paper_breach_delivery_v1 VALUES(?,?,?,?,?,NULL) ON CONFLICT(incident_id,event_kind) DO UPDATE SET attempts=excluded.attempts,next_at=excluded.next_at').run(r.incident_id,r.event_kind,r.owner_id,attempts,now+30000*2**(attempts-1));
   }).immediate();}catch{/* storage unavailable; retry next scan */}
  }
 }
 return delivered;
}

/** One explicit recovery cycle per exhausted local event; never sends external messages. */
export function retryExhaustedPaperDelivery(db:Database.Database,p:Principal,id:number,kind:string,expectedNextAt:number,now=Date.now()){
 if(![id,expectedNextAt,now].every(x=>Number.isSafeInteger(x)&&x>0)||!['OPENED','RESOLVED'].includes(kind))return {...flags,status:'INVALID' as const};
 try{initPaperBreachIncidents(db);return db.transaction(()=>{
  if(!authorized(db,p))return {...flags,status:'DENIED' as const};
  const row=db.prepare('SELECT d.attempts,d.next_at,d.delivered_at FROM paper_breach_delivery_v1 d JOIN paper_breach_outbox_v1 o ON o.incident_id=d.incident_id AND o.event_kind=d.event_kind AND o.owner_id=d.owner_id WHERE d.incident_id=? AND d.event_kind=? AND d.owner_id=?').get(id,kind,p.userId) as {attempts:number;next_at:number;delivered_at:number|null}|undefined;
  if(!row||row.attempts!==5||row.delivered_at!==null||row.next_at!==expectedNextAt)return {...flags,status:'CONFLICT' as const};
  if(db.prepare('SELECT 1 FROM paper_breach_inbox_v1 WHERE incident_id=? AND event_kind=?').get(id,kind))return {...flags,status:'CONFLICT' as const};
  const inserted=db.prepare('INSERT OR IGNORE INTO paper_breach_retry_audit_v1 VALUES(?,?,?,?)').run(id,kind,p.userId,now);
  if(inserted.changes!==1)return {...flags,status:'CONFLICT' as const};
  db.prepare('UPDATE paper_breach_delivery_v1 SET attempts=0,next_at=? WHERE incident_id=? AND event_kind=? AND owner_id=?').run(now,id,kind,p.userId);
  return {...flags,status:'OK' as const};
 }).immediate();}catch{return {...flags,status:'UNAVAILABLE' as const};}
}
