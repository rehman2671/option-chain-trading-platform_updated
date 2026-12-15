import {emptyCommonCohort,recordCommonPair,describeHorizonSelection,type HorizonSelectionPolicy} from './phase79HorizonTrainingSelection.js';
import type {QuoteCostScenario} from './phase79QuoteCostSensitivity.js';

/** Inner research folds confined to the outer training period. No final holdout access. */
export type WalkForwardFold={id:string;trainStartDate:string;testStartDate:string;testEndDate:string;outcomeThroughDate:string};
export type WalkForwardPolicy={embargoCalendarDays:number;folds:WalkForwardFold[]};
const dateMs=(d:string)=>Date.parse(d+'T00:00:00Z');
const day=(d:unknown):d is string=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(dateMs(d))&&new Date(dateMs(d)).toISOString().slice(0,10)===d;
export function validWalkForwardPolicy(p:WalkForwardPolicy,outer:{testStartDate:string;embargoCalendarDays:number}):boolean{
 if(!p||Object.keys(p).length!==2||!Number.isInteger(p.embargoCalendarDays)||p.embargoCalendarDays<0||p.embargoCalendarDays>90||!Array.isArray(p.folds)||p.folds.length<2||p.folds.length>8)return false;
 const outerCutoff=dateMs(outer.testStartDate)-outer.embargoCalendarDays*86400000,ids=new Set<string>();
 let previous:WalkForwardFold|undefined;
 for(const f of p.folds){
  if(!f||Object.keys(f).length!==5||typeof f.id!=='string'||!/^\w{1,40}$/.test(f.id)||ids.has(f.id)||!day(f.trainStartDate)||!day(f.testStartDate)||!day(f.testEndDate)||!day(f.outcomeThroughDate)||
   dateMs(f.trainStartDate)>=dateMs(f.testStartDate)-p.embargoCalendarDays*86400000||f.testStartDate>f.testEndDate||f.testEndDate>f.outcomeThroughDate||dateMs(f.outcomeThroughDate)>=outerCutoff||
   (previous&&(f.trainStartDate<previous.trainStartDate||f.testStartDate<=previous.outcomeThroughDate)))return false;
  ids.add(f.id);previous=f;
 }
 return true;
}
export function classifyWalkForwardPair(f:WalkForwardFold,embargo:number,date:string,expiry:string){
 if(date<f.trainStartDate||date>f.testEndDate)return 'OUTSIDE_WINDOW' as const;
 if(date<f.testStartDate)return dateMs(expiry)<dateMs(f.testStartDate)-embargo*86400000?'TRAIN' as const:'PURGED_OVERLAP' as const;
 return expiry<=f.outcomeThroughDate?'TEST' as const:'OUTCOME_AFTER_CUTOFF' as const;
}
export function emptyWalkForwardCell(ids:readonly string[]){
 return {train:emptyCommonCohort(ids),test:emptyCommonCohort(ids),purgedOverlapPairs:0,outcomeAfterCutoffPairs:0,outsideWindowPairs:0};
}
export type WalkForwardCell=ReturnType<typeof emptyWalkForwardCell>;
export function recordWalkForwardPair(a:WalkForwardCell,f:WalkForwardFold,embargo:number,scenario:QuoteCostScenario,ask:number|null,bids:readonly (number|null)[],lotSize:number,date:string,expiry:string){
 const cohort=classifyWalkForwardPair(f,embargo,date,expiry);
 if(cohort==='TRAIN'||cohort==='TEST')recordCommonPair(cohort==='TRAIN'?a.train:a.test,scenario,ask,bids,lotSize,date);
 else if(cohort==='PURGED_OVERLAP')a.purgedOverlapPairs++;
 else if(cohort==='OUTCOME_AFTER_CUTOFF')a.outcomeAfterCutoffPairs++;
 else a.outsideWindowPairs++;
}
export function describeWalkForwardCell(a:WalkForwardCell,p:HorizonSelectionPolicy){
 return {...describeHorizonSelection(a.train,a.test,p),purgedOverlapPairs:a.purgedOverlapPairs,outcomeAfterCutoffPairs:a.outcomeAfterCutoffPairs,outsideWindowPairs:a.outsideWindowPairs};
}
