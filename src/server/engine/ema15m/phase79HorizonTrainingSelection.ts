import {emptyQuoteCost,recordQuoteCost,summarizeQuoteCost,type QuoteCostScenario} from './phase79QuoteCostSensitivity.js';

/** Training-only research shortlist, never a production policy or investment ranking. */
export type HorizonSelectionPolicy={costScenarioId:string;minimumCommonPairs:number;minimumDistinctDates:number;minimumCommonCoveragePercent:number};
export function validHorizonSelectionPolicy(p:HorizonSelectionPolicy,scenarios:readonly QuoteCostScenario[]):boolean{
 return !!p&&Object.keys(p).length===4&&scenarios.some(s=>s.id===p.costScenarioId)&&
 Number.isInteger(p.minimumCommonPairs)&&p.minimumCommonPairs>=1&&p.minimumCommonPairs<=1000000&&
 Number.isInteger(p.minimumDistinctDates)&&p.minimumDistinctDates>=1&&p.minimumDistinctDates<=1000&&
 Number.isFinite(p.minimumCommonCoveragePercent)&&p.minimumCommonCoveragePercent>=1&&p.minimumCommonCoveragePercent<=100;
}
export function emptyCommonCohort(ids:readonly string[]){
 return {originalPairs:0,missingAsk:0,missingCommonResponse:0,commonPairs:0,dates:new Set<string>(),rows:ids.map(id=>({id,cost:emptyQuoteCost()}))};
}
export type CommonCohort=ReturnType<typeof emptyCommonCohort>;
export function recordCommonPair(a:CommonCohort,scenario:QuoteCostScenario,ask:number|null,bids:readonly (number|null)[],lotSize:number,date:string){
 a.originalPairs++;
 if(ask===null){a.missingAsk++;return;}
 if(bids.length!==a.rows.length||bids.some(b=>b===null||!Number.isFinite(b)||b<=0)){a.missingCommonResponse++;return;}
 a.commonPairs++;a.dates.add(date);
 for(const [i,row] of a.rows.entries())recordQuoteCost(row.cost,scenario,ask,bids[i],lotSize);
}
export function commonCoverage(a:CommonCohort){
 return {originalPairs:a.originalPairs,missingAsk:a.missingAsk,missingCommonResponse:a.missingCommonResponse,commonPairs:a.commonPairs,distinctDates:a.dates.size,
  commonCoveragePercent:a.originalPairs?Number((100*a.commonPairs/a.originalPairs).toFixed(4)):null};
}
function sufficient(a:CommonCohort,p:HorizonSelectionPolicy){
 return a.originalPairs>0&&a.commonPairs>=p.minimumCommonPairs&&a.dates.size>=p.minimumDistinctDates&&100*a.commonPairs>=p.minimumCommonCoveragePercent*a.originalPairs;
}
/** Equal denominators permit exact integer comparisons. No test parameter exists here. */
export function selectTrainingCandidate(train:CommonCohort,p:HorizonSelectionPolicy){
 if(!sufficient(train,p)||train.rows.length<2||train.rows.some(r=>r.cost.matchedPairs!==train.commonPairs))return {status:'INSUFFICIENT_TRAIN_EVIDENCE' as const,candidateId:null};
 const best=train.rows.reduce((a,b)=>a.cost.netPaise>=b.cost.netPaise?a:b);
 if(train.rows.filter(r=>r.cost.netPaise===best.cost.netPaise).length!==1)return {status:'TRAIN_TIE' as const,candidateId:null};
 if(best.cost.netPaise<=0n)return {status:'NO_POSITIVE_TRAIN_MODEL' as const,candidateId:null};
 return {status:'TRAIN_RESEARCH_SHORTLIST' as const,candidateId:best.id};
}
export function describeHorizonSelection(train:CommonCohort,test:CommonCohort,p:HorizonSelectionPolicy){
 const selection=selectTrainingCandidate(train,p),testRow=test.rows.find(r=>r.id===selection.candidateId);
 return {selection,train:{...commonCoverage(train),rows:train.rows.map(r=>({candidateId:r.id,...summarizeQuoteCost(r.cost)}))},
  test:{...commonCoverage(test),status:!testRow?'NO_TRAIN_SHORTLIST' as const:!sufficient(test,p)||testRow.cost.matchedPairs!==test.commonPairs?'INSUFFICIENT_TEST_EVIDENCE' as const:'DESCRIPTIVE_TEST_MINIMA_MET' as const,
   selectedCandidate:testRow?{candidateId:testRow.id,...summarizeQuoteCost(testRow.cost)}:null},
  commonMatchedSubsetIsNotPortfolioPerformance:true as const,actualUntouchedOosVerified:false as const,executionAuthorized:false as const};
}
