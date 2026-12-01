import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activeProvider} from '../engine/providers/index.js';
import {liveExecutionService} from '../engine/ema15m/liveExecutionService.js';
import {ContractResolver} from '../engine/ema15m/contractResolver.js';
import {dbEngine} from '../db.js';
import {killSwitchEngine} from '../../quant/risk/killSwitch.js';
test('native account rotation during contract read blocks reversal and entry; disconnected identity blocks before read',async()=>{
 const p=activeProvider as any,db=dbEngine as any,cr=ContractResolver as any,ks=killSwitchEngine as any;
 const fields=['getLiveConnectionStatus','getBrokerAuthEpoch','placeOrder'];
 const old=Object.fromEntries(fields.map(k=>[k,p[k]]));
 const settings=db.getEmaNotificationSettings,verify=cr.verifyLiveContract,halt=ks.isHalted,read=db.getEmaLiveOrderAttempts;
 let epoch=2,connected=true,reads=0,orders=0,attempts=0;
 const signal={id:'native-entry-fixture',instrument:'NIFTY',signalType:'BULLISH'} as any,contract={lotSize:65} as any;
 try{
  db.getEmaNotificationSettings=()=>({upstoxProductType:'MIS',liveBrokerExecutionEnabled:true});
  ks.isHalted=()=>false;
  p.getLiveConnectionStatus=()=>({isConnected:connected,userId:'account-fixture'});
  p.getBrokerAuthEpoch=()=>epoch;
  p.placeOrder=async()=>{orders++;throw Error('transport should never be called');};
  cr.verifyLiveContract=async()=>{reads++;epoch++;return contract;};
  db.getEmaLiveOrderAttempts=()=>{attempts++;return [];};
  const result=await liveExecutionService.attemptLiveSignal(signal,contract,100,'GLOBAL');
  assert.equal(result.status,'PRE_TRADE_REJECTED');assert.match(result.message,/account or session changed/i);
  assert.equal(reads,1);assert.equal(attempts,0);assert.equal(orders,0);
  connected=false;
  const second=await liveExecutionService.attemptLiveSignal(signal,contract,100,'GLOBAL');
  assert.equal(second.status,'PRE_TRADE_REJECTED');assert.equal(reads,1);assert.equal(orders,0);
 }finally{
  for(const k of fields){if(old[k]===undefined)delete p[k];else p[k]=old[k];}
  db.getEmaNotificationSettings=settings;cr.verifyLiveContract=verify;ks.isHalted=halt;db.getEmaLiveOrderAttempts=read;
 }
});
