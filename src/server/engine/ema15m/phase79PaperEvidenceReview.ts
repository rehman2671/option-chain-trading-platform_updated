import {executePhase79DatasetWorkflow} from './phase79DatasetWorkflow.js';
import {exportPhase79HoldoutEvidence,type HoldoutEvidenceReport,PHASE79_HOLDOUT_PLAN_MAX_BYTES} from './phase79HoldoutEvidenceExport.js';
import type {SeparateHoldoutPlan} from './phase79SeparateHoldout.js';
import {hashPhase79Object,type Phase79FixedAlertReport} from './adaptivePhase79OriginalPremiumPathCoverage.js';

const SHA=/^[0-9a-f]{64}$/;
type Calibration=NonNullable<Phase79FixedAlertReport['calibrationReadiness']>;
type CalibrationRow=Pick<Calibration['rows'][number],'horizon'|'side'|'trainingCandidateId'|'status'>;
type HoldoutRow=Pick<HoldoutEvidenceReport['rows'][number],'horizon'|'side'|'frozenCandidateId'|'status'|'originalPairs'|'observedDecisionDates'|'modeledQuoteOutcome'>;
export type PaperEvidenceReviewPolicy={minimumHoldoutPairs:number;minimumHoldoutDecisionDates:number};
export function validPaperEvidenceReviewPolicy(p:PaperEvidenceReviewPolicy){
 return !!p&&Object.keys(p).length===2&&Number.isSafeInteger(p.minimumHoldoutPairs)&&p.minimumHoldoutPairs>=1&&p.minimumHoldoutPairs<=1000000&&
 Number.isSafeInteger(p.minimumHoldoutDecisionDates)&&p.minimumHoldoutDecisionDates>=1&&p.minimumHoldoutDecisionDates<=1000;
}
const flags={paperOrderAuthorized:false as const,paperStrategyActivationAuthorized:false as const,liveExecutionAuthorized:false as const,
 executionAuthorized:false as const,independentSourceVerified:false as const,actualUntouchedOosVerified:false as const,actualProfitabilityProven:false as const};
/** Research review only. Even a passing descriptive cohort cannot activate paper trading. */
export function describePaperEvidenceReview(calibration:readonly CalibrationRow[],holdout:readonly HoldoutRow[],datasetKind:string,policy:PaperEvidenceReviewPolicy){
 const rows=(['1W','2W','4W','8W'] as const).flatMap(horizon=>(['CE','PE'] as const).map(side=>{
  const same=(r:{horizon:string;side:string})=>r.horizon===horizon&&r.side===side;
  const ca=calibration.filter(same),ho=holdout.filter(same),c=ca.length===1?ca[0]:undefined,h=ho.length===1?ho[0]:undefined;
  const id=c?.trainingCandidateId??null,reasons:string[]=[];
  if(ca.length!==1||ho.length!==1)reasons.push('MISSING_OR_DUPLICATE_COHORT');
  if(!id||!h||h.frozenCandidateId!==id)reasons.push('FROZEN_CANDIDATE_NOT_MATCHED');
  if(c?.status!=='DESCRIPTIVE_RESEARCH_MINIMA_MET')reasons.push('CALIBRATION_MINIMA_NOT_MET');
  if(h?.status!=='DESCRIPTIVE_POSITIVE_HOLDOUT')reasons.push('HOLDOUT_NOT_POSITIVE_OR_INCOMPLETE');
  const cost=h?.modeledQuoteOutcome;
  if(!h||!cost||h.originalPairs<policy.minimumHoldoutPairs||h.observedDecisionDates<policy.minimumHoldoutDecisionDates||
   cost.originalPairs!==h.originalPairs||cost.matchedPairs!==h.originalPairs||cost.missingAsk!==0||cost.noMatchedResponse!==0||
   typeof cost.netPaise!=='string'||!/^\d+$/.test(cost.netPaise)||BigInt(cost.netPaise)<=0n)reasons.push('HOLDOUT_SAMPLE_OR_OUTCOME_MINIMA_NOT_MET');
  const descriptiveMinimaMet=reasons.length===0;
  if(datasetKind!=='UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE')reasons.push('SYNTHETIC_OR_UNKNOWN_DATASET');
  reasons.push('INDEPENDENT_MARKET_SOURCE_AND_UNTOUCHED_OOS_EVIDENCE_REQUIRED','SEPARATE_PAPER_RISK_AND_OPERATOR_REVIEW_REQUIRED');
  return {horizon,side,candidateId:id,calibrationStatus:c?.status??null,holdoutStatus:h?.status??null,
   holdoutOriginalPairs:h?.originalPairs??null,holdoutMatchedPairs:cost?.matchedPairs??null,holdoutObservedDates:h?.observedDecisionDates??null,
   holdoutModeledNetPaise:cost?.netPaise??null,descriptiveMinimaMet,
   status:!descriptiveMinimaMet?'DESCRIPTIVE_MINIMA_NOT_MET' as const:datasetKind==='UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE'?'EXTERNAL_REVIEW_REQUIRED' as const:'SYNTHETIC_OR_UNKNOWN_NOT_ELIGIBLE' as const,
   paperEligible:false as const,reasons};
 }));
 return {rows,descriptiveMinimaMetCohorts:rows.filter(r=>r.descriptiveMinimaMet).length,paperEligibleCohorts:0,...flags};
}
/** Recompute both pinned exports, never trust imported readiness flags alone. */
export function evaluatePhase79PaperEvidenceReview(planBytes:Uint8Array,expectedPlanSha256:string,expectedHoldoutEnvelopeSha256:string,
 calibrationConfig:Uint8Array,calibrationCsv:Uint8Array,holdoutConfig:Uint8Array,holdoutCsv:Uint8Array,
 policy:PaperEvidenceReviewPolicy,expectedReviewPolicySha256:string){
 const fail=(status:string)=>({status,report:null,...flags});
 try{
  if(!validPaperEvidenceReviewPolicy(policy)||!SHA.test(expectedReviewPolicySha256)||hashPhase79Object(policy)!==expectedReviewPolicySha256||
   !SHA.test(expectedHoldoutEnvelopeSha256))return fail('REVIEW_PIN_INVALID');
  if(!(planBytes instanceof Uint8Array)||!planBytes.length||planBytes.length>PHASE79_HOLDOUT_PLAN_MAX_BYTES)return fail('REVIEW_PLAN_INVALID');
  const holdout=exportPhase79HoldoutEvidence(planBytes,expectedPlanSha256,calibrationConfig,calibrationCsv,holdoutConfig,holdoutCsv);
  if(!holdout.evidence||holdout.evidence.envelopeSha256!==expectedHoldoutEnvelopeSha256)return fail('HOLDOUT_REPLAY_OR_PIN_MISMATCH');
  const plan=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(planBytes)) as SeparateHoldoutPlan;
  const cal=executePhase79DatasetWorkflow(calibrationConfig,calibrationCsv,plan.calibrationConfigSha256,plan.declaredEngineRevision);
  if(!cal.evidence||cal.evidence.envelopeSha256!==plan.calibrationEnvelopeSha256||
   holdout.evidence.report.calibrationEnvelopeSha256!==cal.evidence.envelopeSha256||
   holdout.evidence.report.datasetKind!==cal.evidence.manifest.datasetKind)return fail('CALIBRATION_LINK_MISMATCH');
  const readiness=cal.evidence.report.fixedAlertComparison?.calibrationReadiness;
  const report=describePaperEvidenceReview(readiness?.rows??[],holdout.evidence.report.rows,cal.evidence.manifest.datasetKind,policy);
  return {status:'DESCRIPTIVE_PAPER_EVIDENCE_REVIEW_REPORTED',report:{policy:{...policy},policySha256:expectedReviewPolicySha256,planSha256:expectedPlanSha256,
   calibrationEnvelopeSha256:cal.evidence.envelopeSha256,holdoutEnvelopeSha256:holdout.evidence.envelopeSha256,datasetKind:cal.evidence.manifest.datasetKind,...report},...flags};
 }catch{return fail('REVIEW_INPUT_INVALID');}
}
