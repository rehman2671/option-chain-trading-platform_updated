import type {describeWalkForwardCell} from './phase79WalkForwardCalibration.js';

/** Descriptive inner-fold robustness only. Never promotes or chooses a live policy. */
export type CrossFoldPolicy={minimumValidatedFolds:number;minimumPositiveFoldPercent:number;minimumSelectionConsistencyPercent:number;maximumNegativeFolds:number};
export function validCrossFoldPolicy(p:CrossFoldPolicy,foldCount:number):boolean{
 return !!p&&Object.keys(p).length===4&&Number.isInteger(p.minimumValidatedFolds)&&p.minimumValidatedFolds>=2&&p.minimumValidatedFolds<=foldCount&&
 Number.isFinite(p.minimumPositiveFoldPercent)&&p.minimumPositiveFoldPercent>=1&&p.minimumPositiveFoldPercent<=100&&
 Number.isFinite(p.minimumSelectionConsistencyPercent)&&p.minimumSelectionConsistencyPercent>=1&&p.minimumSelectionConsistencyPercent<=100&&
 Number.isInteger(p.maximumNegativeFolds)&&p.maximumNegativeFolds>=0&&p.maximumNegativeFolds<=foldCount;
}
type FoldRow=ReturnType<typeof describeWalkForwardCell>;
export function describeCrossFoldRobustness(folds:readonly {foldId:string;row:FoldRow}[],policy:CrossFoldPolicy){
 const counts=new Map<string,number>();let selected=0,validated=0,positive=0,negative=0,zero=0,switches=0;
 let previous:string|null=null,worstMean:number|null=null;
 const rows=folds.map(({foldId,row})=>{
  const id=row.selection.candidateId;
  if(id!==null){selected++;counts.set(id,(counts.get(id)??0)+1);if(previous!==null&&previous!==id)switches++;}
  previous=id;
  const test=row.test.selectedCandidate;
  const net=test?.netPaise??null,mean=test?.meanNetINR??null;
  const eligible=id!==null&&row.test.status==='DESCRIPTIVE_TEST_MINIMA_MET'&&test?.candidateId===id&&net!==null&&mean!==null&&Number.isFinite(mean);
  if(eligible){
   validated++;const n=BigInt(net!);if(n>0n)positive++;else if(n<0n)negative++;else zero++;
   worstMean=worstMean===null?mean:Math.min(worstMean,mean!);
  }
  return {foldId,selectionStatus:row.selection.status,candidateId:id,testStatus:row.test.status,validationEligible:eligible,
   commonPairs:row.test.commonPairs,originalPairs:row.test.originalPairs,netModeledPaise:net,meanModeledNetINR:mean};
 });
 const n=folds.length,dominant=Math.max(0,...counts.values());
 const pct=(x:number)=>n?Number((100*x/n).toFixed(4)):null;
 const reasons:string[]=[];
 if(validated<policy.minimumValidatedFolds)reasons.push('INSUFFICIENT_VALIDATED_FOLDS');
 if(!n||100*positive<policy.minimumPositiveFoldPercent*n)reasons.push('POSITIVE_FOLD_COVERAGE_BELOW_MINIMUM');
 if(!n||100*dominant<policy.minimumSelectionConsistencyPercent*n)reasons.push('SELECTION_CONSISTENCY_BELOW_MINIMUM');
 if(negative>policy.maximumNegativeFolds)reasons.push('NEGATIVE_FOLD_LIMIT_EXCEEDED');
 return {configuredFolds:n,selectedFolds:selected,abstainedFolds:n-selected,validatedFolds:validated,unvalidatedFolds:n-validated,
  positiveValidatedFolds:positive,negativeValidatedFolds:negative,zeroValidatedFolds:zero,distinctSelectedCandidates:counts.size,
  adjacentSelectionChanges:switches,selectionCounts:[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([candidateId,foldCount])=>({candidateId,foldCount})),
  positiveFoldPercentOfAll:pct(positive),maximumSelectionSharePercentOfAll:pct(dominant),worstValidatedFoldMeanNetINR:worstMean,
  status:validated<policy.minimumValidatedFolds?'INSUFFICIENT_FOLD_EVIDENCE' as const:reasons.length?'ROBUSTNESS_MINIMA_NOT_MET' as const:'DESCRIPTIVE_ROBUSTNESS_MINIMA_MET' as const,
  reasons,rows,foldSamplesAreNotIndependentPortfolioReturns:true as const,outerTestUsed:false as const,
  winner:null,actualProfitabilityProven:false as const,executionAuthorized:false as const};
}
