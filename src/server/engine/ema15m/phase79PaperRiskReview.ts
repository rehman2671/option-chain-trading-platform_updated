import {hashPhase79Object} from './adaptivePhase79OriginalPremiumPathCoverage.js';
import {evaluatePhase79PaperEvidenceReview} from './phase79PaperEvidenceReview.js';
import {reviewPaperRiskBudget,type PaperRiskBudgetInput} from '../../../lib/paperRiskBudgetReview.js';

export type PaperRiskReviewRequest={horizon:'1W'|'2W'|'4W'|'8W';side:'CE'|'PE';candidateId:string;budget:PaperRiskBudgetInput};
/** Bound one scenario to the same recomputed evidence; never a trading permission. */
export function evaluatePhase79PaperRiskReview(request:PaperRiskReviewRequest,expectedRequestSha256:string,...inputs:Parameters<typeof evaluatePhase79PaperEvidenceReview>){
 const flags={paperEligible:false as const,paperOrderAuthorized:false as const,paperStrategyActivationAuthorized:false as const,liveExecutionAuthorized:false as const,executionAuthorized:false as const};
 const fail=(status:string)=>({status,report:null,...flags});
 try{
  if(!request||!['1W','2W','4W','8W'].includes(request.horizon)||!['CE','PE'].includes(request.side)||typeof request.candidateId!=='string'||!/^\w{1,40}$/.test(request.candidateId)||
   !/^[0-9a-f]{64}$/.test(expectedRequestSha256)||hashPhase79Object(request)!==expectedRequestSha256)return fail('RISK_REQUEST_PIN_INVALID');
  const e=evaluatePhase79PaperEvidenceReview(...inputs);
  if(!e.report)return fail('LINKED_EVIDENCE_REVIEW_UNAVAILABLE');
  const row=e.report.rows.find(r=>r.horizon===request.horizon&&r.side===request.side);
  if(!row||row.candidateId!==request.candidateId)return fail('FROZEN_CANDIDATE_MISMATCH');
  const risk=reviewPaperRiskBudget(request.budget);
  const both=row.status==='EXTERNAL_REVIEW_REQUIRED'&&risk.status==='DESCRIPTIVE_RISK_BUDGET_WITHIN_LIMITS';
  return {status:both?'DESCRIPTIVE_RISK_AND_EVIDENCE_MINIMA_MET_EXTERNAL_REVIEW_REQUIRED':'EVIDENCE_OR_RISK_MINIMA_NOT_MET',
   report:{requestSha256:expectedRequestSha256,calibrationEnvelopeSha256:e.report.calibrationEnvelopeSha256,holdoutEnvelopeSha256:e.report.holdoutEnvelopeSha256,reviewPolicySha256:e.report.policySha256,
    evidence:row,risk,externalEvidenceAndOperatorReviewRequired:true as const,...flags},...flags};
 }catch{return fail('RISK_REVIEW_INPUT_INVALID');}
}
