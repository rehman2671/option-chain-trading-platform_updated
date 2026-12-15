import {browserResearchSha256,MAX_RESEARCH_EVIDENCE_BYTES} from './researchEvidenceDashboard.js';
const SHA=/^[0-9a-f]{64}$/,REV=/^[0-9a-f]{40}$/;
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const oneOf=(x:unknown,a:readonly string[])=>typeof x==='string'&&a.includes(x);
const flags=['sourceAuthenticated','licenceIndependentlyVerified','actualUntouchedOosVerified','actualProfitabilityProven','executionAuthorized','holdoutReselectionAuthorized'];
export type HoldoutDashboardRow={horizon:string;side:string;candidateId:string|null;originalPairs:number;matchedPairs:number|null;observedDates:number;netPaise:string|null;status:string};
export type HoldoutDashboardEvidence={revision:string;datasetKind:string;planSha256:string;envelopeSha256:string;rows:HoldoutDashboardRow[];json:string};
export async function inspectHoldoutEvidence(raw:string,expectedHash:string,expectedRevision:string,hash=browserResearchSha256):Promise<HoldoutDashboardEvidence>{
 if(!SHA.test(expectedHash)||!REV.test(expectedRevision)||new TextEncoder().encode(raw).byteLength>MAX_RESEARCH_EVIDENCE_BYTES)throw Error('Invalid pins or file size');
 const e:unknown=JSON.parse(raw);
 if(!obj(e)||Object.keys(e).length!==3||!obj(e.manifest)||!obj(e.report)||e.envelopeSha256!==expectedHash)throw Error('Invalid holdout envelope');
 const m=e.manifest,r=e.report;
 if(m.schemaVersion!=='PHASE79_HOLDOUT_EVIDENCE_V1'||m.serialization!=='EXACT_JSON_STRINGIFY_UTF8_SHA256'||m.declaredEngineRevision!==expectedRevision||
  !['planSha256','reportSha256'].every(k=>typeof m[k]==='string'&&SHA.test(m[k] as string))||r.planSha256!==m.planSha256||
  await hash(r)!==m.reportSha256||await hash({manifest:m,report:r})!==expectedHash)throw Error('Holdout integrity mismatch');
 if(!oneOf(r.datasetKind,['SYNTHETIC_FIXTURE','UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE'])||!flags.every(k=>r[k]===false)||r.completeResponseCoverageRequired!==true||r.modeledOutcomesAreNotPortfolioReturns!==true||
  !['calibrationEnvelopeSha256','holdoutEnvelopeSha256','calibrationNativeCsvSha256','holdoutNativeCsvSha256'].every(k=>typeof r[k]==='string'&&SHA.test(r[k] as string))||
  r.calibrationNativeCsvSha256===r.holdoutNativeCsvSha256||!Array.isArray(r.rows)||r.rows.length!==8)throw Error('Invalid holdout report');
 const keys=new Set<string>(),rows:HoldoutDashboardRow[]=[];
 for(const a of r.rows){
  if(!obj(a)||!oneOf(a.horizon,['1W','2W','4W','8W'])||!oneOf(a.side,['CE','PE'])||
   !(a.frozenCandidateId===null||typeof a.frozenCandidateId==='string'&&/^\w{1,40}$/.test(a.frozenCandidateId))||
   !count(a.originalPairs)||!count(a.observedDecisionDates)||a.observedDecisionDates>a.originalPairs||
   !oneOf(a.status,['NO_FROZEN_TRAIN_SHORTLIST','INSUFFICIENT_HOLDOUT_EVIDENCE','DESCRIPTIVE_POSITIVE_HOLDOUT','DESCRIPTIVE_NONPOSITIVE_HOLDOUT']))throw Error('Invalid holdout cohort');
  const key=String(a.horizon)+'-'+String(a.side);if(keys.has(key))throw Error('Duplicate holdout cohort');keys.add(key);
  const c=a.modeledQuoteOutcome;
  let matched:number|null=null,net:string|null=null;
  if(c!==null){
   if(!obj(c)||!count(c.originalPairs)||!count(c.matchedPairs)||c.matchedPairs>c.originalPairs||c.originalPairs>a.originalPairs||c.executionAuthorized!==false||c.actualFillVerified!==false||
    !(c.netPaise===null||typeof c.netPaise==='string'&&/^-?\d{1,40}$/.test(c.netPaise))||(c.matchedPairs===0)!==(c.netPaise===null))throw Error('Invalid modeled quote outcome');
   matched=c.matchedPairs;net=c.netPaise as string|null;
  }
  if((a.frozenCandidateId===null)!==(a.status==='NO_FROZEN_TRAIN_SHORTLIST')||a.frozenCandidateId===null&&c!==null)throw Error('Invalid frozen candidate status');
  if(a.status==='DESCRIPTIVE_POSITIVE_HOLDOUT'||a.status==='DESCRIPTIVE_NONPOSITIVE_HOLDOUT'){
   if(!matched||matched!==a.originalPairs||!a.observedDecisionDates||net===null||(BigInt(net)>0n)!==(a.status==='DESCRIPTIVE_POSITIVE_HOLDOUT'))throw Error('Inconsistent descriptive outcome');
  }
  rows.push({horizon:String(a.horizon),side:String(a.side),candidateId:a.frozenCandidateId as string|null,originalPairs:a.originalPairs,matchedPairs:matched,observedDates:a.observedDecisionDates,netPaise:net,status:String(a.status)});
 }
 return {revision:expectedRevision,datasetKind:String(r.datasetKind),planSha256:String(m.planSha256),envelopeSha256:expectedHash,rows,json:raw};
}
