import {hashPhase79Object,type Phase79Input,type Phase79FixedAlertRequest,type Phase79ChronologicalPolicy,type Phase79FixedHorizonReport} from './adaptivePhase79OriginalPremiumPathCoverage.js';
import {loadPhase79PinnedDataset,executePhase79DatasetWorkflow} from './phase79DatasetWorkflow.js';
import {exportPhase79ResearchEvidence} from './phase79ResearchEvidenceExport.js';

const SHA=/^[0-9a-f]{64}$/,REV=/^[0-9a-f]{40}$/;
const day=(s:string)=>Date.parse(s+'T00:00:00Z');
const validDay=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(day(s))&&new Date(day(s)).toISOString().slice(0,10)===s;
export type SeparateHoldoutPlan={schemaVersion:'PHASE79_SEPARATE_HOLDOUT_V1';calibrationConfigSha256:string;calibrationEnvelopeSha256:string;holdoutConfigSha256:string;declaredEngineRevision:string;testStartDate:string;outcomeThroughDate:string;embargoCalendarDays:number};
function validPlan(p:SeparateHoldoutPlan,pin:string){
 return !!p&&Object.keys(p).length===8&&p.schemaVersion==='PHASE79_SEPARATE_HOLDOUT_V1'&&
 [p.calibrationConfigSha256,p.calibrationEnvelopeSha256,p.holdoutConfigSha256,pin].every(x=>typeof x==='string'&&SHA.test(x))&&
 p.calibrationConfigSha256!==p.holdoutConfigSha256&&typeof p.declaredEngineRevision==='string'&&REV.test(p.declaredEngineRevision)&&
 validDay(p.testStartDate)&&validDay(p.outcomeThroughDate)&&p.testStartDate<=p.outcomeThroughDate&&
 Number.isInteger(p.embargoCalendarDays)&&p.embargoCalendarDays>=0&&p.embargoCalendarDays<=90&&hashPhase79Object(p)===pin;
}
function dateBounds(input:Phase79Input){
 let first=Infinity,last=-Infinity;
 const add=(s:string)=>{if(!validDay(s))throw Error('INVALID_DATE');first=Math.min(first,day(s));last=Math.max(last,day(s));};
 for(const s of input.declaredSessions)add(s.sessionDate);
 for(const d of input.originalCatalog.decisions){add(d.sessionDate);for(const c of d.originallyListedContracts)add(c.expiry);}
 return {first,last};
}
export function describeFrozenHoldoutCell(cell:Phase79FixedHorizonReport,candidateId:string|null,scenarioId:string,minimumPairs:number,minimumDates:number){
 const cost=cell.quoteCostComparison?.rows.find(r=>r.candidateId===candidateId&&r.scenario.id===scenarioId)?.test??null;
 const complete=!!candidateId&&!!cost&&cell.trainPairs===0&&cell.purgedOverlapPairs===0&&cell.outcomeAfterCutoffPairs===0&&
  cost.originalPairs===cell.originalEntryPairs&&cost.originalPairs===cell.testPairs&&cost.matchedPairs===cost.originalPairs&&cost.missingAsk===0&&cost.noMatchedResponse===0&&
  cost.matchedPairs>=minimumPairs&&cell.testDistinctObservedDates>=minimumDates;
 return {horizon:cell.horizon,side:cell.side,frozenCandidateId:candidateId,originalPairs:cell.originalEntryPairs,observedDecisionDates:cell.testDistinctObservedDates,
  modeledQuoteOutcome:cost,status:!candidateId?'NO_FROZEN_TRAIN_SHORTLIST' as const:!complete?'INSUFFICIENT_HOLDOUT_EVIDENCE' as const:
  cost!.netPaise!==null&&BigInt(cost!.netPaise)>0n?'DESCRIPTIVE_POSITIVE_HOLDOUT' as const:'DESCRIPTIVE_NONPOSITIVE_HOLDOUT' as const};
}
/** Recompute the pinned prior run; evaluate only its training shortlist on a later dataset.
 * Separation is checked within supplied evidence, not independent proof of prior non-access. */
export function evaluatePhase79SeparateHoldout(plan:SeparateHoldoutPlan,expectedPlanSha256:string,calibrationConfig:Uint8Array,calibrationCsv:Uint8Array,holdoutConfig:Uint8Array,holdoutCsv:Uint8Array){
 const flags={sourceAuthenticated:false as const,licenceIndependentlyVerified:false as const,actualUntouchedOosVerified:false as const,actualProfitabilityProven:false as const,executionAuthorized:false as const,holdoutReselectionAuthorized:false as const};
 const fail=(status:string)=>({status,report:null,...flags});
 try{
  if(!validPlan(plan,expectedPlanSha256))return fail('HOLDOUT_PLAN_PIN_INVALID');
  const prior=loadPhase79PinnedDataset(calibrationConfig,calibrationCsv,plan.calibrationConfigSha256),next=loadPhase79PinnedDataset(holdoutConfig,holdoutCsv,plan.holdoutConfigSha256);
  if(!prior||!next||next.comparison||next.fixedAlerts||prior.pins.expectedNativeCsvSha256===next.pins.expectedNativeCsvSha256||
   prior.pins.expectedOriginalCatalogSha256===next.pins.expectedOriginalCatalogSha256||prior.input.datasetKind!==next.input.datasetKind||
   prior.pins.expectedPolicySha256!==next.pins.expectedPolicySha256)return fail('HOLDOUT_SOURCE_OR_POLICY_MISMATCH');
  const old=executePhase79DatasetWorkflow(calibrationConfig,calibrationCsv,plan.calibrationConfigSha256,plan.declaredEngineRevision);
  if(!old.evidence||old.evidence.envelopeSha256!==plan.calibrationEnvelopeSha256)return fail('CALIBRATION_REPLAY_MISMATCH');
  const training=old.evidence.report.fixedAlertComparison?.horizonTrainingSelection,request=prior.fixedAlerts,selection=request?.horizonSelection;
  if(!training||!selection||!request?.timing||!request.costScenarios||!prior.comparison)return fail('FROZEN_TRAIN_SELECTION_REQUIRED');
  const a=dateBounds(prior.input),b=dateBounds(next.input);
  const boundary=day(plan.testStartDate)-plan.embargoCalendarDays*86400000;
  if(!Number.isFinite(a.last)||!Number.isFinite(b.first)||Math.max(a.last,day(prior.comparison.policy.outcomeThroughDate))>=boundary||
   b.first<day(plan.testStartDate)||b.last>day(plan.outcomeThroughDate))return fail('HOLDOUT_CHRONOLOGY_OR_EXPIRY_OVERLAP');
  const policy:Phase79ChronologicalPolicy={...prior.comparison.policy,testStartDate:plan.testStartDate,outcomeThroughDate:plan.outcomeThroughDate,embargoCalendarDays:plan.embargoCalendarDays};
  const fixed:Phase79FixedAlertRequest={source:request.source,candidates:request.candidates,expectedCandidatesSha256:request.expectedCandidatesSha256,
   timing:request.timing,expectedTimingSha256:request.expectedTimingSha256,costScenarios:request.costScenarios,expectedCostScenariosSha256:request.expectedCostScenariosSha256};
  const replay=exportPhase79ResearchEvidence(next.input,next.pins,plan.declaredEngineRevision,{policy,expectedPolicySha256:hashPhase79Object(policy)},fixed);
  if(!replay.evidence?.report.fixedAlertComparison)return fail('HOLDOUT_AUDIT_INVALID');
  const rows=replay.evidence.report.fixedAlertComparison.byHorizonSide.map(c=>describeFrozenHoldoutCell(c,training.rows.find(r=>r.horizon===c.horizon&&r.side===c.side)?.selection.candidateId??null,selection.costScenarioId,selection.minimumCommonPairs,selection.minimumDistinctDates));
  return {status:'DESCRIPTIVE_SEPARATE_HOLDOUT_REPORTED',report:{planSha256:expectedPlanSha256,calibrationEnvelopeSha256:old.evidence.envelopeSha256,holdoutEnvelopeSha256:replay.evidence.envelopeSha256,
   calibrationNativeCsvSha256:prior.pins.expectedNativeCsvSha256,holdoutNativeCsvSha256:next.pins.expectedNativeCsvSha256,datasetKind:next.input.datasetKind,rows,
   completeResponseCoverageRequired:true,modeledOutcomesAreNotPortfolioReturns:true,...flags},...flags};
 }catch{return fail('HOLDOUT_INPUT_INVALID');}
}
