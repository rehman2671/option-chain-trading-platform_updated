import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initNotificationDeliveryLedger,claimNotificationDelivery,finishNotificationDelivery,dispatchClaimedNotification,type DeliveryKey} from '../engine/notificationDeliveryLedger.js';
const now=Date.parse('2026-12-01T04:00:00Z');
const key:DeliveryKey={scope:'GLOBAL',signalId:'fixture',channel:'TELEGRAM'};
function init(db:Database.Database){
 db.exec('CREATE TABLE IF NOT EXISTS ema_notification_logs(signal_id TEXT,channel TEXT,status TEXT)');
 initNotificationDeliveryLedger(db);
}
test('parallel workers cannot duplicate an in-flight transport; accepted acknowledgement replays without send',async()=>{
 const db=new Database(':memory:');init(db);
 try{
  let calls=0,resolve:(v:boolean)=>void=()=>{};
  const first=dispatchClaimedNotification(db,key,()=>{calls++;return new Promise(r=>{resolve=r;});},()=>now);
  assert.equal(await dispatchClaimedNotification(db,key,async()=>{calls++;return true;},()=>now),'FAILED');
  resolve(true);assert.equal(await first,'SUCCESS');
  assert.equal(await dispatchClaimedNotification(db,key,async()=>{calls++;return true;},()=>now+1),'SUCCESS');
  assert.equal(calls,1);
 }finally{db.close();}
});
test('unknown in-flight claim survives restart without automatically sending',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'notif-ledger-'));const path=join(dir,'fixture.sqlite');let db=new Database(path);
 try{
  init(db);assert.equal(claimNotificationDelivery(db,key,now),'CLAIMED');db.close();db=new Database(path);init(db);
  let calls=0;
  assert.equal(await dispatchClaimedNotification(db,key,async()=>{calls++;return true;},()=>now+10000),'FAILED');
  assert.equal(calls,0);
  assert.equal(claimNotificationDelivery(db,{...key,channel:'EMAIL'},now+1),'CLAIMED');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('failed or thrown transport remains unconfirmed; an independent channel may succeed',async()=>{
 const db=new Database(':memory:');init(db);
 try{
  assert.equal(await dispatchClaimedNotification(db,key,async()=>{throw Error('timeout');},()=>now),'FAILED');
  assert.equal(claimNotificationDelivery(db,key,now+1),'BLOCKED');
  assert.equal(finishNotificationDelivery(db,key,true,now+2),false);
  assert.equal(await dispatchClaimedNotification(db,{...key,channel:'EMAIL'},async()=>true,()=>now+1),'SUCCESS');
  assert.equal((db.prepare("SELECT state FROM notification_delivery_v1 WHERE channel='TELEGRAM'").get() as any).state,'UNCONFIRMED');
 }finally{db.close();}
});
test('legacy attempt and invalid clock fail closed, without raw recipient or credential persistence',()=>{
 const db=new Database(':memory:');init(db);
 try{
  db.prepare('INSERT INTO ema_notification_logs VALUES(?,?,?)').run(key.signalId,key.channel,'FAILED');
  assert.equal(claimNotificationDelivery(db,key,now),'BLOCKED');
  assert.equal(claimNotificationDelivery(db,{...key,channel:'EMAIL'},NaN),'BLOCKED');
  assert.equal(claimNotificationDelivery(db,{...key,channel:'EMAIL'},now),'CLAIMED');
  assert.equal(finishNotificationDelivery(db,{...key,channel:'EMAIL'},true,now-1),false);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM notification_delivery_v1').get() as any).n,1);
 }finally{db.close();}
});
