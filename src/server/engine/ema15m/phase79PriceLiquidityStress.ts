import {replayConfirmedAlert,type FixedAlertCandidate,type FixedAlertQuote,type ConfirmedAlertTiming,type ConfirmedAlertResult} from './phase79FixedAlertReplay.js';
import {emptyQuoteCost,recordQuoteCost,summarizeQuoteCost,type QuoteCostScenario} from './phase79QuoteCostSensitivity.js';
import {describeHorizonSelection,type CommonCohort,type HorizonSelectionPolicy} from './phase79HorizonTrainingSelection.js';

/** Deterministic hypothetical bid/depth shocks, never synthetic execution. */
export type PathStressScenario={id:string;bidHaircutBps:number;depthHaircutBps:number};
export type PathStressPolicy={scenarios:PathStressScenario[];minimumResponseCoveragePercent:number};
export function validPathStressPolicy(p:PathStressPolicy):boolean{
 if(!p||Object.keys(p).length!==2||!Array.isArray(p.scenarios)||p.scenarios.length<1||p.scenarios.length>4||
 !Number.isFinite(p.minimumResponseCoveragePercent)||p.minimumResponseCoveragePercent<1||p.minimumResponseCoveragePercent>100)return false;
 const ids=new Set<string>(),values=new Set<string>();
 for(const s of p.scenarios){
  if(!s||Object.keys(s).length!==3||typeof s.id!=='string'||!/^\w{1,40}$/.test(s.id)||ids.has(s.id)||
   !Number.isInteger(s.bidHaircutBps)||s.bidHaircutBps<0||s.bidHaircutBps>10000||
   !Number.isInteger(s.depthHaircutBps)||s.depthHaircutBps<0||s.depthHaircutBps>10000||!(s.bidHaircutBps||s.depthHaircutBps))return false;
  const k=s.bidHaircutBps+':'+s.depthHaircutBps;if(values.has(k))return false;ids.add(s.id);values.add(k);
 }return true;
}
export function perturbPath(quotes:readonly FixedAlertQuote[],s:PathStressScenario):FixedAlertQuote[]{
 return quotes.map(q=>({...q,bid:Math.floor(q.bid*100*(10000-s.bidHaircutBps)/10000)/100,bidQty:Math.floor(q.bidQty*(10000-s.depthHaircutBps)/10000)}));
}
export function replayPathStress(s:PathStressScenario,candidates:readonly FixedAlertCandidate[],ask:number,quotes:readonly FixedAlertQuote[],depth:number,timing:ConfirmedAlertTiming){
 const book=perturbPath(quotes,s);return candidates.map(c=>replayConfirmedAlert(c,ask,book,depth,timing));
}
const emptyRow=(id:string)=>({id,noEligibleBid:0,noAlert:0,noBoundedBook:0,illiquidResponse:0,matched:0,pairedBaseline:emptyQuoteCost(),pairedStress:emptyQuoteCost()});
export function emptyPathStress(p:PathStressPolicy|undefined,ids:readonly string[]){
 return (p?.scenarios??[]).map(scenario=>({scenario,originalPairs:0,missingAsk:0,baselineMissingCommon:0,baselineCommon:0,rows:ids.map(emptyRow)}));
}
export type PathCases=ReturnType<typeof emptyPathStress>;
/** Baseline intersection is frozen before applying shocks; losses of evidence remain counted. */
export function recordPathStress(cases:PathCases,cost:QuoteCostScenario,ask:number|null,baseline:readonly (number|null)[],stressed:readonly ConfirmedAlertResult[][],lot:number){
 for(const [i,c] of cases.entries()){
  c.originalPairs++;
  if(ask===null){c.missingAsk++;continue;}
  if(baseline.length!==c.rows.length||baseline.some(b=>b===null)){c.baselineMissingCommon++;continue;}
  c.baselineCommon++;
  for(const [j,row] of c.rows.entries()){
   const r=stressed[i][j];
   if(r.outcome==='NO_ELIGIBLE_BID')row.noEligibleBid++;
   else if(r.outcome==='NO_ALERT_OBSERVED')row.noAlert++;
   else if(r.responseStatus==='NO_BOUNDED_BOOK')row.noBoundedBook++;
   else if(r.responseStatus==='FIRST_BOOK_ILLIQUID')row.illiquidResponse++;
   else if(r.responseStatus==='FIRST_BOOK_ELIGIBLE'&&r.responseBidPoints!==null){
    row.matched++;recordQuoteCost(row.pairedBaseline,cost,ask,baseline[j],lot);recordQuoteCost(row.pairedStress,cost,ask,r.responseBidPoints,lot);
   }
  }
 }
}
export function describePathStress(train:CommonCohort,test:CommonCohort,cases:PathCases,selection:HorizonSelectionPolicy,policy:PathStressPolicy){
 const base=describeHorizonSelection(train,test,selection),id=base.selection.candidateId;
 const rows=cases.map(c=>{
  const r=c.rows.find(x=>x.id===id),coverage=c.baselineCommon&&r?100*r.matched/c.baselineCommon:null;
  const same=c.originalPairs===test.originalPairs&&c.baselineCommon===test.commonPairs&&c.missingAsk===test.missingAsk&&c.baselineMissingCommon===test.missingCommonResponse;
  const eligible=base.test.status==='DESCRIPTIVE_TEST_MINIMA_MET'&&same&&!!r&&coverage!==null&&coverage>=policy.minimumResponseCoveragePercent&&r.matched===r.pairedBaseline.matchedPairs&&r.matched===r.pairedStress.matchedPairs;
  return {scenario:{...c.scenario},originalPairs:c.originalPairs,baselineCommonPairs:c.baselineCommon,missingAsk:c.missingAsk,baselineMissingCommon:c.baselineMissingCommon,
   denominatorConsistent:same,validationEligible:eligible,responseCoveragePercent:coverage===null?null:Number(coverage.toFixed(4)),selectedCandidate:r?{candidateId:r.id,noEligibleBid:r.noEligibleBid,noAlert:r.noAlert,noBoundedBook:r.noBoundedBook,illiquidResponse:r.illiquidResponse,matched:r.matched,lostResponses:c.baselineCommon-r.matched,
    pairedBaseline:summarizeQuoteCost(r.pairedBaseline),pairedStress:summarizeQuoteCost(r.pairedStress),pairedNetChangePaise:r.matched?String(r.pairedStress.netPaise-r.pairedBaseline.netPaise):null}:null};
 });
 return {trainingSelection:base.selection,baseTest:base.test,rows,configuredScenarios:policy.scenarios.length,validatedScenarios:rows.filter(r=>r.validationEligible).length,
  status:!id?'NO_TRAIN_SHORTLIST' as const:rows.length!==policy.scenarios.length||rows.some(r=>!r.validationEligible)?'INSUFFICIENT_STRESS_EVIDENCE' as const:'DESCRIPTIVE_RESPONSE_COVERAGE_MET' as const,
  shocksCanChangeAlertTiming:true as const,pairedOutcomesAreNotPortfolioReturns:true as const,actualProfitabilityProven:false as const,executionAuthorized:false as const};
}
