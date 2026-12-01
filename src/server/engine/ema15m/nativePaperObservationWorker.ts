import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';
import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal} from '../../release/serverBrokerOwnerBinding.js';
import {readPositionalPaperScenario} from './durablePositionalPaperScenario.js';
import {captureNativePaperObservation,type NativePaperQuoteProvider} from './nativePaperObservationArchive.js';

const MINUTE=60000,TTL=8*60*MINUTE,MAX_ATTEMPTS=120,LEASE=30000;
const auth={mode:'NATIVE_PAPER_OBSERVATION_WORKER_ONLY' as const,orderAuthorized:false as const,liveExecutionAuthorized:false as const,journalMutated:false as const,brokerFillVerified:false as const};
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const validClock=(x:number)=>Number.isSafeInteger(x)&&x>=946684800000&&x<4102444800000;
const fail=(status:'DENIED'|'INVALID'|'UNAVAILABLE'|'CONFLICT',reason:string)=>({...auth,status,reason});
type Job={owner_id:string;scenario_id:string;session_version:number;account_scope:string;auth_epoch:number;instance_id:string;generation:string;enabled:number;
 expires_at:number;next_at:number;attempts:number;successes:number;lease_id:string|null;lease_until:number|null;last_status:string};
export function initNativePaperObservationWorker(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS native_paper_worker_v1(
 owner_id TEXT NOT NULL,scenario_id TEXT NOT NULL,session_version INTEGER NOT NULL,account_scope TEXT NOT NULL,
 auth_epoch INTEGER NOT NULL,instance_id TEXT NOT NULL,generation TEXT NOT NULL,enabled INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,next_at INTEGER NOT NULL,attempts INTEGER NOT NULL,successes INTEGER NOT NULL,
 lease_id TEXT,lease_until INTEGER,last_status TEXT NOT NULL,PRIMARY KEY(owner_id,scenario_id))`);
}
function principalVersion(db:Database.Database,p:VerifiedPrincipal){
 if(!p||!id(p.userId)||p.userId==='GLOBAL'||!Number.isSafeInteger(p.sessionVersion)||p.sessionVersion<0)return null;
 const r=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
 return r?.session_version===p.sessionVersion?r.session_version:null;
}
const get=(db:Database.Database,p:VerifiedPrincipal,s:string)=>db.prepare('SELECT * FROM native_paper_worker_v1 WHERE owner_id=? AND scenario_id=?').get(p.userId,s) as Job|undefined;
function bind(db:Database.Database,p:VerifiedPrincipal,provider:NativePaperQuoteProvider,now:number){
 const c=provider.getLiveConnectionStatus();
 return resolveServerBrokerOwnerBinding(p,principalVersion(db,p),{isConnected:c.isConnected,userId:c.userId,authEpoch:provider.getBrokerAuthEpoch()},process.env.BROKER_PREPARATION_OWNER_MAP,now);
}
function scenarioOpen(db:Database.Database,p:VerifiedPrincipal,s:string,now:number){
 const r=readPositionalPaperScenario(db,p,s,undefined,now);
 if(r.status!=='OK'||r.report.paperRemainingQuantity<=0)return false;
 const opening=r.journal.entries[0]?.event,day=new Date(now+19800000).toISOString().slice(0,10);
 if(opening?.kind!=='OPEN_PAPER_NRML'||opening.expiry<day)return false;
 return r.declaredSessions.some(x=>x.sessionDate===day&&Date.parse(x.openAt)<=now&&now<Date.parse(x.closeAt));
}
export class NativePaperObservationWorker{
 private readonly instance=randomUUID();
 private running=false;
 private stopped=false;
 private timer:ReturnType<typeof setInterval>|null=null;
 constructor(private readonly db:Database.Database,private readonly provider:NativePaperQuoteProvider,
   private readonly allowed:()=>boolean,private readonly time:()=>number=Date.now){}
 private available(){return !this.stopped&&this.allowed();}
 private usable(j:Job,now:number){
  return j.enabled===1&&j.instance_id===this.instance&&j.expires_at>now&&Number.isSafeInteger(j.attempts)&&j.attempts>=0&&j.attempts<=MAX_ATTEMPTS;
 }
 private view(j:Job|undefined,now:number){
  const enabled=!!j&&this.available()&&this.usable(j,now)&&j.attempts<MAX_ATTEMPTS;
  return {...auth,status:'OK' as const,enabled,configured:this.allowed(),intervalSeconds:60,
   expiresAt:j?.expires_at??null,nextAt:enabled?j!.next_at:null,attempts:j?.attempts??0,successes:j?.successes??0,
   maxAttempts:MAX_ATTEMPTS,lastStatus:!j?'NOT_CONFIGURED':j.enabled===1&&j.instance_id!==this.instance?'REARM_AFTER_RESTART':j.enabled===1&&j.expires_at<=now?'EXPIRED':j.enabled===1&&j.attempts>=MAX_ATTEMPTS?'ATTEMPT_LIMIT':j.last_status};
 }
 status(p:VerifiedPrincipal,s:string){
  try{const now=this.time();if(!id(s)||!validClock(now))return fail('INVALID','INVALID_REQUEST');
   if(principalVersion(this.db,p)===null||readPositionalPaperScenario(this.db,p,s,undefined,now).status!=='OK')return fail('DENIED','SCENARIO_UNAVAILABLE');
   return this.view(get(this.db,p,s),now);
  }catch{return fail('UNAVAILABLE','WORKER_STATUS_UNAVAILABLE');}
 }
 configure(p:VerifiedPrincipal,s:string,enabled:boolean){
  try{const now=this.time();if(!id(s)||typeof enabled!=='boolean'||!validClock(now))return fail('INVALID','INVALID_REQUEST');
   return this.db.transaction(()=>{
    if(principalVersion(this.db,p)===null||readPositionalPaperScenario(this.db,p,s,undefined,now).status!=='OK')return fail('DENIED','SCENARIO_UNAVAILABLE');
    const old=get(this.db,p,s);
    if(!enabled){
     if(old)this.db.prepare("UPDATE native_paper_worker_v1 SET enabled=0,lease_id=NULL,lease_until=NULL,last_status='STOPPED' WHERE owner_id=? AND scenario_id=?").run(p.userId,s);
     return this.view(get(this.db,p,s),now);
    }
    if(!this.allowed())return fail('UNAVAILABLE','WORKER_DEPLOYMENT_DISABLED');
    const binding=bind(this.db,p,this.provider,now);
    if(!binding||!scenarioOpen(this.db,p,s,now))return fail('DENIED','OWNER_BINDING_OR_DECLARED_SESSION_UNAVAILABLE');
    if(old&&this.usable(old,now)&&old.attempts<MAX_ATTEMPTS){
     if(old.session_version!==p.sessionVersion||old.account_scope!==binding.accountId||old.auth_epoch!==binding.authEpoch)return fail('CONFLICT','STOP_BEFORE_REARM');
     return this.view(old,now);
    }
    // Limit concurrent enabled jobs across all users on this SQLite database.
    const n=this.db.prepare('SELECT COUNT(*) AS n FROM native_paper_worker_v1 WHERE enabled=1 AND expires_at>? AND attempts<?').get(now,MAX_ATTEMPTS) as {n:number};
    if(n.n>=4&&!(old?.enabled===1&&old.expires_at>now&&old.attempts<MAX_ATTEMPTS))return fail('CONFLICT','WORKER_CAPACITY_REACHED');
    this.db.prepare(`INSERT INTO native_paper_worker_v1 VALUES(?,?,?,?,?,?,?,1,?,?,0,0,NULL,NULL,'ARMED')
     ON CONFLICT(owner_id,scenario_id) DO UPDATE SET session_version=excluded.session_version,account_scope=excluded.account_scope,auth_epoch=excluded.auth_epoch,
     instance_id=excluded.instance_id,generation=excluded.generation,enabled=1,expires_at=excluded.expires_at,next_at=excluded.next_at,
     attempts=0,successes=0,lease_id=NULL,lease_until=NULL,last_status='ARMED'`).run(p.userId,s,p.sessionVersion,binding.accountId,binding.authEpoch,this.instance,randomUUID(),now+TTL,now);
    const saved=get(this.db,p,s);if(!saved||!this.usable(saved,now)||saved.session_version!==p.sessionVersion||saved.auth_epoch!==binding.authEpoch)throw Error('WORKER_WRITE_UNCONFIRMED');
    return this.view(saved,now);
   }).immediate();
  }catch{return fail('UNAVAILABLE','WORKER_CONFIGURE_UNAVAILABLE');}
 }
 private claim(now:number):Job|null{
  return this.db.transaction(()=>{
   const j=this.db.prepare('SELECT * FROM native_paper_worker_v1 WHERE instance_id=? AND enabled=1 AND expires_at>? AND next_at<=? AND attempts<? AND (lease_until IS NULL OR lease_until<=?) ORDER BY next_at,owner_id,scenario_id LIMIT 1')
    .get(this.instance,now,now,MAX_ATTEMPTS,now) as Job|undefined;
   if(!j)return null;
   const p={userId:j.owner_id,sessionVersion:j.session_version};
   const b=bind(this.db,p,this.provider,now);
   if(!b||b.accountId!==j.account_scope||b.authEpoch!==j.auth_epoch){
    this.db.prepare("UPDATE native_paper_worker_v1 SET enabled=0,last_status='IDENTITY_CHANGED',lease_id=NULL,lease_until=NULL WHERE owner_id=? AND scenario_id=? AND generation=?").run(j.owner_id,j.scenario_id,j.generation);return null;
   }
   if(!scenarioOpen(this.db,p,j.scenario_id,now)){
    this.db.prepare("UPDATE native_paper_worker_v1 SET next_at=?,last_status='OUTSIDE_OPEN_DECLARED_SCENARIO',lease_id=NULL,lease_until=NULL WHERE owner_id=? AND scenario_id=? AND generation=?").run(now+MINUTE,j.owner_id,j.scenario_id,j.generation);return null;
   }
   const lease=randomUUID();
   const w=this.db.prepare("UPDATE native_paper_worker_v1 SET attempts=attempts+1,next_at=?,lease_id=?,lease_until=?,last_status='CAPTURE_IN_PROGRESS' WHERE owner_id=? AND scenario_id=? AND generation=? AND enabled=1").run(now+MINUTE,lease,now+LEASE,j.owner_id,j.scenario_id,j.generation);
   if(w.changes!==1)return null;
   const saved=get(this.db,p,j.scenario_id);
   return saved?.lease_id===lease?saved:null;
  }).immediate();
 }
 /** At most one due capture per tick. No retry loop, order call, simulated
  * event or credentials stored. Explicit re-arm required after restart. */
 async tick(){
  if(this.running||!this.allowed())return;
  this.running=true;
  try{
   const now=this.time();if(!validClock(now))return;
   const j=this.claim(now);if(!j)return;
   const p={userId:j.owner_id,sessionVersion:j.session_version};
   const authorized=()=>{
    const t=this.time(),r=get(this.db,p,j.scenario_id);
    if(!this.allowed()||!validClock(t)||!r||!this.usable(r,t)||r.generation!==j.generation||r.lease_id!==j.lease_id||r.lease_until===null||r.lease_until<=t)return false;
    const b=bind(this.db,p,this.provider,t);
    return !!b&&b.accountId===j.account_scope&&b.authEpoch===j.auth_epoch;
   };
   const r=await captureNativePaperObservation(this.db,p,this.provider,j.scenario_id,this.time,authorized);
   this.db.transaction(()=>{
    const current=get(this.db,p,j.scenario_id);
    if(!current||current.generation!==j.generation||current.lease_id!==j.lease_id)return;
    this.db.prepare('UPDATE native_paper_worker_v1 SET successes=successes+?,last_status=?,lease_id=NULL,lease_until=NULL WHERE owner_id=? AND scenario_id=? AND generation=? AND lease_id=?')
      .run(r.status==='OK'?1:0,r.status==='OK'?'CAPTURED':r.status,j.owner_id,j.scenario_id,j.generation,j.lease_id);
   }).immediate();
  }catch{/* SQLite/provider failures never imply a successful capture. */}
  finally{this.running=false;}
 }
 start(){if(this.timer||!this.allowed())return;this.timer=setInterval(()=>void this.tick(),15000);this.timer.unref?.();}
 stop(){this.stopped=true;if(this.timer)clearInterval(this.timer);this.timer=null;}
}

let runtimeWorker:NativePaperObservationWorker|null=null;
export function getNativePaperObservationWorker(){return runtimeWorker;}
export function installNativePaperObservationWorker(db:Database.Database,provider:NativePaperQuoteProvider,allowed:()=>boolean){
 if(runtimeWorker)return runtimeWorker;
 runtimeWorker=new NativePaperObservationWorker(db,provider,allowed);
 runtimeWorker.start();
 process.once('SIGTERM',()=>runtimeWorker?.stop());
 process.once('SIGINT',()=>runtimeWorker?.stop());
 return runtimeWorker;
}
