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

test('runtime dispatch uses durable claim, independent channels and no global fallback for private owner',async()=>{
 const {globalNotificationService}=await import('../engine/notificationService.js');
 const {dbEngine}=await import('../db.js');
 const db=new Database(':memory:');init(db);
 const service=globalNotificationService as any,engine=dbEngine as any;
 const settings={telegramEnabled:true,emailEnabled:true,telegramBotToken:'fixture-token',telegramChatId:'fixture-chat',emailAddress:'fixture@example.invalid'};
 const signal={id:'runtime-fixture',instrument:'NIFTY',timeframe:'15m',signalType:'BULLISH',price:100,ema23:99,ema50:98,emaDifference:1,
  candleTimestamp:new Date(now-900000).toISOString(),signalConfirmedAt:new Date(now).toISOString(),createdAt:new Date(now).toISOString()};
 const keys=['getRawDatabase','getEmaNotificationSettings','getExplicitAlertDestinations','updateEmaSignalNotificationStatus'];
 const old=Object.fromEntries(keys.map(k=>[k,engine[k]]));const tg=service.sendTelegramAlert,em=service.sendEmailAlert;
 let telegram=0,email=0,globalReads=0;const statuses:string[]=[];
 try{
  engine.getRawDatabase=()=>db;
  engine.getEmaNotificationSettings=()=>{globalReads++;return settings;};
  engine.getExplicitAlertDestinations=()=>null;
  engine.updateEmaSignalNotificationStatus=(_id:string,status:string)=>statuses.push(status);
  service.sendTelegramAlert=async()=>{telegram++;throw Error('mock transport failure');};
  service.sendEmailAlert=async()=>{email++;return true;};
  assert.deepEqual(await service.dispatchSignalAlerts({...signal,userId:'owner-a'},'owner-b'),{telegram:'SKIPPED',email:'SKIPPED'});
  assert.deepEqual(await service.dispatchSignalAlerts({...signal,userId:'owner-a'}),{telegram:'SKIPPED',email:'SKIPPED'});
  assert.equal(globalReads,0);assert.equal(telegram,0);assert.equal(email,0);
  const result={telegram:'FAILED',email:'SUCCESS'};
  assert.deepEqual(await service.dispatchSignalAlerts(signal),result);
  assert.deepEqual(await service.dispatchSignalAlerts(signal),result);
  assert.equal(telegram,1);assert.equal(email,1);
  assert.equal(statuses.at(-1),'PARTIAL');
 }finally{for(const k of keys)engine[k]=old[k];service.sendTelegramAlert=tg;service.sendEmailAlert=em;db.close();}
});
