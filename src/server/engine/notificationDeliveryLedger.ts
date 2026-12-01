import type Database from 'better-sqlite3';
export type DeliveryChannel='TELEGRAM'|'EMAIL';
export type DeliveryState='CLAIMED_UNKNOWN'|'ACCEPTED'|'UNCONFIRMED';
export type DeliveryKey={scope:string;signalId:string;channel:DeliveryChannel};
const valid=(k:DeliveryKey)=>!!k&&typeof k.scope==='string'&&k.scope.length>0&&k.scope.length<=128&&
 typeof k.signalId==='string'&&k.signalId.length>0&&k.signalId.length<=256&&['TELEGRAM','EMAIL'].includes(k.channel);
export function initNotificationDeliveryLedger(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS notification_delivery_v1(
 scope TEXT NOT NULL,signal_id TEXT NOT NULL,channel TEXT NOT NULL CHECK(channel IN ('TELEGRAM','EMAIL')),
 state TEXT NOT NULL CHECK(state IN ('CLAIMED_UNKNOWN','ACCEPTED','UNCONFIRMED')),
 claimed_at INTEGER NOT NULL,finished_at INTEGER,
 PRIMARY KEY(scope,signal_id,channel))`);
}
export function claimNotificationDelivery(db:Database.Database,k:DeliveryKey,now:number):'CLAIMED'|'ACCEPTED'|'BLOCKED'{
 if(!valid(k)||!Number.isSafeInteger(now)||now<=0)return 'BLOCKED';
 try{return db.transaction(():'CLAIMED'|'ACCEPTED'|'BLOCKED'=>{
  const prior=db.prepare('SELECT state FROM notification_delivery_v1 WHERE scope=? AND signal_id=? AND channel=?').get(k.scope,k.signalId,k.channel) as {state:DeliveryState}|undefined;
  if(prior)return prior.state==='ACCEPTED'?'ACCEPTED':'BLOCKED';
  // Legacy logs have no owner scope; any attempted transport is ambiguous
  // on upgrade. Do not automatically resend even when its outcome was FAILED.
  const old=db.prepare("SELECT 1 FROM ema_notification_logs WHERE signal_id=? AND channel=? AND status<>'SKIPPED' LIMIT 1").get(k.signalId,k.channel);
  if(old)return 'BLOCKED';
  const w=db.prepare("INSERT INTO notification_delivery_v1 VALUES(?,?,?,'CLAIMED_UNKNOWN',?,NULL)").run(k.scope,k.signalId,k.channel,now);
  const saved=db.prepare('SELECT state,claimed_at FROM notification_delivery_v1 WHERE scope=? AND signal_id=? AND channel=?').get(k.scope,k.signalId,k.channel) as any;
  if(w.changes!==1||saved?.state!=='CLAIMED_UNKNOWN'||saved.claimed_at!==now)throw Error('CLAIM_UNCONFIRMED');
  return 'CLAIMED';
 }).immediate();}catch{return 'BLOCKED';}
}
export function finishNotificationDelivery(db:Database.Database,k:DeliveryKey,accepted:boolean,now:number):boolean{
 if(!valid(k)||typeof accepted!=='boolean'||!Number.isSafeInteger(now)||now<=0)return false;
 try{return db.transaction(()=>{
  const state=accepted?'ACCEPTED':'UNCONFIRMED';
  const w=db.prepare("UPDATE notification_delivery_v1 SET state=?,finished_at=? WHERE scope=? AND signal_id=? AND channel=? AND state='CLAIMED_UNKNOWN' AND claimed_at<=?")
   .run(state,now,k.scope,k.signalId,k.channel,now);
  const r=db.prepare('SELECT state,finished_at FROM notification_delivery_v1 WHERE scope=? AND signal_id=? AND channel=?').get(k.scope,k.signalId,k.channel) as any;
  if(w.changes!==1||r?.state!==state||r.finished_at!==now)throw Error('OUTCOME_UNCONFIRMED');
  return true;
 }).immediate();}catch{return false;}
}
/** No retry worker: a crash between claim and acknowledgement remains UNKNOWN.
 * This is at-most-one attempted transport, not exactly-once delivery. */
export async function dispatchClaimedNotification(db:Database.Database,k:DeliveryKey,send:()=>Promise<boolean>,clock:()=>number=Date.now):Promise<'SUCCESS'|'FAILED'>{
 const claim=claimNotificationDelivery(db,k,clock());
 if(claim==='ACCEPTED')return 'SUCCESS';
 if(claim!=='CLAIMED')return 'FAILED';
 let accepted=false;
 try{accepted=(await send())===true;}catch{}
 return finishNotificationDelivery(db,k,accepted,clock())&&accepted?'SUCCESS':'FAILED';
}

/** Read current durable state for the existing summary, not the result of a
 * competing call that merely observed an in-flight claim. */
export function readNotificationDeliveryState(db:Database.Database,k:DeliveryKey):DeliveryState|null{
 if(!valid(k))return null;
 try{
  const r=db.prepare('SELECT state FROM notification_delivery_v1 WHERE scope=? AND signal_id=? AND channel=?').get(k.scope,k.signalId,k.channel) as {state:DeliveryState}|undefined;
  return r&&['CLAIMED_UNKNOWN','ACCEPTED','UNCONFIRMED'].includes(r.state)?r.state:null;
 }catch{return null;}
}
