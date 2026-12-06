import type Database from 'better-sqlite3';
import {inspectDailyScheduledResearch} from './durableScheduledResearch.js';
import {inspectHourlyCalibration} from './durableHourlyCalibration.js';
import {inspectSharedScheduledDecisions} from './sharedScheduledDecisions.js';
/** One read snapshot, no identifiers, tokens, account information or reset authority. */
export function inspectSchedulerOperationalState(db:Database.Database,now:number){
 const authority={orderAuthorized:false as const,automaticTakeoverAuthorized:false as const,recoveryAuthorized:false as const};
 const unknown=()=>({...authority,status:'UNKNOWN' as const,daily:{status:'UNKNOWN' as const,claimedAt:null,completedAt:null},hourly:{status:'UNKNOWN' as const,recordedAt:null},decisions:{status:'UNKNOWN' as const,startedAt:null}});
 try{
  if(!Number.isSafeInteger(now)||now<=0||now>=8640000000000000-19800000)return unknown();
  return db.transaction(()=>{
   const daily=inspectDailyScheduledResearch(db,now),hourly=inspectHourlyCalibration(db,now),d=inspectSharedScheduledDecisions(db,now);
   const decisions={status:d.status,startedAt:d.startedAt};
   const status=daily.status==='UNKNOWN'||hourly.status==='UNKNOWN'||decisions.status==='UNKNOWN'?'UNKNOWN' as const:
    daily.status==='ACTIVE_REVIEW_REQUIRED'||decisions.status==='ACTIVE_REVIEW_REQUIRED'||decisions.status==='FAILED'?'REVIEW_REQUIRED' as const:'LOCAL_STATUS_AVAILABLE' as const;
   return {...authority,status,daily,hourly,decisions};
  })();
 }catch{return unknown();}
}
