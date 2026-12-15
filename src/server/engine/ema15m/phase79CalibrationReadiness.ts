import type {Phase79FixedAlertReport,Phase79Horizon,Phase79Side} from './adaptivePhase79OriginalPremiumPathCoverage.js';
/** Descriptive readiness for further independent research only; never promotion. */
export type CalibrationReadinessPolicy={minimumJointInnerFolds:number};
export function validCalibrationReadinessPolicy(p:CalibrationReadinessPolicy,foldCount:number):boolean{
 return !!p&&Object.keys(p).length===1&&Number.isInteger(p.minimumJointInnerFolds)&&p.minimumJointInnerFolds>=2&&p.minimumJointInnerFolds<=foldCount;
}
type Inputs=Pick<Phase79FixedAlertReport,'horizonTrainingSelection'|'walkForwardCalibration'|'crossFoldRobustness'|'costStressValidation'|'pathStressValidation'>;
type Cell={horizon:Phase79Horizon;side:Phase79Side};
const positive=(s:string|null|undefined)=>typeof s==='string'&&/^-?\d+$/.test(s)&&BigInt(s)>0n;
const pathPositive=(p:NonNullable<Inputs['pathStressValidation']>['outerTest'][number]|undefined,id:string|null)=>{
 return !!id&&!!p&&p.trainingSelection.candidateId===id&&p.status==='DESCRIPTIVE_RESPONSE_COVERAGE_MET'&&p.configuredScenarios>0&&p.rows.length===p.configuredScenarios&&
 p.rows.every(r=>r.validationEligible&&r.selectedCandidate?.candidateId===id&&positive(r.selectedCandidate.pairedStress.netPaise));
};
const costPass=(c:NonNullable<Inputs['costStressValidation']>['outerTest'][number]|undefined,id:string|null)=>
 !!id&&!!c&&c.trainingSelection.candidateId===id&&c.status==='DESCRIPTIVE_STRESS_MINIMA_MET';
export function describeCalibrationReadiness(inputs:Inputs,policy:CalibrationReadinessPolicy){
 const rows=(['1W','2W','4W','8W'] as const).flatMap(horizon=>(['CE','PE'] as const).map(side=>{
  const same=(r:Cell)=>r.horizon===horizon&&r.side===side;
  const h=inputs.horizonTrainingSelection?.rows.find(same),id=h?.selection.candidateId??null;
  const robustness=inputs.crossFoldRobustness?.rows.find(same);
  const cost=inputs.costStressValidation?.outerTest.find(same),path=inputs.pathStressValidation?.outerTest.find(same);
  const folds=inputs.walkForwardCalibration?.folds??[];
  const inner=folds.map(f=>{
   const r=f.rows.find(same),candidateId=r?.selection.candidateId??null;
   const c=inputs.costStressValidation?.innerFolds.find(x=>x.foldId===f.fold.id)?.rows.find(same);
   const p=inputs.pathStressValidation?.innerFolds.find(x=>x.foldId===f.fold.id)?.rows.find(same);
   const baselinePositive=!!candidateId&&r?.test.status==='DESCRIPTIVE_TEST_MINIMA_MET'&&positive(r.test.selectedCandidate?.netPaise);
   const sameAsOuterTraining=!!id&&candidateId===id;
   const costMet=costPass(c,candidateId),pathMet=pathPositive(p,candidateId);
   return {foldId:f.fold.id,candidateId,baselinePositive,sameAsOuterTraining,costMet,pathMet,jointMet:baselinePositive&&sameAsOuterTraining&&costMet&&pathMet};
  });
  const joint=inner.filter(f=>f.jointMet).length;
  const innerReasons:string[]=[],outerReasons:string[]=[];
  if(!id||h?.selection.status!=='TRAIN_RESEARCH_SHORTLIST')innerReasons.push('NO_OUTER_TRAIN_SHORTLIST');
  if(robustness?.status!=='DESCRIPTIVE_ROBUSTNESS_MINIMA_MET')innerReasons.push('CROSS_FOLD_MINIMA_NOT_MET');
  if(joint<policy.minimumJointInnerFolds)innerReasons.push('JOINT_INNER_FOLD_MINIMA_NOT_MET');
  if(h?.test.status!=='DESCRIPTIVE_TEST_MINIMA_MET'||!positive(h?.test.selectedCandidate?.netPaise))outerReasons.push('OUTER_BASELINE_NOT_POSITIVE_OR_INCOMPLETE');
  if(!costPass(cost,id))outerReasons.push('OUTER_COST_STRESS_MINIMA_NOT_MET');
  if(!pathPositive(path,id))outerReasons.push('OUTER_PATH_STRESS_NOT_POSITIVE_OR_INCOMPLETE');
  return {horizon,side,trainingCandidateId:id,configuredFolds:folds.length,jointInnerFolds:joint,inner,innerReasons,outerReasons,
   innerStatus:innerReasons.length?'INNER_MINIMA_NOT_MET' as const:'DESCRIPTIVE_INNER_MINIMA_MET' as const,
   outerStatus:outerReasons.length?'OUTER_MINIMA_NOT_MET' as const:'DESCRIPTIVE_OUTER_MINIMA_MET' as const,
   status:innerReasons.length||outerReasons.length?'RESEARCH_MINIMA_NOT_MET' as const:'DESCRIPTIVE_RESEARCH_MINIMA_MET' as const};
 }));
 return {rows,cohortsMeetingDescriptiveMinima:rows.filter(r=>r.status==='DESCRIPTIVE_RESEARCH_MINIMA_MET').length,
  independentEvidenceStillRequired:true as const,outerTestUsedForSelection:false as const,actualUntouchedOosVerified:false as const,
  policyPromotionAuthorized:false as const,actualProfitabilityProven:false as const,executionAuthorized:false as const,winner:null};
}
