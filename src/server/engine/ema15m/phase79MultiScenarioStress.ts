import {emptyCommonCohort,recordCommonPair,describeHorizonSelection,type CommonCohort,type HorizonSelectionPolicy} from './phase79HorizonTrainingSelection.js';
import {summarizeQuoteCost,type QuoteCostScenario} from './phase79QuoteCostSensitivity.js';

/** Stress only the candidate selected under the frozen training cost scenario. */
export type CostStressPolicy={scenarioIds:string[];minimumPositiveScenarioPercent:number;maximumNegativeScenarios:number};
export function validCostStressPolicy(p:CostStressPolicy,scenarios:readonly QuoteCostScenario[],selection:HorizonSelectionPolicy):boolean{
 if(!p||Object.keys(p).length!==3||!Array.isArray(p.scenarioIds)||p.scenarioIds.length<1||p.scenarioIds.length>7||new Set(p.scenarioIds).size!==p.scenarioIds.length||
 !Number.isFinite(p.minimumPositiveScenarioPercent)||p.minimumPositiveScenarioPercent<1||p.minimumPositiveScenarioPercent>100||
 !Number.isInteger(p.maximumNegativeScenarios)||p.maximumNegativeScenarios<0||p.maximumNegativeScenarios>p.scenarioIds.length)return false;
 const base=scenarios.find(s=>s.id===selection.costScenarioId);if(!base)return false;
 return p.scenarioIds.every(id=>{
  const s=scenarios.find(x=>x.id===id);
  return !!s&&s.id!==base.id&&s.entrySlippageBps>=base.entrySlippageBps&&s.responseSlippageBps>=base.responseSlippageBps&&s.roundTripFeesPaisePerLot>=base.roundTripFeesPaisePerLot&&
   (s.entrySlippageBps>base.entrySlippageBps||s.responseSlippageBps>base.responseSlippageBps||s.roundTripFeesPaisePerLot>base.roundTripFeesPaisePerLot);
 });
}
export function emptyStressCases(p:CostStressPolicy|undefined,scenarios:readonly QuoteCostScenario[],ids:readonly string[]){
 return (p?.scenarioIds??[]).map(id=>({scenario:scenarios.find(s=>s.id===id)!,test:emptyCommonCohort(ids)}));
}
export type StressCases=ReturnType<typeof emptyStressCases>;
export function recordStressPair(cases:StressCases,ask:number|null,bids:readonly (number|null)[],lotSize:number,date:string){
 for(const c of cases)recordCommonPair(c.test,c.scenario,ask,bids,lotSize,date);
}
export function describeCostStress(train:CommonCohort,test:CommonCohort,cases:StressCases,selection:HorizonSelectionPolicy,policy:CostStressPolicy){
 const base=describeHorizonSelection(train,test,selection),id=base.selection.candidateId,baseNet=base.test.selectedCandidate?.netPaise??null;
 const eligible=base.test.status==='DESCRIPTIVE_TEST_MINIMA_MET'&&baseNet!==null;
 let positive=0,negative=0,zero=0,validated=0;
 let worst:bigint|null=null;
 const rows=cases.map(c=>{
  const row=c.test.rows.find(r=>r.id===id);
  const same=c.test.originalPairs===test.originalPairs&&c.test.commonPairs===test.commonPairs&&c.test.missingAsk===test.missingAsk&&c.test.missingCommonResponse===test.missingCommonResponse&&c.test.dates.size===test.dates.size&&[...test.dates].every(d=>c.test.dates.has(d));
  const verified=eligible&&same&&!!row&&row.cost.matchedPairs===test.commonPairs&&row.cost.netPaise<=BigInt(baseNet!);
  if(verified){const net=row!.cost.netPaise;validated++;if(net>0n)positive++;else if(net<0n)negative++;else zero++;if(worst===null||net<worst)worst=net;}
  return {scenario:{...c.scenario},sameCommonDenominator:same,validationEligible:verified,selectedCandidate:row?{candidateId:row.id,...summarizeQuoteCost(row.cost)}:null,
   deteriorationPaise:verified?(BigInt(baseNet!)-row!.cost.netPaise).toString():null};
 });
 const reasons:string[]=[];
 if(!eligible)reasons.push('BASE_TEST_EVIDENCE_INSUFFICIENT');
 if(validated!==policy.scenarioIds.length||cases.length!==policy.scenarioIds.length)reasons.push('STRESS_EVIDENCE_INCOMPLETE');
 if(100*positive<policy.minimumPositiveScenarioPercent*policy.scenarioIds.length)reasons.push('POSITIVE_SCENARIO_COVERAGE_BELOW_MINIMUM');
 if(negative>policy.maximumNegativeScenarios)reasons.push('NEGATIVE_SCENARIO_LIMIT_EXCEEDED');
 if(eligible&&BigInt(baseNet!)<=0n)reasons.push('BASE_TEST_NONPOSITIVE');
 return {trainingSelection:base.selection,baseTest:base.test,configuredScenarios:policy.scenarioIds.length,validatedScenarios:validated,positiveScenarios:positive,negativeScenarios:negative,zeroScenarios:zero,
  worstValidatedNetPaise:worst===null?null:String(worst),rows,reasons,
  status:!id?'NO_TRAIN_SHORTLIST' as const:!eligible||validated!==policy.scenarioIds.length||cases.length!==policy.scenarioIds.length?'INSUFFICIENT_STRESS_EVIDENCE' as const:reasons.length?'STRESS_MINIMA_NOT_MET' as const:'DESCRIPTIVE_STRESS_MINIMA_MET' as const,
  noTestDrivenReselection:true as const,actualProfitabilityProven:false as const,executionAuthorized:false as const};
}
