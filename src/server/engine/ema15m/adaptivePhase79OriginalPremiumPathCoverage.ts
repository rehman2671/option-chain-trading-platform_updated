import {validCalibrationReadinessPolicy,describeCalibrationReadiness,type CalibrationReadinessPolicy} from './phase79CalibrationReadiness.js';
import {validPathStressPolicy,emptyPathStress,replayPathStress,recordPathStress,describePathStress,type PathStressPolicy} from './phase79PriceLiquidityStress.js';
import {validCostStressPolicy,emptyStressCases,recordStressPair,describeCostStress,type CostStressPolicy} from './phase79MultiScenarioStress.js';
import {validCrossFoldPolicy,describeCrossFoldRobustness,type CrossFoldPolicy} from './phase79CrossFoldRobustness.js';
import {classifyWalkForwardPair,validWalkForwardPolicy,emptyWalkForwardCell,recordWalkForwardPair,describeWalkForwardCell,type WalkForwardPolicy} from './phase79WalkForwardCalibration.js';
import {validHorizonSelectionPolicy,emptyCommonCohort,recordCommonPair,describeHorizonSelection,type HorizonSelectionPolicy} from './phase79HorizonTrainingSelection.js';
import {CLAIMED_REGIMES,validRegimePolicy,emptyRegimeCell,recordRegimePair,summarizeRegimeCell,type RegimePolicy} from './phase79RegimePolicyComparison.js';
import {replayPartialProfit,validPartialReplayPolicy,emptyPartialReplay,recordPartialReplay,summarizePartialReplay,type PartialReplayPolicy} from './phase79PartialProfitReplay.js';
import {emptyQuoteCost,recordQuoteCost,summarizeQuoteCost,type QuoteCostScenario} from './phase79QuoteCostSensitivity.js';
import {replayFixedAlert,emptyAlertCounts,recordFixedAlert,summarizeFixedAlert,type FixedAlertCandidate,replayConfirmedAlert,emptyConfirmedCounts,recordConfirmed,summarizeConfirmed,type ConfirmedAlertTiming} from './phase79FixedAlertReplay.js';
/**
 * Phase79 — frozen original all-listed CE/PE historical option price-path coverage.
 * OFFLINE RESEARCH ONLY. Native CSV, original listing catalog, sessions and
 * availableAt timestamps are operator supplied. Even internally complete
 * source coverage is NOT authentic data, a client receipt, a trading fill,
 * historical profits or permission to select 1W–8W options/route NRML orders.
 */
import {createHash} from 'node:crypto';
import {parseOriginalNativeL1Csv} from './adaptiveNativeL1CsvBridge.js';
import type {Phase66OriginalCatalog}
  from './adaptivePhase66StandaloneVendorPreflight.js';

export type Phase79Horizon='1W'|'2W'|'4W'|'8W';
export type Phase79Side='CE'|'PE';
export interface Phase79DeclaredSession{
  sessionDate:string;
  openAt:string;
  closeAt:string;
}
export interface Phase79Policy{
  source:'OWNER_PREDECLARED_QUOTE_AVAILABILITY_NOT_LIVE_TRADING';
  minBestBidAndAskDepthLots:number;
  maxDecisionQuoteAgeSeconds:number;
  maxClaimedEventToArrivalSeconds:number;
  closingBidWindowMinutes:number;
  nextOpenBidWindowMinutes:number;
  armingGainPremiumPoints:number;
  givebackAlertPremiumPoints:number;
  targetAlertPremiumPoints:number;
}
export interface Phase79Input{
  schemaVersion:'PHASE79_OFFLINE_ALL_ORIGINAL_LISTED_PREMIUM_PATH_V1';
  source:'PRIVATE_OPERATOR_SUPPLIED_NATIVE_OPTION_L1_NOT_AUTHENTICATED';
  datasetKind:'SYNTHETIC_FIXTURE'|'UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE';
  /** Exact raw vendor CSV byte stream; never log or publish. */
  originalNativeL1Csv:Uint8Array;
  /** Original frozen, exhaustive listed CE/PE options including NO_ENTRY. */
  originalCatalog:Phase66OriginalCatalog;
  /** Declared sessions are NOT an official authenticated exchange calendar. */
  declaredSessions:Phase79DeclaredSession[];
  policy:Phase79Policy;
}
export interface Phase79Pins{
  schemaVersion:'PHASE79_SEPARATELY_FROZEN_ORIGINAL_UNIVERSE_PINS_V1';
  expectedNativeCsvSha256:string;
  expectedOriginalCatalogSha256:string;
  expectedDeclaredSessionsSha256:string;
  expectedPolicySha256:string;
  expectedOriginalDecisionDates:number;
  expectedOriginalNoEntryDecisions:number;
  expectedOriginallyListedPairs:number;
  expectedOriginallyNoEntryPairs:number;
}
export interface Phase79ObservedQuantiles{
  p10:number;p25:number;p50:number;p75:number;p90:number;
}
function observedQuantiles(values:readonly number[]):Phase79ObservedQuantiles|null{
 if(!values.length)return null;
 const sorted=[...values].sort((a,b)=>a-b);
 const at=(p:number)=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(4));
 return {p10:at(.1),p25:at(.25),p50:at(.5),p75:at(.75),p90:at(.9)};
}
export interface Phase79ExcursionSummary{
  originalEntryClaimedPairs:number;
  missingEntryAskPairs:number;
  distinctObservedDecisionDates:number;
  observedPairCoveragePercent:number|null;
  favorablePointsQuantiles:Phase79ObservedQuantiles|null;
  adversePointsQuantiles:Phase79ObservedQuantiles|null;
  favorablePercentOfAskQuantiles:Phase79ObservedQuantiles|null;
  adversePercentOfAskQuantiles:Phase79ObservedQuantiles|null;
  quantileMethod:'NEAREST_RANK_OBSERVED_PAIRS_ONLY';
  armGainObservedPairRatePercent:number|null;
  targetGainObservedPairRatePercent:number|null;
  armGainMissingEvidenceRateRangePercent:{lower:number;upper:number}|null;
  targetGainMissingEvidenceRateRangePercent:{lower:number;upper:number}|null;
  missingEvidenceRangeIsNotTrueHitRateBounds:true;
  pairSamplesAreNotIndependentTrades:true;
  entryAskPairs:number;
  observedPostDecisionBidPairs:number;
  missingPostDecisionBidPairs:number;
  observedArmGainPairs:number;
  observedTargetGainPairs:number;
  meanObservedFavorableExcursionPoints:number|null;
  meanObservedAdverseExcursionPoints:number|null;
  meanObservedFavorableExcursionPercentOfAsk:number|null;
  meanObservedAdverseExcursionPercentOfAsk:number|null;
  maximumObservedAdverseExcursionPoints:number|null;
  quotedExtremaAreNotContinuousPathBounds:true;
  executionOrCalibrationAuthorized:false;
}
type ExcursionAccumulator={entryAskPairs:number;observed:number;arm:number;target:number;favorable:number;adverse:number;favorablePct:number;adversePct:number;maxAdverse:number;dates:Set<string>;favorableValues:number[];adverseValues:number[];favorablePctValues:number[];adversePctValues:number[]};
const emptyExcursion=():ExcursionAccumulator=>({entryAskPairs:0,observed:0,arm:0,target:0,favorable:0,adverse:0,favorablePct:0,adversePct:0,maxAdverse:0,dates:new Set(),favorableValues:[],adverseValues:[],favorablePctValues:[],adversePctValues:[]});
function summarizeExcursion(a:ExcursionAccumulator,originalEntryClaimedPairs=0):Phase79ExcursionSummary{
 const mean=(n:number)=>a.observed?Number((n/a.observed).toFixed(4)):null;
 const rate=(n:number,d:number)=>d?Number((100*n/d).toFixed(4)):null;
 const range=(hits:number)=>originalEntryClaimedPairs?{lower:Number((100*hits/originalEntryClaimedPairs).toFixed(4)),upper:Number((100*(hits+originalEntryClaimedPairs-a.observed)/originalEntryClaimedPairs).toFixed(4))}:null;
 return {originalEntryClaimedPairs,missingEntryAskPairs:originalEntryClaimedPairs-a.entryAskPairs,distinctObservedDecisionDates:a.dates.size,
  observedPairCoveragePercent:rate(a.observed,originalEntryClaimedPairs),
  favorablePointsQuantiles:observedQuantiles(a.favorableValues),adversePointsQuantiles:observedQuantiles(a.adverseValues),
  favorablePercentOfAskQuantiles:observedQuantiles(a.favorablePctValues),adversePercentOfAskQuantiles:observedQuantiles(a.adversePctValues),
  quantileMethod:'NEAREST_RANK_OBSERVED_PAIRS_ONLY',armGainObservedPairRatePercent:rate(a.arm,a.observed),targetGainObservedPairRatePercent:rate(a.target,a.observed),
  armGainMissingEvidenceRateRangePercent:range(a.arm),targetGainMissingEvidenceRateRangePercent:range(a.target),missingEvidenceRangeIsNotTrueHitRateBounds:true,pairSamplesAreNotIndependentTrades:true,
  entryAskPairs:a.entryAskPairs,observedPostDecisionBidPairs:a.observed,missingPostDecisionBidPairs:a.entryAskPairs-a.observed,
  observedArmGainPairs:a.arm,observedTargetGainPairs:a.target,meanObservedFavorableExcursionPoints:mean(a.favorable),
  meanObservedAdverseExcursionPoints:mean(a.adverse),meanObservedFavorableExcursionPercentOfAsk:mean(a.favorablePct),
  meanObservedAdverseExcursionPercentOfAsk:mean(a.adversePct),maximumObservedAdverseExcursionPoints:a.observed?a.maxAdverse:null,
  quotedExtremaAreNotContinuousPathBounds:true,executionOrCalibrationAuthorized:false};
}
function recordExcursion(a:ExcursionAccumulator,ask:number,after:Quote[],policy:Phase79Policy,decisionDate:string){
 a.entryAskPairs++;
 if(!after.length)return;
 let high=ask,low=ask;
 for(const q of after){high=Math.max(high,q.bid);low=Math.min(low,q.bid);}
 const favorable=high-ask,adverse=ask-low;
 a.observed++;a.favorable+=favorable;a.adverse+=adverse;
 a.favorablePct+=favorable/ask*100;a.adversePct+=adverse/ask*100;
 a.maxAdverse=Math.max(a.maxAdverse,adverse);
 a.dates.add(decisionDate);a.favorableValues.push(favorable);a.adverseValues.push(adverse);
 a.favorablePctValues.push(favorable/ask*100);a.adversePctValues.push(adverse/ask*100);
 if(favorable>=policy.armingGainPremiumPoints)a.arm++;
 if(favorable>=policy.targetAlertPremiumPoints)a.target++;
}
/** Separately frozen chronological comparison; no policy fitting or selection. */
export interface Phase79ChronologicalPolicy{
 source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON';
 testStartDate:string;outcomeThroughDate:string;embargoCalendarDays:number;
 minimumObservedPairs:number;minimumDistinctDecisionDates:number;minimumCoveragePercent:number;
}
export interface Phase79ChronologicalRequest{policy:Phase79ChronologicalPolicy;expectedPolicySha256:string}
export type Phase79ChronologicalCohort='TRAIN'|'TEST'|'PURGED_OVERLAP'|'OUTCOME_AFTER_CUTOFF';
export function classifyPhase79ChronologicalPair(decisionDate:string,expiry:string,p:Phase79ChronologicalPolicy):Phase79ChronologicalCohort{
 const cutoff=Date.parse(p.testStartDate+'T00:00:00Z')-p.embargoCalendarDays*86400000;
 if(decisionDate<p.testStartDate)return Date.parse(expiry+'T00:00:00Z')<cutoff?'TRAIN':'PURGED_OVERLAP';
 return expiry<=p.outcomeThroughDate?'TEST':'OUTCOME_AFTER_CUTOFF';
}
export interface Phase79ChronologicalCell{
 claimedRegime:string;horizon:Phase79Horizon;side:Phase79Side;
 train:Phase79ExcursionSummary;test:Phase79ExcursionSummary;
 purgedOverlapPairs:number;outcomeAfterCutoffPairs:number;
 status:'INSUFFICIENT_EVIDENCE'|'DESCRIPTIVE_SAMPLE_MINIMA_MET';
}
export interface Phase79ChronologicalReport{
 policy:Phase79ChronologicalPolicy;policySha256:string;
 train:Phase79ExcursionSummary;test:Phase79ExcursionSummary;
 purgedOverlapPairs:number;outcomeAfterCutoffPairs:number;
 status:'INSUFFICIENT_EVIDENCE'|'DESCRIPTIVE_SAMPLE_MINIMA_MET';
 cells:Phase79ChronologicalCell[];
 actualUntouchedOosVerified:false;policyOptimizationAuthorized:false;executionAuthorized:false;
}
type ChronologicalAccumulator={train:ExcursionAccumulator;test:ExcursionAccumulator;trainCount:number;testCount:number;purgedOverlapPairs:number;outcomeAfterCutoffPairs:number};
const emptyChronological=():ChronologicalAccumulator=>({train:emptyExcursion(),test:emptyExcursion(),trainCount:0,testCount:0,purgedOverlapPairs:0,outcomeAfterCutoffPairs:0});
function validChronologicalRequest(r:Phase79ChronologicalRequest):boolean{
 const p=r?.policy;
 return !!p&&Object.keys(r).length===2&&Object.keys(p).length===7&&p.source==='PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON'&&
 day(p.testStartDate)&&day(p.outcomeThroughDate)&&p.testStartDate<=p.outcomeThroughDate&&
 integer(p.embargoCalendarDays,0,90)&&integer(p.minimumObservedPairs,1,1000000)&&integer(p.minimumDistinctDecisionDates,1,1000)&&
 finite(p.minimumCoveragePercent,1,100)&&SHA.test(r.expectedPolicySha256)&&hashPhase79Object(p)===r.expectedPolicySha256;
}
function finishChronological(a:ChronologicalAccumulator,p:Phase79ChronologicalPolicy){
 const train=summarizeExcursion(a.train,a.trainCount),test=summarizeExcursion(a.test,a.testCount);
 const ready=(x:Phase79ExcursionSummary)=>x.observedPostDecisionBidPairs>=p.minimumObservedPairs&&x.distinctObservedDecisionDates>=p.minimumDistinctDecisionDates&&x.originalEntryClaimedPairs>0&&
  100*x.observedPostDecisionBidPairs>=p.minimumCoveragePercent*x.originalEntryClaimedPairs;
 return {train,test,purgedOverlapPairs:a.purgedOverlapPairs,outcomeAfterCutoffPairs:a.outcomeAfterCutoffPairs,
  status:ready(train)&&ready(test)?'DESCRIPTIVE_SAMPLE_MINIMA_MET' as const:'INSUFFICIENT_EVIDENCE' as const};
}
export interface Phase79FixedAlertRequest{
 source:'PREREGISTERED_FIXED_ALERT_COMPARISON';
 candidates:FixedAlertCandidate[];expectedCandidatesSha256:string;
 timing?:ConfirmedAlertTiming;expectedTimingSha256?:string;
 costScenarios?:QuoteCostScenario[];expectedCostScenariosSha256?:string;
 partialProfit?:PartialReplayPolicy;expectedPartialProfitSha256?:string;
 regimePolicy?:RegimePolicy;expectedRegimePolicySha256?:string;
 horizonSelection?:HorizonSelectionPolicy;expectedHorizonSelectionSha256?:string;
 walkForward?:WalkForwardPolicy;expectedWalkForwardSha256?:string;
 crossFoldRobustness?:CrossFoldPolicy;expectedCrossFoldRobustnessSha256?:string;
 costStress?:CostStressPolicy;expectedCostStressSha256?:string;
 pathStress?:PathStressPolicy;expectedPathStressSha256?:string;
 calibrationReadiness?:CalibrationReadinessPolicy;expectedCalibrationReadinessSha256?:string;
}
type FixedCandidateRows=ReturnType<typeof makeFixedRows>;
function makeFixedRows(request:Phase79FixedAlertRequest|undefined){
 return (request?.candidates??[]).map(candidate=>({candidate,train:emptyAlertCounts(),test:emptyAlertCounts(),
  confirmedTrain:emptyConfirmedCounts(),confirmedTest:emptyConfirmedCounts(),partialTrain:emptyPartialReplay(),partialTest:emptyPartialReplay(),
  costs:(request?.costScenarios??[]).map(scenario=>({scenario,train:emptyQuoteCost(),test:emptyQuoteCost()}))}));
}
function describeFixedRows(rows:FixedCandidateRows,request:Phase79FixedAlertRequest){
 return {
  rows:rows.map(r=>({candidate:{...r.candidate},train:summarizeFixedAlert(r.train),test:summarizeFixedAlert(r.test)})),
  confirmedTimingComparison:request.timing?{timing:{...request.timing},timingSha256:request.expectedTimingSha256!,rows:rows.map(r=>({candidateId:r.candidate.id,train:summarizeConfirmed(r.confirmedTrain),test:summarizeConfirmed(r.confirmedTest)}))}:null,
  partialProfitComparison:request.partialProfit?{policy:{...request.partialProfit},policySha256:request.expectedPartialProfitSha256!,rows:rows.map(r=>({candidateId:r.candidate.id,train:summarizePartialReplay(r.partialTrain),test:summarizePartialReplay(r.partialTest)})),quoteResponsesAreNotFills:true as const}:null,
  quoteCostComparison:request.costScenarios?{scenariosSha256:request.expectedCostScenariosSha256!,rows:rows.flatMap(r=>r.costs.map(cost=>({candidateId:r.candidate.id,scenario:{...cost.scenario},train:summarizeQuoteCost(cost.train),test:summarizeQuoteCost(cost.test)}))),oneLotPerPair:true as const,winner:null,actualProfitabilityProven:false as const}:null
 };
}
type FixedHorizonCell={horizon:Phase79Horizon;side:Phase79Side;originalEntryPairs:number;purgedOverlapPairs:number;outcomeAfterCutoffPairs:number;trainPairs:number;testPairs:number;trainObservedDates:Set<string>;testObservedDates:Set<string>;rows:FixedCandidateRows};
export type Phase79FixedHorizonReport={
 horizon:Phase79Horizon;side:Phase79Side;originalEntryPairs:number;purgedOverlapPairs:number;outcomeAfterCutoffPairs:number;trainPairs:number;testPairs:number;
 trainDistinctObservedDates:number;testDistinctObservedDates:number;
} & ReturnType<typeof describeFixedRows>;
export interface Phase79FixedAlertReport{
 candidatesSha256:string;
 byHorizonSide:Phase79FixedHorizonReport[];
 cohortComparisonIsNotHorizonRanking:true;
 calibrationReadiness:{policy:CalibrationReadinessPolicy;policySha256:string}&ReturnType<typeof describeCalibrationReadiness>|null;
 pathStressValidation:{policy:PathStressPolicy;policySha256:string;outerTest:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describePathStress>)[];innerFolds:{foldId:string;rows:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describePathStress>)[]}[];researchOnly:true;executionAuthorized:false}|null;
 costStressValidation:{policy:CostStressPolicy;policySha256:string;outerTest:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describeCostStress>)[];innerFolds:{foldId:string;rows:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describeCostStress>)[]}[];researchOnly:true;executionAuthorized:false}|null;
 crossFoldRobustness:{policy:CrossFoldPolicy;policySha256:string;rows:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describeCrossFoldRobustness>)[];researchOnly:true;executionAuthorized:false}|null;
 walkForwardCalibration:{policy:WalkForwardPolicy;policySha256:string;folds:{fold:WalkForwardPolicy['folds'][number];rows:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describeWalkForwardCell>)[]}[];outerTestExcluded:true;researchOnly:true;executionAuthorized:false}|null;
 horizonTrainingSelection:{policy:HorizonSelectionPolicy;policySha256:string;rows:({horizon:Phase79Horizon;side:Phase79Side}&ReturnType<typeof describeHorizonSelection>)[];researchOnly:true;executionAuthorized:false}|null;
 regimePolicyComparison:{policy:RegimePolicy;policySha256:string;overall:ReturnType<typeof summarizeRegimeCell>;byClaimedRegime:({claimedRegime:string}&ReturnType<typeof summarizeRegimeCell>)[];claimedRegimesIndependentlyVerified:false;executionAuthorized:false;winner:null}|null;
 partialProfitComparison:ReturnType<typeof describeFixedRows>['partialProfitComparison'];
 rows:{candidate:FixedAlertCandidate;train:ReturnType<typeof summarizeFixedAlert>;test:ReturnType<typeof summarizeFixedAlert>}[];
 confirmedTimingComparison:{timing:ConfirmedAlertTiming;timingSha256:string;rows:{candidateId:string;train:ReturnType<typeof summarizeConfirmed>;test:ReturnType<typeof summarizeConfirmed>}[]}|null;
 quoteCostComparison:{scenariosSha256:string;rows:{candidateId:string;scenario:QuoteCostScenario;train:ReturnType<typeof summarizeQuoteCost>;test:ReturnType<typeof summarizeQuoteCost>}[];oneLotPerPair:true;winner:null;actualProfitabilityProven:false}|null;
 winner:null;policyOptimizationAuthorized:false;executionAuthorized:false;alertsAreNotFills:true;
}
function validFixedAlertRequest(r:Phase79FixedAlertRequest):boolean{
 if(r&&(Object.hasOwn(r,'calibrationReadiness')||Object.hasOwn(r,'expectedCalibrationReadinessSha256'))){
  const {calibrationReadiness,expectedCalibrationReadinessSha256,...base}=r;
  return !!base.walkForward&&Array.isArray(base.walkForward.folds)&&!!base.crossFoldRobustness&&!!base.costStress&&!!base.pathStress&&!!base.horizonSelection&&validFixedAlertRequest(base)&&!!calibrationReadiness&&validCalibrationReadinessPolicy(calibrationReadiness,base.walkForward.folds.length)&&typeof expectedCalibrationReadinessSha256==='string'&&SHA.test(expectedCalibrationReadinessSha256)&&hashPhase79Object(calibrationReadiness)===expectedCalibrationReadinessSha256;
 }
 if(r&&(Object.hasOwn(r,'pathStress')||Object.hasOwn(r,'expectedPathStressSha256'))){
  const {pathStress,expectedPathStressSha256,...base}=r;
  return !!base.horizonSelection&&validFixedAlertRequest(base)&&!!pathStress&&validPathStressPolicy(pathStress)&&typeof expectedPathStressSha256==='string'&&SHA.test(expectedPathStressSha256)&&hashPhase79Object(pathStress)===expectedPathStressSha256;
 }
 if(r&&(Object.hasOwn(r,'costStress')||Object.hasOwn(r,'expectedCostStressSha256'))){
  const {costStress,expectedCostStressSha256,...base}=r;
  return !!base.horizonSelection&&!!base.costScenarios&&validFixedAlertRequest(base)&&!!costStress&&validCostStressPolicy(costStress,base.costScenarios,base.horizonSelection)&&typeof expectedCostStressSha256==='string'&&SHA.test(expectedCostStressSha256)&&hashPhase79Object(costStress)===expectedCostStressSha256;
 }
 if(r&&(Object.hasOwn(r,'crossFoldRobustness')||Object.hasOwn(r,'expectedCrossFoldRobustnessSha256'))){
  const {crossFoldRobustness,expectedCrossFoldRobustnessSha256,...base}=r;
  return !!base.walkForward&&Array.isArray(base.walkForward.folds)&&!!crossFoldRobustness&&validCrossFoldPolicy(crossFoldRobustness,base.walkForward.folds.length)&&typeof expectedCrossFoldRobustnessSha256==='string'&&SHA.test(expectedCrossFoldRobustnessSha256)&&hashPhase79Object(crossFoldRobustness)===expectedCrossFoldRobustnessSha256&&validFixedAlertRequest(base);
 }
 if(r&&(Object.hasOwn(r,'walkForward')||Object.hasOwn(r,'expectedWalkForwardSha256'))){
  const {walkForward,expectedWalkForwardSha256,...base}=r;
  return !!base.horizonSelection&&!!walkForward&&typeof expectedWalkForwardSha256==='string'&&SHA.test(expectedWalkForwardSha256)&&hashPhase79Object(walkForward)===expectedWalkForwardSha256&&validFixedAlertRequest(base);
 }
 if(r&&(Object.hasOwn(r,'horizonSelection')||Object.hasOwn(r,'expectedHorizonSelectionSha256'))){
  const {horizonSelection,expectedHorizonSelectionSha256,...base}=r;
  return !!base.costScenarios&&validFixedAlertRequest(base)&&!!horizonSelection&&validHorizonSelectionPolicy(horizonSelection,base.costScenarios)&&typeof expectedHorizonSelectionSha256==='string'&&SHA.test(expectedHorizonSelectionSha256)&&hashPhase79Object(horizonSelection)===expectedHorizonSelectionSha256;
 }
 if(r&&(Object.hasOwn(r,'regimePolicy')||Object.hasOwn(r,'expectedRegimePolicySha256'))){
  const {regimePolicy,expectedRegimePolicySha256,...base}=r;
  return !!base.timing&&validFixedAlertRequest(base)&&!!regimePolicy&&validRegimePolicy(regimePolicy,base.candidates.map(c=>c.id))&&typeof expectedRegimePolicySha256==='string'&&SHA.test(expectedRegimePolicySha256)&&hashPhase79Object(regimePolicy)===expectedRegimePolicySha256;
 }
 if(r&&(Object.hasOwn(r,'partialProfit')||Object.hasOwn(r,'expectedPartialProfitSha256'))){
  const {partialProfit,expectedPartialProfitSha256,...base}=r;
  return !!base.timing&&!!partialProfit&&validPartialReplayPolicy(partialProfit)&&typeof expectedPartialProfitSha256==='string'&&SHA.test(expectedPartialProfitSha256)&&hashPhase79Object(partialProfit)===expectedPartialProfitSha256&&validFixedAlertRequest(base);
 }
 if(!r||![3,5,7].includes(Object.keys(r).length)||r.source!=='PREREGISTERED_FIXED_ALERT_COMPARISON'||!Array.isArray(r.candidates)||r.candidates.length<2||r.candidates.length>16||
  !SHA.test(r.expectedCandidatesSha256)||hashPhase79Object(r.candidates)!==r.expectedCandidatesSha256)return false;
 const timing=r.timing;
 if(Object.hasOwn(r,'timing')||Object.hasOwn(r,'expectedTimingSha256')){
  if(!timing||Object.keys(timing).length!==4||typeof r.expectedTimingSha256!=='string'||!SHA.test(r.expectedTimingSha256)||hashPhase79Object(timing)!==r.expectedTimingSha256||
   !integer(timing.minimumConfirmSeconds,1,3600)||!integer(timing.maximumConfirmSeconds,timing.minimumConfirmSeconds,3600)||
   !integer(timing.minimumResponseSeconds,1,3600)||!integer(timing.maximumResponseSeconds,timing.minimumResponseSeconds,3600))return false;
 }else if(Object.keys(r).length!==3)return false;
 if(Object.hasOwn(r,'costScenarios')||Object.hasOwn(r,'expectedCostScenariosSha256')){
  if(Object.keys(r).length!==7||!timing||!Array.isArray(r.costScenarios)||r.costScenarios.length<1||r.costScenarios.length>8||
   typeof r.expectedCostScenariosSha256!=='string'||!SHA.test(r.expectedCostScenariosSha256)||hashPhase79Object(r.costScenarios)!==r.expectedCostScenariosSha256)return false;
  const seenIds=new Set<string>(),seenValues=new Set<string>();
  for(const x of r.costScenarios){
   if(!x||Object.keys(x).length!==4||typeof x.id!=='string'||!/^\w{1,40}$/.test(x.id)||seenIds.has(x.id)||
    !integer(x.entrySlippageBps,0,10000)||!integer(x.responseSlippageBps,0,10000)||!integer(x.roundTripFeesPaisePerLot,0,10000000))return false;
   const key=JSON.stringify([x.entrySlippageBps,x.responseSlippageBps,x.roundTripFeesPaisePerLot]);if(seenValues.has(key))return false;
   seenIds.add(x.id);seenValues.add(key);
  }
 }else if(Object.keys(r).length===7)return false;
 const ids=new Set<string>(),policies=new Set<string>();
 for(const c of r.candidates){
  if(!c||Object.keys(c).length!==4||typeof c.id!=='string'||!/^\w{1,40}$/.test(c.id)||ids.has(c.id)||
   !finite(c.armPoints,.01,100000)||!finite(c.givebackPoints,.01,100000)||!finite(c.targetPoints,.01,100000)||
   !(c.givebackPoints<c.armPoints&&c.armPoints<c.targetPoints))return false;
  const k=JSON.stringify([c.armPoints,c.givebackPoints,c.targetPoints]);if(policies.has(k))return false;
  ids.add(c.id);policies.add(k);
 }
 return true;
}
export interface Phase79Cell{
  quotedExcursion:Phase79ExcursionSummary;
  claimedRegime:string;
  horizon:Phase79Horizon;
  side:Phase79Side;
  originalListedPairs:number;
  originalNoEntryPairs:number;
  originalEntryClaimedPairs:number;
  entryClaimedPairsMissingCausalQuotedAsk:number;
  entryClaimedPairsWithClaimedDecisionAsk:number;
  entryClaimedPairsWithUnmarketableDecisionBid:number;
  entryClaimedPairsWithDecisionSpreadAtLeastArmingGain:number;
  entryClaimedPairsWithObservedIlliquidBidUpdate:number;
  entryCandidateStaleLateQuoteObservationsIgnored:number;
  entryClaimedPairsWithUnderTargetQuotedGiveback:number;
  entryClaimedPairsWithFirstNextOpenQuotedGapThroughTrail:number;
  entryClaimedPairsWithUnresolvedOvernightCalendarTransition:number;
  entryClaimedPairsWithFirstBoundedNextOpenIlliquidBid:number;
  entryClaimedPairsMissingBoundedNextOpenAfterNewArmedPeak:number;
  originalPairsCensoredByMissingSessionCloseBid:number;
  missingDeclaredSessionCloseBidObservations:number;
  originalPairsWithPotentialUndeclaredWeekdays:number;
  potentialUndeclaredWeekdayObservations:number;
  entryClaimedPositionsActuallyExecuted:0;
  historicalMarketOriginAuthenticated:false;
  selectedBestContractOrHorizon:false;
}
export interface Phase79Report{
  mode:'OFFLINE_ORIGINAL_OPTION_PREMIUM_PATH_COVERAGE_NOT_EXECUTION';
  status:'INVALID_EVIDENCE'|'INCOMPLETE_EVIDENCE'|
    'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING'|
    'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED';
  reasonCodes:string[];
  syntheticDataset:boolean|null;
  originalDecisionDates:number;
  originalNoEntryDecisions:number;
  originallyListedPairs:number;
  originallyNoEntryPairs:number;
  originalEntryClaimedPairs:number;
  parsedNativeQuoteRows:number;
  claimedAsOfEntryAskPairs:number;
  entryPairsMissingClaimedAsOfAsk:number;
  entryPairsWithUnmarketableDecisionBid:number;
  entryPairsWithDecisionSpreadAtLeastArmingGain:number;
  entryPairsWithObservedIlliquidBidUpdate:number;
  entryCandidateStaleLateQuoteObservationsIgnored:number;
  quotedUnderTargetPremiumGivebackPairs:number;
  quotedNextOpenGapThroughTrailPairs:number;
  entryPairsWithUnresolvedOvernightCalendarTransition:number;
  entryPairsWithFirstBoundedNextOpenIlliquidBid:number;
  entryPairsMissingBoundedNextOpenAfterNewArmedPeak:number;
  listedPairsWithMissingDeclaredSessionCloseBid:number;
  missingDeclaredSessionCloseBidObservations:number;
  originalPairsWithPotentialUndeclaredWeekdays:number;
  potentialUndeclaredWeekdayObservations:number;
  noEntryAlternativesNeverHypotheticalPurchases:true;
  sourceAndResearchLicenceIndependentlyAuthenticated:false;
  originalStrategyClientReceiveClockAuthenticated:false;
  officialExchangeExpiryAndSessionCalendarAuthenticated:false;
  actualEntryAndExitFillsVerified:false;
  quotedBidsAreNotExecutableStopFills:true;
  realOutOfSampleOptionReturnOrProfitabilityProven:false;
  noClaimedDataAutomaticallyBecomesBrokerPositions:true;
  fullPaidOptionPremiumDebitMayBeLost:true;
  nativeBrokerNrmlGttStopChildAckVerified:false;
  bestContractOrHorizonAuthorized:false;
  existingMis1515Unchanged:true;
  forced1515PositionalExit:false;
  nativeOrderInstruction:null;
  executionAuthorized:false;
  productionSafe:false;
  quotedExcursion:Phase79ExcursionSummary;
  chronologicalComparison:Phase79ChronologicalReport|null;
  fixedAlertComparison:Phase79FixedAlertReport|null;
  cells:Phase79Cell[];
  externalEvidenceRequired:string[];
}
const HEAD=['sourceRecordId','sourceSequence','instrumentKey','eventAt',
  'originalAvailableAt','bid','ask','bidQty','askQty'] as const;
const SHA=/^[0-9a-f]{64}$/;
const ISO=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/;
const DAY=/^\d{4}-\d\d-\d\d$/;
const SEC=1000,MIN=60000,IST=330*MIN;
const HORIZONS:Phase79Horizon[]=['1W','2W','4W','8W'];
const need=[
  'GENUINE_LICENSED_EXTERNAL_OPTION_L1_WITH_LEGALLY_VERIFIED_HISTORICAL_RESEARCH_SCOPE',
  'POINT_IN_TIME_INDEPENDENT_EXCHANGE_LOT_EXPIRY_SESSION_AND_HOLIDAY_MASTER',
  'ORIGINAL_STRATEGY_RECEIPT_CLOCK_IF_CAPTURED_CONTEMPORANEOUSLY',
  'ALL_LISTED_OPTIONS_CONTINUOUS_GENUINE_BID_ASK_DEPTH_THROUGH_LAST_TRADABLE_SESSION',
  'UNTOUCHED_MULTICYCLE_REGIME_OOS_WITH_IV_THETA_GAP_SPREAD_SLIPPAGE',
  'BROKER_NRML_GTT_CHILD_EXCHANGE_ACK_AND_ACTUAL_FILL_NONFILL_RECONCILIATION'
];
const digest=(v:Uint8Array|string)=>createHash('sha256').update(v).digest('hex');
export const hashPhase79Object=(v:unknown)=>digest(JSON.stringify(v));
const integer=(n:unknown,min:number,max:number):n is number=>
  typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max;
const finite=(n:unknown,min:number,max:number):n is number=>
  typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
/** Strict offset-local wall clock: Date.parse alone normalizes Feb 31 to Mar 3. */
const stamp=(v:unknown):number=>{
  if(typeof v!=='string'||!ISO.test(v))return NaN;
  const millis=Date.parse(v);
  if(!Number.isFinite(millis))return NaN;
  const zone=v.endsWith('Z')?'Z':v.slice(-6);
  let offset=0;
  if(zone!=='Z'){
    const hour=Number(zone.slice(1,3)),minute=Number(zone.slice(4,6));
    if(hour>23||minute>59)return NaN;
    offset=(zone[0]==='-'?-1:1)*(hour*60+minute)*MIN;
  }
  // Reconstruct the explicit local date/time, not the normalized UTC date.
  // Millisecond precision is deliberately left unchanged.
  const reconstructed=new Date(millis+offset).toISOString().slice(0,19);
  return reconstructed===v.slice(0,19)?millis:NaN;
};
const day=(v:unknown):v is string=>
  typeof v==='string'&&DAY.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&
  new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const istDay=(t:number)=>new Date(t+IST).toISOString().slice(0,10);
const horizon=(expiry:string,decisionAt:string):Phase79Horizon|null=>{
  const days=(Date.parse(expiry+'T00:00:00Z')-
    Date.parse(istDay(Date.parse(decisionAt))+'T00:00:00Z'))/86400000;
  return days>=1&&days<8?'1W':days>=8&&days<18?'2W':
    days>=18&&days<36?'4W':days>=36&&days<=80?'8W':null;
};
interface Quote{
  instrument:string;sequence:number;event:number;available:number;bid:number;ask:number;
  bidQty:number;askQty:number;
}
function blank():Phase79Report{
  return {mode:'OFFLINE_ORIGINAL_OPTION_PREMIUM_PATH_COVERAGE_NOT_EXECUTION',
    status:'INVALID_EVIDENCE',reasonCodes:[],syntheticDataset:null,
    originalDecisionDates:0,originalNoEntryDecisions:0,
    originallyListedPairs:0,originallyNoEntryPairs:0,
    originalEntryClaimedPairs:0,parsedNativeQuoteRows:0,
    claimedAsOfEntryAskPairs:0,entryPairsMissingClaimedAsOfAsk:0,
    entryPairsWithUnmarketableDecisionBid:0,
    entryPairsWithDecisionSpreadAtLeastArmingGain:0,
    entryPairsWithObservedIlliquidBidUpdate:0,
    entryCandidateStaleLateQuoteObservationsIgnored:0,
    quotedUnderTargetPremiumGivebackPairs:0,
    quotedNextOpenGapThroughTrailPairs:0,
    entryPairsWithUnresolvedOvernightCalendarTransition:0,
    entryPairsWithFirstBoundedNextOpenIlliquidBid:0,
    entryPairsMissingBoundedNextOpenAfterNewArmedPeak:0,
    listedPairsWithMissingDeclaredSessionCloseBid:0,
    missingDeclaredSessionCloseBidObservations:0,
    originalPairsWithPotentialUndeclaredWeekdays:0,
    potentialUndeclaredWeekdayObservations:0,
    noEntryAlternativesNeverHypotheticalPurchases:true,
    sourceAndResearchLicenceIndependentlyAuthenticated:false,
    originalStrategyClientReceiveClockAuthenticated:false,
    officialExchangeExpiryAndSessionCalendarAuthenticated:false,
    actualEntryAndExitFillsVerified:false,quotedBidsAreNotExecutableStopFills:true,
    realOutOfSampleOptionReturnOrProfitabilityProven:false,
    noClaimedDataAutomaticallyBecomesBrokerPositions:true,
    fullPaidOptionPremiumDebitMayBeLost:true,
    nativeBrokerNrmlGttStopChildAckVerified:false,
    bestContractOrHorizonAuthorized:false,
    existingMis1515Unchanged:true,forced1515PositionalExit:false,
    nativeOrderInstruction:null,executionAuthorized:false,productionSafe:false,
    quotedExcursion:summarizeExcursion(emptyExcursion()),chronologicalComparison:null,fixedAlertComparison:null,cells:[],externalEvidenceRequired:need
  };
}
function fail(reason:string,status:Phase79Report['status']='INVALID_EVIDENCE'):
  Phase79Report{return {...blank(),status,reasonCodes:[reason]};}
const parsedNum=(s:string,min:number,max:number):number=>
  /^(?:0|[1-9]\d*)(?:\.\d{1,8})?$/.test(s)&&finite(Number(s),min,max)?Number(s):NaN;
/** The source dates are strict YYYY-MM-DD, so lexicographic binary bounds work.
 * Counts are only over operator-declared sessions, NOT an official calendar. */
const lowerDay=(a:string[],key:string):number=>{
  let lo=0,hi=a.length;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);
    if(a[mid]<key)lo=mid+1;else hi=mid;
  }
  return lo;
};
const upperDay=(a:string[],key:string):number=>{
  let lo=0,hi=a.length;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);
    if(a[mid]<=key)lo=mid+1;else hi=mid;
  }
  return lo;
};
/** Candidate Monday–Friday dates only; NOT an authenticated exchange
 * schedule. This is calendar completeness suspicion, not verified trading. */
const candidateWeekdaysInclusive=(first:string,last:string):number=>{
  const from=Date.parse(first+'T00:00:00Z'),
    to=Date.parse(last+'T00:00:00Z');
  const days=Math.floor((to-from)/86400000)+1;
  if(days<=0)return 0;
  const full=Math.floor(days/7),tail=days%7;
  let total=full*5;
  const dow=new Date(from).getUTCDay();
  for(let i=0;i<tail;i++){
    const today=(dow+i)%7;
    if(today!==0&&today!==6)total++;
  }
  return total;
};
const isCalendarWeekday=(date:string):boolean=>{
  const dow=new Date(date+'T00:00:00Z').getUTCDay();
  return dow!==0&&dow!==6;
};
/** Candidate missing Mon-Fri dates strictly between two declared dates.
 * A real exchange holiday remains possible and requires issuer evidence. */
const interveningCandidateWeekdays=(from:string,to:string):number=>
  Math.max(0,candidateWeekdaysInclusive(from,to)-
    Number(isCalendarWeekday(from))-Number(isCalendarWeekday(to)));
/** All returned marks are observed operator-claimed quotes, never fills. */
export function auditPhase79OriginalPremiumPathCoverage(
  input:Phase79Input,pins:Phase79Pins,comparison?:Phase79ChronologicalRequest,fixedAlerts?:Phase79FixedAlertRequest
):Phase79Report{
  if(fixedAlerts!==undefined&&(!comparison||!validFixedAlertRequest(fixedAlerts)))return fail('PHASE79_FIXED_ALERT_POLICY_OR_PIN_INVALID');
  if(comparison!==undefined&&!validChronologicalRequest(comparison))return fail('PHASE79_CHRONOLOGICAL_POLICY_OR_PIN_INVALID');
  if(fixedAlerts?.walkForward&&(!comparison||!validWalkForwardPolicy(fixedAlerts.walkForward,comparison.policy)))return fail('PHASE79_WALK_FORWARD_FOLD_INVALID');
  if(!input||input.schemaVersion!=='PHASE79_OFFLINE_ALL_ORIGINAL_LISTED_PREMIUM_PATH_V1'||
    input.source!=='PRIVATE_OPERATOR_SUPPLIED_NATIVE_OPTION_L1_NOT_AUTHENTICATED'||
    !['SYNTHETIC_FIXTURE','UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE']
      .includes(input.datasetKind)||
    !(input.originalNativeL1Csv instanceof Uint8Array)||
    input.originalNativeL1Csv.length>50*1024*1024||
    !input.originalCatalog||!Array.isArray(input.originalCatalog.decisions)||
    !Array.isArray(input.declaredSessions)||!input.policy||!pins)
    return fail('PHASE79_INVALID_SOURCE_ENVELOPE');
  const p=input.policy,catalog=input.originalCatalog;
  if(p.source!=='OWNER_PREDECLARED_QUOTE_AVAILABILITY_NOT_LIVE_TRADING'||
    !integer(p.minBestBidAndAskDepthLots,1,1000)||
    !integer(p.maxDecisionQuoteAgeSeconds,1,3600)||
    !integer(p.maxClaimedEventToArrivalSeconds,0,3600)||
    !integer(p.closingBidWindowMinutes,1,90)||
    !integer(p.nextOpenBidWindowMinutes,1,90)||
    !finite(p.armingGainPremiumPoints,0.01,100000)||
    !finite(p.givebackAlertPremiumPoints,0.01,100000)||
    !finite(p.targetAlertPremiumPoints,0.01,100000)||
    !(p.givebackAlertPremiumPoints<p.armingGainPremiumPoints&&
      p.armingGainPremiumPoints<p.targetAlertPremiumPoints)||
    pins.schemaVersion!=='PHASE79_SEPARATELY_FROZEN_ORIGINAL_UNIVERSE_PINS_V1'||
    ![pins.expectedNativeCsvSha256,pins.expectedOriginalCatalogSha256,
      pins.expectedDeclaredSessionsSha256,pins.expectedPolicySha256]
      .every(x=>typeof x==='string'&&SHA.test(x))||
    digest(input.originalNativeL1Csv)!==pins.expectedNativeCsvSha256||
    hashPhase79Object(catalog)!==pins.expectedOriginalCatalogSha256||
    hashPhase79Object(input.declaredSessions)!==pins.expectedDeclaredSessionsSha256||
    hashPhase79Object(p)!==pins.expectedPolicySha256||
    !integer(pins.expectedOriginalDecisionDates,1,100000)||
    !integer(pins.expectedOriginalNoEntryDecisions,0,100000)||
    !integer(pins.expectedOriginallyListedPairs,8,1000000)||
    !integer(pins.expectedOriginallyNoEntryPairs,1,1000000))
    return fail('PHASE79_POLICY_OR_SEPARATE_RAW_SOURCE_PINS_INVALID');
  if(catalog.schemaVersion!=='ADAPTIVE_PHASE66_NEW_VENDOR_ORIGINAL_OOS_CATALOG_V1'||
    catalog.source!=='OWNER_DECLARED_POINT_IN_TIME_CONTRACT_UNIVERSE_UNVERIFIED'||
    catalog.decisions.length!==pins.expectedOriginalDecisionDates||
    catalog.decisions.length>1000||
    input.declaredSessions.length<1||input.declaredSessions.length>1000)
    return fail('PHASE79_ORIGINAL_OOS_OR_SESSION_MANIFEST_INVALID');
  const sessions=new Map<string,{open:number;close:number}>();
  for(const s of input.declaredSessions){
    const o=s&&stamp(s.openAt),c=s&&stamp(s.closeAt);
    if(!s||!day(s.sessionDate)||!Number.isFinite(o)||!Number.isFinite(c)||
      o>=c||istDay(o)!==s.sessionDate||istDay(c)!==s.sessionDate||
      sessions.has(s.sessionDate))
      return fail('PHASE79_DUPLICATE_INVALID_OR_CROSS_DAY_SESSION');
    sessions.set(s.sessionDate,{open:o,close:c});
  }
  const raw=parseOriginalNativeL1Csv(input.originalNativeL1Csv);
  if(!raw||raw.length<2||HEAD.some((h,i)=>raw[0][i]!==h)||
    raw[0].length!==HEAD.length)
    return fail('PHASE79_NATIVE_L1_CSV_NOT_ORIGINAL_STRICT_FORMAT');
  const seenIds=new Set<string>(),seenSeq=new Set<string>();
  // Per-contract/per-session source sequence is distinct from delivery order.
  // Its event-time chronology must not be inverted by arbitrary CSV ordering
  // or by a self-pinned archive with contradictory vendor sequence numbers.
  const sourceSequences=new Map<string,Array<{sequence:number;event:number}>>();
  const quotes=new Map<string,Quote[]>();
  for(const row of raw.slice(1)){
    if(row.length!==HEAD.length||!row[0]||seenIds.has(row[0])||
      !/^[A-Za-z0-9_.:-]{1,120}$/.test(row[0])||
      !/^[A-Za-z0-9][A-Za-z0-9._:/|+-]{3,179}$/.test(row[2]))
      return fail('PHASE79_DUPLICATED_OR_MALFORMED_NATIVE_QUOTE');
    seenIds.add(row[0]);
    const event=stamp(row[3]),available=stamp(row[4]),
      bid=parsedNum(row[5],0,1e6),ask=parsedNum(row[6],0,1e6),
      bidQty=parsedNum(row[7],0,1e9),askQty=parsedNum(row[8],0,1e9);
    const sequence=parsedNum(row[1],1,Number.MAX_SAFE_INTEGER);
    if(!Number.isSafeInteger(sequence)||!Number.isInteger(bidQty)||
      !Number.isInteger(askQty)||!Number.isFinite(event)||
      !Number.isFinite(available)||!Number.isFinite(bid)||
      !Number.isFinite(ask)||!Number.isFinite(bidQty)||
      !Number.isFinite(askQty)||ask<bid||available<event||
      available-event>p.maxClaimedEventToArrivalSeconds*SEC)
      return fail('PHASE79_INVALID_NATIVE_BID_ASK_DEPTH_OR_SOURCE_CLOCK');
    const d=istDay(event),ses=sessions.get(d);
    if(!ses||event<ses.open||event>ses.close||
      seenSeq.has(JSON.stringify([d,row[2],sequence])))
      return fail('PHASE79_OUTSIDE_DECLARED_SESSION_OR_REPLAYED_SEQUENCE');
    seenSeq.add(JSON.stringify([d,row[2],sequence]));
    const scope=JSON.stringify([d,row[2]]);
    const sequenceRows=sourceSequences.get(scope)??[];
    sequenceRows.push({sequence,event});
    sourceSequences.set(scope,sequenceRows);
    const q={instrument:row[2],sequence,event,available,bid,ask,bidQty,askQty};
    const xs=quotes.get(row[2])??[];xs.push(q);quotes.set(row[2],xs);
  }
  for(const sequenceRows of sourceSequences.values()){
    sequenceRows.sort((a,b)=>a.sequence-b.sequence);
    if(sequenceRows.some((q,i)=>i>0&&
       q.event<sequenceRows[i-1].event))
      return fail('PHASE84_ORIGINAL_SOURCE_SEQUENCE_EVENT_CLOCK_INVERSION',
        'INCOMPLETE_EVIDENCE');
  }
  // Path observations must respect operator-claimed arrival order, NOT
  // re-sort a delayed quote into a hindsight event-time winning path.
  // This claimed clock is still NOT authenticated historical client access.
  for(const qs of quotes.values())qs.sort((a,b)=>
    a.available-b.available||a.event-b.event||a.sequence-b.sequence);
  // One causal source-state lookup per instrument + declared closing session.
  // This replaces the old per-(original decision,contract,session) linear
  // scan of the ENTIRE quote path, which grew explosively on large archives.
  // Choose latest event / sequence BEFORE testing usable BID and lot depth.
  const closingByInstrument=new Map<string,Map<string,Quote>>();
  for(const [instrument,qs] of quotes){
    const byDate=new Map<string,Quote>();
    for(const q of qs){
      const date=istDay(q.event),ses=sessions.get(date)!;
      if(q.event<ses.close-p.closingBidWindowMinutes*MIN||
         q.event>ses.close||q.available>ses.close)continue;
      const prior=byDate.get(date);
      if(!prior||q.event>prior.event||
         (q.event===prior.event&&q.sequence>prior.sequence)||
         (q.event===prior.event&&q.sequence===prior.sequence&&
          q.available>prior.available))
        byDate.set(date,q);
    }
    closingByInstrument.set(instrument,byDate);
  }
  // A source token's lot metadata is immutable across original decision
  // dates (Phase82). Its sorted usable closing-session dates are cached
  // exactly once. Counts then use O(log declared sessions) binary bounds.
  const usableClosingDates=new Map<string,{lot:number;dates:string[]}>();
  const validClosingDates=(instrument:string,lot:number):string[]=>{
    const cached=usableClosingDates.get(instrument);
    if(cached&&cached.lot===lot)return cached.dates;
    const dates=[...(closingByInstrument.get(instrument)??new Map())]
      .filter(([,q])=>q.bid>0&&
        q.bidQty>=p.minBestBidAndAskDepthLots*lot)
      .map(([date])=>date).sort();
    usableClosingDates.set(instrument,{lot,dates});
    return dates;
  };
  const groups=new Map<string,Phase79Cell>();
  const excursionByGroup=new Map<string,ExcursionAccumulator>();
  const allExcursions=emptyExcursion();
  const fixedRows=makeFixedRows(fixedAlerts);
  const horizonSelection=fixedAlerts?.horizonSelection,selectionScenario=fixedAlerts?.costScenarios?.find(s=>s.id===horizonSelection?.costScenarioId);
  const walkForward=fixedAlerts?.walkForward,costStress=fixedAlerts?.costStress;
  const pathStress=fixedAlerts?.pathStress;
  const makePathStress=()=>emptyPathStress(pathStress,fixedRows.map(r=>r.candidate.id));
  const makeStress=()=>emptyStressCases(costStress,fixedAlerts?.costScenarios??[],fixedRows.map(r=>r.candidate.id));
  const walkFolds=(walkForward?.folds??[]).map(fold=>({fold,cells:new Map<string,{horizon:Phase79Horizon;side:Phase79Side;data:ReturnType<typeof emptyWalkForwardCell>;stress:ReturnType<typeof makeStress>;pathStress:ReturnType<typeof makePathStress>}>()}));
  for(const f of walkFolds)for(const horizon of HORIZONS)for(const side of ['CE','PE'] as const)f.cells.set(horizon+'-'+side,{horizon,side,data:emptyWalkForwardCell(fixedRows.map(r=>r.candidate.id)),stress:makeStress(),pathStress:makePathStress()});
  const selectionCells=new Map<string,{horizon:Phase79Horizon;side:Phase79Side;train:ReturnType<typeof emptyCommonCohort>;test:ReturnType<typeof emptyCommonCohort>;stress:ReturnType<typeof makeStress>;pathStress:ReturnType<typeof makePathStress>}>();
  if(horizonSelection)for(const horizon of HORIZONS)for(const side of ['CE','PE'] as const){const ids=fixedRows.map(r=>r.candidate.id);selectionCells.set(horizon+'-'+side,{horizon,side,train:emptyCommonCohort(ids),test:emptyCommonCohort(ids),stress:makeStress(),pathStress:makePathStress()});}
  const regimePolicy=fixedAlerts?.regimePolicy,regimeOverall=emptyRegimeCell();
  const regimeCells=new Map(CLAIMED_REGIMES.map(r=>[r,emptyRegimeCell()]));
  const fixedHorizonCells=new Map<string,FixedHorizonCell>();
  if(fixedAlerts)for(const horizon of HORIZONS)for(const side of ['CE','PE'] as const)
   fixedHorizonCells.set(horizon+'-'+side,{horizon,side,originalEntryPairs:0,purgedOverlapPairs:0,outcomeAfterCutoffPairs:0,trainPairs:0,testPairs:0,trainObservedDates:new Set(),testObservedDates:new Set(),rows:makeFixedRows(fixedAlerts)});
  const chronological=emptyChronological(),chronologicalGroups=new Map<string,ChronologicalAccumulator>();
  const originalPairs=new Set<string>(),decisionDates=new Set<string>();
  // A source instrument token is one immutable option contract across ALL
  // original decisions. Otherwise two tenors/sides/strikes could silently
  // share one BID path and distort giveback, overnight gaps and OOS coverage.
  const contractIdentities=new Map<string,{
    optionType:Phase79Side;expiry:string;strikePrice:number;lotSize:number
  }>();
  let noEntryDecisions=0,total=0,noEntries=0,entries=0;
  let asOf=0,missingAsk=0,giveback=0,gap=0,missingNextOpen=0,
    illiquidBidPairs=0,unmarketableEntryBids=0,wideDecisionSpreads=0,
    staleQuoteObservations=0,censored=0,missingCloses=0,
    weekdayGapPairs=0,weekdayGapObservations=0,
    unresolvedOvernightTransitions=0,firstOpenIlliquidPairs=0;
  const sessionDates=[...sessions.keys()].sort();
  const weekdaySessionDates=sessionDates.filter(isCalendarWeekday);
  const adjacent=new Map<string,string>();
  for(let i=0;i<sessionDates.length-1;i++)
    adjacent.set(sessionDates[i],sessionDates[i+1]);
  // Do not treat the next AVAILABLE date as the next TRADING date if an
  // undeclared weekday lies in between. The missing day could be a holiday,
  // but without official evidence an overnight gap quote is not causal.
  const nextDeclaredSession=(date:string):string|null=>{
    const next=adjacent.get(date);
    return next&&interveningCandidateWeekdays(date,next)===0?next:null;
  };
  const unresolvedArmedFollowingSession=(date:string,expiry:string):boolean=>{
    const eligibleFutureWeekdays=candidateWeekdaysInclusive(date,expiry)-
      Number(isCalendarWeekday(date));
    if(eligibleFutureWeekdays<=0)return false;
    const next=adjacent.get(date);
    return !next||next>expiry||
      interveningCandidateWeekdays(date,next)>0;
  };
  for(const d of catalog.decisions){
    if(!d||!day(d.sessionDate)||decisionDates.has(d.sessionDate)||
      stamp(d.decisionAt)<0||!Number.isFinite(stamp(d.decisionAt))||
      istDay(stamp(d.decisionAt))!==d.sessionDate||
      !sessions.has(d.sessionDate)||
      stamp(d.decisionAt)<sessions.get(d.sessionDate)!.open||
      stamp(d.decisionAt)>sessions.get(d.sessionDate)!.close||
      !['NO_ENTRY','ENTRY_CLAIMED'].includes(d.originalEntryDisposition)||
      !Array.isArray(d.originallyListedContracts)||
      d.originallyListedContracts.length<8||
      d.originallyListedContracts.length>200)
      return fail('PHASE79_ORIGINAL_DECISION_OR_LISTED_UNIVERSE_INVALID');
    decisionDates.add(d.sessionDate);
    if(d.originalEntryDisposition==='NO_ENTRY')noEntryDecisions++;
    const originalHorizonSides=new Set<string>();
    for(const c of d.originallyListedContracts){
      const h=c&&horizon(c.expiry,d.decisionAt);
      if(!c||!day(c.expiry)||!h||!['CE','PE'].includes(c.optionType)||
        typeof c.instrumentKey!=='string'||c.instrumentKey.length>180||
        !/^[A-Za-z0-9][A-Za-z0-9._:/|+-]{3,179}$/.test(c.instrumentKey)||
        !integer(c.lotSize,1,10000)||
        !finite(c.strikePrice,0.01,100000000))
        return fail('PHASE79_OPTION_CONTRACT_LOT_EXPIRY_OR_SIDE_INVALID');
      const prior=contractIdentities.get(c.instrumentKey);
      if(prior&&(prior.expiry!==c.expiry||
         prior.optionType!==c.optionType||
         prior.strikePrice!==c.strikePrice||
         prior.lotSize!==c.lotSize))
        return fail('PHASE82_REUSED_CONTRACT_TOKEN_CONTRADICTS_EXPIRY_SIDE_STRIKE_OR_LOT',
          'INCOMPLETE_EVIDENCE');
      if(!prior)contractIdentities.set(c.instrumentKey,{
        optionType:c.optionType,expiry:c.expiry,strikePrice:c.strikePrice,
        lotSize:c.lotSize});
      originalHorizonSides.add(h+'-'+c.optionType);
      const k=JSON.stringify([d.sessionDate,c.instrumentKey]);
      if(originalPairs.has(k))return fail('PHASE79_DUPLICATED_ORIGINAL_LISTED_PAIR');
      originalPairs.add(k);
      const g=JSON.stringify([d.claimedRegime,h,c.optionType]);
      let cell=groups.get(g);
      if(!cell){
        cell={quotedExcursion:summarizeExcursion(emptyExcursion()),claimedRegime:d.claimedRegime,horizon:h,side:c.optionType,
          originalListedPairs:0,originalNoEntryPairs:0,
          originalEntryClaimedPairs:0,entryClaimedPairsMissingCausalQuotedAsk:0,
          entryClaimedPairsWithClaimedDecisionAsk:0,
          entryClaimedPairsWithUnmarketableDecisionBid:0,
          entryClaimedPairsWithDecisionSpreadAtLeastArmingGain:0,
          entryClaimedPairsWithObservedIlliquidBidUpdate:0,
          entryCandidateStaleLateQuoteObservationsIgnored:0,
          entryClaimedPairsWithUnderTargetQuotedGiveback:0,
          entryClaimedPairsWithFirstNextOpenQuotedGapThroughTrail:0,
          entryClaimedPairsWithUnresolvedOvernightCalendarTransition:0,
          entryClaimedPairsWithFirstBoundedNextOpenIlliquidBid:0,
          entryClaimedPairsMissingBoundedNextOpenAfterNewArmedPeak:0,
          originalPairsCensoredByMissingSessionCloseBid:0,
          missingDeclaredSessionCloseBidObservations:0,
          originalPairsWithPotentialUndeclaredWeekdays:0,
          potentialUndeclaredWeekdayObservations:0,
          entryClaimedPositionsActuallyExecuted:0,
          historicalMarketOriginAuthenticated:false,
          selectedBestContractOrHorizon:false};
        groups.set(g,cell);excursionByGroup.set(g,emptyExcursion());
        if(comparison)chronologicalGroups.set(g,emptyChronological());
      }
      total++;cell.originalListedPairs++;
      const noEntry=d.originalEntryDisposition==='NO_ENTRY';
      if(noEntry){noEntries++;cell.originalNoEntryPairs++;}
      else {entries++;cell.originalEntryClaimedPairs++;}
      const q=(quotes.get(c.instrumentKey)??[]);
      const dec=Date.parse(d.decisionAt);
      // Reconstruct the most recent operator-claimed exchange BOOK STATE
      // available by decision, including illiquid/zero-depth updates.
      // Do NOT cherry-pick an older ask that was superseded by no liquidity.
      const latestDecisionQuote=q.filter(x=>x.event<=dec&&x.available<=dec)
        .sort((a,b)=>b.event-a.event||b.sequence-a.sequence||
          b.available-a.available)[0];
      const entry=latestDecisionQuote&&
        dec-latestDecisionQuote.event<=p.maxDecisionQuoteAgeSeconds*SEC&&
        latestDecisionQuote.ask>0&&
        latestDecisionQuote.askQty>=p.minBestBidAndAskDepthLots*c.lotSize?
        latestDecisionQuote:undefined;
      const cohort=comparison&&!noEntry?classifyPhase79ChronologicalPair(d.sessionDate,c.expiry,comparison.policy):null;
      const cohortAccumulators=cohort?[chronological,chronologicalGroups.get(g)!]:[];
      const fixedCell=fixedHorizonCells.get(h+'-'+c.optionType);
      const selectionCell=selectionCells.get(h+'-'+c.optionType);
      const common=cohort==='TRAIN'?selectionCell?.train:cohort==='TEST'?selectionCell?.test:undefined;
      if(common&&selectionScenario&&!entry)recordCommonPair(common,selectionScenario,null,[],c.lotSize,d.sessionDate);
      const stressTargets=cohort==='TEST'&&selectionCell?[selectionCell.stress]:cohort==='TRAIN'&&walkForward?walkFolds.filter(f=>classifyWalkForwardPair(f.fold,walkForward.embargoCalendarDays,d.sessionDate,c.expiry)==='TEST').map(f=>f.cells.get(h+'-'+c.optionType)!.stress):[];
      const pathTargets=pathStress?(cohort==='TEST'&&selectionCell?[selectionCell.pathStress]:cohort==='TRAIN'&&walkForward?walkFolds.filter(f=>classifyWalkForwardPair(f.fold,walkForward.embargoCalendarDays,d.sessionDate,c.expiry)==='TEST').map(f=>f.cells.get(h+'-'+c.optionType)!.pathStress):[]):[];
      if(!entry&&selectionScenario)for(const target of pathTargets)recordPathStress(target,selectionScenario,null,[],[],c.lotSize);
      if(!entry)for(const target of stressTargets)recordStressPair(target,null,[],c.lotSize,d.sessionDate);
      if(cohort==='TRAIN'&&walkForward&&selectionScenario&&!entry)for(const f of walkFolds)recordWalkForwardPair(f.cells.get(h+'-'+c.optionType)!.data,f.fold,walkForward.embargoCalendarDays,selectionScenario,null,[],c.lotSize,d.sessionDate,c.expiry);
      const regimeTargets=regimePolicy&&cohort?[regimeOverall,regimeCells.get(d.claimedRegime)!]:[];
      const mappedId=regimePolicy?.byRegime[d.claimedRegime]??null;
      for(const a of regimeTargets){if(cohort==='PURGED_OVERLAP')a.purgedOverlapPairs++;else if(cohort==='OUTCOME_AFTER_CUTOFF')a.outcomeAfterCutoffPairs++;}
      if(!entry&&(cohort==='TRAIN'||cohort==='TEST'))for(const a of regimeTargets)recordRegimePair(cohort==='TRAIN'?a.train:a.test,mappedId!==null,null,null);
      if(fixedCell&&cohort){
       fixedCell.originalEntryPairs++;
       if(cohort==='TRAIN')fixedCell.trainPairs++;
       else if(cohort==='TEST')fixedCell.testPairs++;
       else if(cohort==='PURGED_OVERLAP')fixedCell.purgedOverlapPairs++;
       else fixedCell.outcomeAfterCutoffPairs++;
      }
      for(const a of cohortAccumulators){
        if(cohort==='TRAIN')a.trainCount++;else if(cohort==='TEST')a.testCount++;
        else if(cohort==='PURGED_OVERLAP')a.purgedOverlapPairs++;else a.outcomeAfterCutoffPairs++;
      }
      // An original NO_ENTRY is never a purchased option, even with good quotes.
      if(!noEntry){
        if(!entry){missingAsk++;cell.entryClaimedPairsMissingCausalQuotedAsk++;
          if(cohort==='TRAIN'||cohort==='TEST')for(const row of [...fixedRows,...(fixedCell?.rows??[])]){
            recordFixedAlert(cohort==='TRAIN'?row.train:row.test,null);
            if(fixedAlerts?.timing)recordConfirmed(cohort==='TRAIN'?row.confirmedTrain:row.confirmedTest,null);
            if(fixedAlerts?.partialProfit)recordPartialReplay(cohort==='TRAIN'?row.partialTrain:row.partialTest,null);
            for(const cost of row.costs)recordQuoteCost(cohort==='TRAIN'?cost.train:cost.test,cost.scenario,null,null,c.lotSize);
          }
        }
        else {
          asOf++;cell.entryClaimedPairsWithClaimedDecisionAsk++;
          // Entry purchase-side ASK availability is NOT guaranteed
          // immediate sell-side liquidity. Audit the SAME as-of book state
          // without assuming a fill or inventing any BID after decision.
          const noUsableEntryBid=entry.bid<=0||
            entry.bidQty<p.minBestBidAndAskDepthLots*c.lotSize;
          if(noUsableEntryBid){
            unmarketableEntryBids++;
            cell.entryClaimedPairsWithUnmarketableDecisionBid++;
          }
          // The frozen arming threshold is already part of the separately
          // pinned policy. A displayed round-trip spread at least this large
          // is a severe quote-cost warning, NOT a PnL or executable cost.
          if(entry.ask-entry.bid>=p.armingGainPremiumPoints){
            wideDecisionSpreads++;
            cell.entryClaimedPairsWithDecisionSpreadAtLeastArmingGain++;
          }
          // A quote that arrived after the claimed session CLOSE was
          // NOT available to the algorithm during that tradable session,
          // regardless of its exchange-side event timestamp.
          const afterAll=q.filter(x=>x.event>dec&&x.available>dec&&
            istDay(x.event)<=c.expiry&&
            x.available<=sessions.get(istDay(x.event))!.close);
          // Apply every source update in claimed RECEIPT order first.
          // An older event that arrives after a newer event is a stale
          // snapshot: it cannot roll the book BACKWARD to fabricate a
          // +70-to-+20 reversal. A zero-depth/newer quote supersedes
          // the previous usable quote instead of being filtered away.
          const after:Quote[]=[];
          const replayBook:Quote[]=[];
          // First CAUSALLY RECEIVED bounded opening BOOK STATE, including
          // zero-BID and sub-lot updates. Do not cherry-pick a later
          // marketable quote as if it were the FIRST opening quote.
          const firstBoundedOpen=new Map<string,Quote>();
          let latestAppliedEvent=-Infinity,latestAppliedSeq=-Infinity;
          let sawIlliquidBid=false,ignoredStale=0;
          for(const x of afterAll){
            if(x.event<latestAppliedEvent||
               (x.event===latestAppliedEvent&&
                x.sequence<=latestAppliedSeq)){
              ignoredStale++;
              continue;
            }
            latestAppliedEvent=x.event;latestAppliedSeq=x.sequence;
            if(fixedAlerts)replayBook.push(x);
            const openDay=istDay(x.event),session=sessions.get(openDay)!;
            if(!firstBoundedOpen.has(openDay)&&
               x.event>=session.open&&
               x.event<=session.open+p.nextOpenBidWindowMinutes*MIN&&
               x.available<=session.open+p.nextOpenBidWindowMinutes*MIN)
              firstBoundedOpen.set(openDay,x);
            if(x.bid<=0||x.bidQty<p.minBestBidAndAskDepthLots*c.lotSize){
              sawIlliquidBid=true;
              continue;
            }
            after.push(x);
          }
          // Only actual eligible receipt-ordered post-decision marks contribute.
          // Equal weighting by original decision/contract pair; no-entry and
          // missing marks never become zero-return observations.
          if(cohort==='TRAIN'||cohort==='TEST'){
            if(fixedCell&&after.length)(cohort==='TRAIN'?fixedCell.trainObservedDates:fixedCell.testObservedDates).add(d.sessionDate);
            const commonBids:(number|null)[]=[];
            let baselineResponse:ReturnType<typeof replayConfirmedAlert>|null=null,mappedResponse:ReturnType<typeof replayConfirmedAlert>|null=null;
            for(const [index,row] of fixedRows.entries()){
             const depth=p.minBestBidAndAskDepthLots*c.lotSize;
             const result=replayFixedAlert(row.candidate,entry.ask,replayBook,depth);
             const response=fixedAlerts?.timing?replayConfirmedAlert(row.candidate,entry.ask,replayBook,depth,fixedAlerts.timing):null;
             if(common)commonBids.push(response?.responseBidPoints??null);
             if(row.candidate.id===regimePolicy?.baselineCandidateId)baselineResponse=response;
             if(row.candidate.id===mappedId)mappedResponse=response;
             const partial=fixedAlerts?.partialProfit&&fixedAlerts.timing?replayPartialProfit(row.candidate,fixedAlerts.partialProfit,fixedAlerts.timing,entry.ask,entry.askQty,replayBook,depth):null;
             // Reuse identical replay result; cohort summaries never rerun or
             // alter a candidate based on horizon, side or observed outcome.
             for(const target of [row,...(fixedCell?[fixedCell.rows[index]]:[])]){
              recordFixedAlert(cohort==='TRAIN'?target.train:target.test,result);
              if(partial)recordPartialReplay(cohort==='TRAIN'?target.partialTrain:target.partialTest,partial);
              if(response){
               recordConfirmed(cohort==='TRAIN'?target.confirmedTrain:target.confirmedTest,response);
               for(const cost of target.costs)recordQuoteCost(cohort==='TRAIN'?cost.train:cost.test,cost.scenario,entry.ask,response.responseBidPoints,c.lotSize);
              }
             }
            }
            if(common&&selectionScenario)recordCommonPair(common,selectionScenario,entry.ask,commonBids,c.lotSize,d.sessionDate);
            for(const target of stressTargets)recordStressPair(target,entry.ask,commonBids,c.lotSize,d.sessionDate);
            if(pathTargets.length&&pathStress&&selectionScenario&&fixedAlerts?.timing){
             const stressed=commonBids.every(b=>b!==null)?pathStress.scenarios.map(s=>replayPathStress(s,fixedRows.map(r=>r.candidate),entry.ask,replayBook,p.minBestBidAndAskDepthLots*c.lotSize,fixedAlerts.timing!)):[];
             for(const target of pathTargets)recordPathStress(target,selectionScenario,entry.ask,commonBids,stressed,c.lotSize);
            }
            if(cohort==='TRAIN'&&walkForward&&selectionScenario)for(const f of walkFolds)recordWalkForwardPair(f.cells.get(h+'-'+c.optionType)!.data,f.fold,walkForward.embargoCalendarDays,selectionScenario,entry.ask,commonBids,c.lotSize,d.sessionDate,c.expiry);
            for(const a of regimeTargets)recordRegimePair(cohort==='TRAIN'?a.train:a.test,mappedId!==null,baselineResponse,mappedResponse);
          }
          recordExcursion(allExcursions,entry.ask,after,p,d.sessionDate);
          recordExcursion(excursionByGroup.get(g)!,entry.ask,after,p,d.sessionDate);
          for(const a of cohortAccumulators){
            if(cohort==='TRAIN'||cohort==='TEST')recordExcursion(cohort==='TRAIN'?a.train:a.test,entry.ask,after,p,d.sessionDate);
          }
          if(sawIlliquidBid){
            illiquidBidPairs++;
            cell.entryClaimedPairsWithObservedIlliquidBidUpdate++;
          }
          if(ignoredStale){
            staleQuoteObservations+=ignoredStale;
            cell.entryCandidateStaleLateQuoteObservationsIgnored+=ignoredStale;
          }
          let peak=entry.ask, peakSession=d.sessionDate,seenGiveback=false,seenGap=false;
          let unresolvedArmedCalendar=false;
          const newArmedPeakNextOpens=new Set<string>();
          for(const x of after){
            const gain=peak-entry.ask;
            const next=istDay(x.event);
            // Compare the actual FIRST causally observable opening book
            // state only. A zero-BID/sublot first snapshot cannot be
            // overwritten by the second, tradable quote of that morning.
            const ses=sessions.get(next);
            if(!seenGap&&firstBoundedOpen.get(next)===x&&
               next===nextDeclaredSession(peakSession)&&ses&&
               x.event>=ses.open&&x.available>=ses.open&&
               x.event<=ses.open+p.nextOpenBidWindowMinutes*MIN&&
               x.available<=ses.open+p.nextOpenBidWindowMinutes*MIN&&
               gain>=p.armingGainPremiumPoints&&
               x.bid<peak-p.givebackAlertPremiumPoints){
              seenGap=true;
            }
            if(!seenGiveback&&gain>=p.armingGainPremiumPoints&&
               gain<p.targetAlertPremiumPoints&&
               x.bid<=peak-p.givebackAlertPremiumPoints)
              seenGiveback=true;
            if(x.bid>peak){
              peak=x.bid;peakSession=next;
              if(peak-entry.ask>=p.armingGainPremiumPoints){
                // A missing possible trading weekday between this armed
                // peak and the next listed date is not evidence of a safe
                // overnight gap (or a single-session next-open mark).
                if(unresolvedArmedFollowingSession(next,c.expiry))
                  unresolvedArmedCalendar=true;
                const following=nextDeclaredSession(next);
                if(following&&following<=c.expiry)
                  newArmedPeakNextOpens.add(following);
              }
            }
          }
          if(seenGiveback){giveback++;cell.entryClaimedPairsWithUnderTargetQuotedGiveback++;}
          if(seenGap){gap++;cell.entryClaimedPairsWithFirstNextOpenQuotedGapThroughTrail++;}
          if(unresolvedArmedCalendar){
            unresolvedOvernightTransitions++;
            cell.entryClaimedPairsWithUnresolvedOvernightCalendarTransition++;
          }
          // First bounded opening book is a receipt-ordered state, NOT the
          // first conveniently tradable BID after a zero/sublot snapshot.
          // Later liquidity recovery does not erase opening blackout risk.
          let missingBoundedOpen=false,firstOpenIlliquid=false;
          for(const day of newArmedPeakNextOpens){
            const first=firstBoundedOpen.get(day);
            const illiquid=!!first&&
              (first.bid<=0||
               first.bidQty<p.minBestBidAndAskDepthLots*c.lotSize);
            if(illiquid)firstOpenIlliquid=true;
            if(!first||illiquid)missingBoundedOpen=true;
          }
          if(missingBoundedOpen){
            missingNextOpen++;
            cell.entryClaimedPairsMissingBoundedNextOpenAfterNewArmedPeak++;
          }
          if(firstOpenIlliquid){
            firstOpenIlliquidPairs++;
            cell.entryClaimedPairsWithFirstBoundedNextOpenIlliquidBid++;
          }
        }
      }
      // Count every ORIGINAL listed alternative, including NO_ENTRY,
      // against operator-declared sessions, using immutable contract
      // closing-state index. An absent/zero/sublot closing BID is censored.
      // Missing entire unlisted weekdays remain an EXTERNAL calendar blocker.
      const start=lowerDay(sessionDates,d.sessionDate),
        end=upperDay(sessionDates,c.expiry),
        good=validClosingDates(c.instrumentKey,c.lotSize);
      let missed=end-start-
        (upperDay(good,c.expiry)-lowerDay(good,d.sessionDate));
      // No later session can silently extend the original expiry region.
      const latestDeclared=end>start?sessionDates[end-1]:undefined;
      // The original session list can omit intermediate WEEKDAYS and even
      // the final weekday before option expiry. Simply checking the closes
      // of DECLARED sessions cannot detect either omission. Calendar
      // holidays remain possible; mark these as candidate gaps, not proven
      // exchange-open days, pending independent official holiday evidence.
      const expectedWeekdays=candidateWeekdaysInclusive(
        d.sessionDate,c.expiry);
      const includedWeekdays=upperDay(weekdaySessionDates,c.expiry)-
        lowerDay(weekdaySessionDates,d.sessionDate);
      const undeclared=Math.max(0,expectedWeekdays-includedWeekdays);
      if(undeclared>0){
        weekdayGapPairs++;
        weekdayGapObservations+=undeclared;
        cell.originalPairsWithPotentialUndeclaredWeekdays++;
        cell.potentialUndeclaredWeekdayObservations+=undeclared;
      }
      if(!latestDeclared||
         (Date.parse(c.expiry+'T00:00:00Z')-
          Date.parse(latestDeclared+'T00:00:00Z'))/86400000>4)missed++;
      if(missed){censored++;cell.originalPairsCensoredByMissingSessionCloseBid++;
        missingCloses+=missed;
        cell.missingDeclaredSessionCloseBidObservations+=missed;}
    }
    if(HORIZONS.some(h=>!originalHorizonSides.has(h+'-CE')||
       !originalHorizonSides.has(h+'-PE')))
      return fail('PHASE79_ORIGINAL_DECISION_MISSING_HORIZON_OR_SIDE',
        'INCOMPLETE_EVIDENCE');
  }
  // CSV rows not in the original frozen universe must not be quietly
  // treated as if they were this decision catalog's complete source.
  // Expired option tokens also must not be recycled into another contract.
  for(const [instrument,observations] of quotes){
    const expected=contractIdentities.get(instrument);
    if(!expected)
      return fail('PHASE82_NATIVE_L1_ROW_OUTSIDE_FROZEN_LISTED_CONTRACT_UNIVERSE',
        'INCOMPLETE_EVIDENCE');
    if(observations.some(q=>istDay(q.event)>expected.expiry))
      return fail('PHASE82_NATIVE_L1_QUOTE_AFTER_DECLARED_OPTION_EXPIRY',
        'INCOMPLETE_EVIDENCE');
  }
  if(total!==pins.expectedOriginallyListedPairs||
    noEntries!==pins.expectedOriginallyNoEntryPairs||
    noEntryDecisions!==pins.expectedOriginalNoEntryDecisions||
    decisionDates.size!==pins.expectedOriginalDecisionDates||
    HORIZONS.some(h=>![...groups.values()].some(c=>c.horizon===h))||
    entries<1)
    return fail('PHASE79_FROZEN_ALL_LISTED_NO_ENTRY_DENOMINATOR_CHANGED',
      'INCOMPLETE_EVIDENCE');
  const reasons=['ORIGINAL_LISTED_OPTION_DENOMINATOR_PRESERVED',
    'NO_ENTRY_OPTIONS_NOT_PURCHASED',
    'RAW_VENDOR_AVAILABLE_AT_NOT_AUTHENTICATED_CLIENT_RECEIPT',
    'DISPLAYED_QUOTED_BID_IS_NOT_AN_EXECUTABLE_EXIT_OR_STOP_FILL'];
  if(missingAsk>0)reasons.push('ORIGINAL_ENTRY_CLAIMED_PAIRS_LACK_CAUSAL_QUOTED_ASK');
  if(unmarketableEntryBids>0)
    reasons.push('ENTRY_ASK_WITH_NO_SAME_SNAPSHOT_MARKETABLE_BID_EXIT_LIQUIDITY');
  if(wideDecisionSpreads>0)
    reasons.push('ENTRY_QUOTED_BID_ASK_SPREAD_AT_LEAST_FROZEN_ARMING_GAIN');
  if(illiquidBidPairs>0)reasons.push('POST_DECISION_NO_BID_OR_SUBLOT_DEPTH_CENSORS_EXIT_LIQUIDITY');
  if(staleQuoteObservations>0)reasons.push('OUT_OF_ORDER_LATE_STALE_QUOTE_EVENTS_EXCLUDED_FROM_PREMIUM_PATH');
  if(censored>0)reasons.push('MISSING_DECLARED_SESSION_CLOSE_BID_CENSORS_HOLDING_PATH');
  if(weekdayGapPairs>0)
    reasons.push('POTENTIAL_UNDECLARED_WEEKDAY_REQUIRES_OFFICIAL_HOLIDAY_CALENDAR');
  if(unresolvedOvernightTransitions>0)
    reasons.push('ARMED_OVERNIGHT_NEXT_OPEN_UNRESOLVED_BY_POTENTIAL_MISSING_SESSION');
  if(missingNextOpen>0)reasons.push('MISSING_FIRST_BOUNDED_NEXT_OPEN_BID_CENSORS_OVERNIGHT_GAP_INFERENCE');
  if(firstOpenIlliquidPairs>0)
    reasons.push('FIRST_CAUSALLY_OBSERVED_NEXT_OPEN_BID_ZERO_OR_SUBLOT_DEPTH');
  if(input.datasetKind==='SYNTHETIC_FIXTURE')reasons.push('SYNTHETIC_FIXTURE_NOT_REAL_MARKET_TAPE');
  if(allExcursions.observed<allExcursions.entryAskPairs)reasons.push('ENTRY_ASK_WITHOUT_ELIGIBLE_POST_DECISION_BID_EXCURSION_UNAVAILABLE');
  for(const [key,cell] of groups)cell.quotedExcursion=summarizeExcursion(excursionByGroup.get(key)!,cell.originalEntryClaimedPairs);
  const fixedReport:Phase79FixedAlertReport|null=fixedAlerts?{calibrationReadiness:null,candidatesSha256:fixedAlerts.expectedCandidatesSha256,...describeFixedRows(fixedRows,fixedAlerts),
      byHorizonSide:[...fixedHorizonCells.values()].map(cell=>({horizon:cell.horizon,side:cell.side,originalEntryPairs:cell.originalEntryPairs,
       purgedOverlapPairs:cell.purgedOverlapPairs,outcomeAfterCutoffPairs:cell.outcomeAfterCutoffPairs,trainPairs:cell.trainPairs,testPairs:cell.testPairs,
       trainDistinctObservedDates:cell.trainObservedDates.size,testDistinctObservedDates:cell.testObservedDates.size,...describeFixedRows(cell.rows,fixedAlerts)})),
      pathStressValidation:pathStress&&horizonSelection?{policy:{...pathStress,scenarios:pathStress.scenarios.map(s=>({...s}))},policySha256:fixedAlerts.expectedPathStressSha256!,outerTest:[...selectionCells.values()].map(c=>({horizon:c.horizon,side:c.side,...describePathStress(c.train,c.test,c.pathStress,horizonSelection,pathStress)})),innerFolds:walkFolds.map(f=>({foldId:f.fold.id,rows:[...f.cells.values()].map(c=>({horizon:c.horizon,side:c.side,...describePathStress(c.data.train,c.data.test,c.pathStress,horizonSelection,pathStress)}))})),researchOnly:true,executionAuthorized:false}:null,
      costStressValidation:costStress&&horizonSelection?{policy:{...costStress,scenarioIds:[...costStress.scenarioIds]},policySha256:fixedAlerts.expectedCostStressSha256!,outerTest:[...selectionCells.values()].map(c=>({horizon:c.horizon,side:c.side,...describeCostStress(c.train,c.test,c.stress,horizonSelection,costStress)})),innerFolds:walkFolds.map(f=>({foldId:f.fold.id,rows:[...f.cells.values()].map(c=>({horizon:c.horizon,side:c.side,...describeCostStress(c.data.train,c.data.test,c.stress,horizonSelection,costStress)}))})),researchOnly:true,executionAuthorized:false}:null,
      crossFoldRobustness:fixedAlerts.crossFoldRobustness&&horizonSelection?{policy:{...fixedAlerts.crossFoldRobustness},policySha256:fixedAlerts.expectedCrossFoldRobustnessSha256!,rows:[...selectionCells.values()].map(c=>({horizon:c.horizon,side:c.side,...describeCrossFoldRobustness(walkFolds.map(f=>({foldId:f.fold.id,row:describeWalkForwardCell(f.cells.get(c.horizon+'-'+c.side)!.data,horizonSelection)})),fixedAlerts.crossFoldRobustness!)})),researchOnly:true,executionAuthorized:false}:null,
      walkForwardCalibration:walkForward&&horizonSelection?{policy:{embargoCalendarDays:walkForward.embargoCalendarDays,folds:walkForward.folds.map(f=>({...f}))},policySha256:fixedAlerts.expectedWalkForwardSha256!,folds:walkFolds.map(f=>({fold:{...f.fold},rows:[...f.cells.values()].map(c=>({horizon:c.horizon,side:c.side,...describeWalkForwardCell(c.data,horizonSelection)}))})),outerTestExcluded:true,researchOnly:true,executionAuthorized:false}:null,
      horizonTrainingSelection:horizonSelection?{policy:{...horizonSelection},policySha256:fixedAlerts.expectedHorizonSelectionSha256!,rows:[...selectionCells.values()].map(c=>({horizon:c.horizon,side:c.side,...describeHorizonSelection(c.train,c.test,horizonSelection)})),researchOnly:true,executionAuthorized:false}:null,
      regimePolicyComparison:regimePolicy?{policy:{...regimePolicy,byRegime:{...regimePolicy.byRegime}},policySha256:fixedAlerts.expectedRegimePolicySha256!,overall:summarizeRegimeCell(regimeOverall),byClaimedRegime:[...regimeCells].map(([claimedRegime,a])=>({claimedRegime,...summarizeRegimeCell(a)})),claimedRegimesIndependentlyVerified:false,executionAuthorized:false,winner:null}:null,
      cohortComparisonIsNotHorizonRanking:true,winner:null,policyOptimizationAuthorized:false,executionAuthorized:false,alertsAreNotFills:true}:null;
  if(fixedReport&&fixedAlerts?.calibrationReadiness)fixedReport.calibrationReadiness={policy:{...fixedAlerts.calibrationReadiness},policySha256:fixedAlerts.expectedCalibrationReadinessSha256!,...describeCalibrationReadiness(fixedReport,fixedAlerts.calibrationReadiness)};
  return {...blank(),status:missingAsk||censored||missingNextOpen||
      weekdayGapPairs||unresolvedOvernightTransitions||firstOpenIlliquidPairs||
      unmarketableEntryBids||wideDecisionSpreads||
      illiquidBidPairs||staleQuoteObservations||allExcursions.observed<allExcursions.entryAskPairs?
      'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING':
      'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED',
    reasonCodes:reasons,syntheticDataset:input.datasetKind==='SYNTHETIC_FIXTURE',
    originalDecisionDates:decisionDates.size,originalNoEntryDecisions:noEntryDecisions,
    originallyListedPairs:total,originallyNoEntryPairs:noEntries,
    originalEntryClaimedPairs:entries,parsedNativeQuoteRows:raw.length-1,
    claimedAsOfEntryAskPairs:asOf,entryPairsMissingClaimedAsOfAsk:missingAsk,
    entryPairsWithUnmarketableDecisionBid:unmarketableEntryBids,
    entryPairsWithDecisionSpreadAtLeastArmingGain:wideDecisionSpreads,
    entryPairsWithObservedIlliquidBidUpdate:illiquidBidPairs,
    entryCandidateStaleLateQuoteObservationsIgnored:staleQuoteObservations,
    quotedUnderTargetPremiumGivebackPairs:giveback,
    quotedNextOpenGapThroughTrailPairs:gap,
    entryPairsWithUnresolvedOvernightCalendarTransition:unresolvedOvernightTransitions,
    entryPairsWithFirstBoundedNextOpenIlliquidBid:firstOpenIlliquidPairs,
    entryPairsMissingBoundedNextOpenAfterNewArmedPeak:missingNextOpen,
    listedPairsWithMissingDeclaredSessionCloseBid:censored,
    missingDeclaredSessionCloseBidObservations:missingCloses,
    originalPairsWithPotentialUndeclaredWeekdays:weekdayGapPairs,
    potentialUndeclaredWeekdayObservations:weekdayGapObservations,
    quotedExcursion:summarizeExcursion(allExcursions,entries),
    fixedAlertComparison:fixedReport,
    chronologicalComparison:comparison?{policy:{...comparison.policy},policySha256:comparison.expectedPolicySha256,...finishChronological(chronological,comparison.policy),
      cells:[...groups.entries()].map(([key,cell])=>({claimedRegime:cell.claimedRegime,horizon:cell.horizon,side:cell.side,...finishChronological(chronologicalGroups.get(key)!,comparison.policy)})).sort((a,b)=>JSON.stringify([a.claimedRegime,a.horizon,a.side]).localeCompare(JSON.stringify([b.claimedRegime,b.horizon,b.side]))),
      actualUntouchedOosVerified:false,policyOptimizationAuthorized:false,executionAuthorized:false}:null,
    cells:[...groups.values()].sort((a,b)=>
      JSON.stringify([a.claimedRegime,a.horizon,a.side])
        .localeCompare(JSON.stringify([b.claimedRegime,b.horizon,b.side])))
  };
}
