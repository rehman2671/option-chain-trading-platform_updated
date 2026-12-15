/** Browser-safe review of an offline aggregate export. No private dataset upload or replay. */
const SHA=/^[0-9a-f]{64}$/,REV=/^[0-9a-f]{40}$/;
export const MAX_RESEARCH_EVIDENCE_BYTES=5*1024*1024;
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const count=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const oneOf=(x:unknown,values:readonly string[])=>typeof x==='string'&&values.includes(x);
const text=(x:unknown)=>typeof x==='string'&&x.length<=100?x:null;
export type ResearchDashboardRow={horizon:string;side:string;candidateId:string|null;innerStatus:string;outerStatus:string;status:string;jointInnerFolds:number;configuredFolds:number};
export type ResearchDashboardEvidence={revision:string;datasetKind:string;reportStatus:string;originalPairs:number;entryPairs:number;missingAskPairs:number;rows:ResearchDashboardRow[];envelopeSha256:string;json:string};
export async function browserResearchSha256(value:unknown):Promise<string>{
 if(!globalThis.crypto?.subtle)throw Error('Secure-context cryptography unavailable');
 const bytes=new TextEncoder().encode(JSON.stringify(value));
 return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function inspectResearchEvidence(raw:string,expectedHash:string,expectedRevision:string,hash=browserResearchSha256):Promise<ResearchDashboardEvidence>{
 if(!SHA.test(expectedHash)||!REV.test(expectedRevision))throw Error('Separate SHA-256 and revision pins required');
 if(new TextEncoder().encode(raw).byteLength>MAX_RESEARCH_EVIDENCE_BYTES)throw Error('Evidence exceeds 5 MiB');
 const e:unknown=JSON.parse(raw);
 if(!obj(e)||Object.keys(e).length!==3||!obj(e.manifest)||!obj(e.report)||e.envelopeSha256!==expectedHash)throw Error('Invalid evidence envelope');
 const m=e.manifest,r=e.report;
 if(m.schemaVersion!=='PHASE79_RESEARCH_EVIDENCE_EXPORT_V1'||m.serialization!=='EXACT_JSON_STRINGIFY_UTF8_SHA256'||m.declaredEngineRevision!==expectedRevision||
 !oneOf(m.datasetKind,['SYNTHETIC_FIXTURE','UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE'])||
 !['inputPinsSha256','nativeCsvSha256','originalCatalogSha256','declaredSessionsSha256','basePolicySha256','reportSha256'].every(k=>typeof m[k]==='string'&&SHA.test(m[k] as string))||
 !['chronologicalRequestSha256','fixedAlertRequestSha256'].every(k=>m[k]===null||typeof m[k]==='string'&&SHA.test(m[k] as string)))throw Error('Invalid evidence manifest');
 if(await hash(r)!==m.reportSha256||await hash({manifest:m,report:r})!==expectedHash)throw Error('Evidence integrity mismatch');
 if(r.mode!=='OFFLINE_ORIGINAL_OPTION_PREMIUM_PATH_COVERAGE_NOT_EXECUTION'||!oneOf(r.status,['DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING','DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED'])||
 r.executionAuthorized!==false||r.productionSafe!==false||r.nativeOrderInstruction!==null||r.realOutOfSampleOptionReturnOrProfitabilityProven!==false||
 r.syntheticDataset!==(m.datasetKind==='SYNTHETIC_FIXTURE')||!count(r.originallyListedPairs)||!count(r.originalEntryClaimedPairs)||!count(r.entryPairsMissingClaimedAsOfAsk)||
 r.originalEntryClaimedPairs>r.originallyListedPairs||r.entryPairsMissingClaimedAsOfAsk>r.originalEntryClaimedPairs)throw Error('Invalid research-only report');
 const fixed=r.fixedAlertComparison;
 const readiness=obj(fixed)?fixed.calibrationReadiness:null;
 const rows:ResearchDashboardRow[]=[];
 if(readiness!==null&&readiness!==undefined){
  if(!obj(readiness)||readiness.executionAuthorized!==false||readiness.policyPromotionAuthorized!==false||readiness.actualUntouchedOosVerified!==false||
   !Array.isArray(readiness.rows)||readiness.rows.length!==8)throw Error('Invalid calibration report');
  const keys=new Set<string>();
  for(const a of readiness.rows){
   if(!obj(a)||!oneOf(a.horizon,['1W','2W','4W','8W'])||!oneOf(a.side,['CE','PE'])||
    (a.trainingCandidateId!==null&&!text(a.trainingCandidateId))||!count(a.configuredFolds)||a.configuredFolds>8||!count(a.jointInnerFolds)||a.jointInnerFolds>a.configuredFolds||
    !oneOf(a.innerStatus,['INNER_MINIMA_NOT_MET','DESCRIPTIVE_INNER_MINIMA_MET'])||
    !oneOf(a.outerStatus,['OUTER_MINIMA_NOT_MET','DESCRIPTIVE_OUTER_MINIMA_MET'])||
    a.status!==((a.innerStatus==='DESCRIPTIVE_INNER_MINIMA_MET'&&a.outerStatus==='DESCRIPTIVE_OUTER_MINIMA_MET')?'DESCRIPTIVE_RESEARCH_MINIMA_MET':'RESEARCH_MINIMA_NOT_MET'))throw Error('Invalid calibration cohort');
   const key=String(a.horizon)+'-'+String(a.side);if(keys.has(key))throw Error('Duplicate calibration cohort');keys.add(key);
   rows.push({horizon:String(a.horizon),side:String(a.side),candidateId:text(a.trainingCandidateId),innerStatus:String(a.innerStatus),outerStatus:String(a.outerStatus),status:String(a.status),jointInnerFolds:a.jointInnerFolds,configuredFolds:a.configuredFolds});
  }
  if(readiness.cohortsMeetingDescriptiveMinima!==rows.filter(a=>a.status==='DESCRIPTIVE_RESEARCH_MINIMA_MET').length)throw Error('Calibration count mismatch');
 }
 return {revision:expectedRevision,datasetKind:String(m.datasetKind),reportStatus:String(r.status),originalPairs:r.originallyListedPairs,entryPairs:r.originalEntryClaimedPairs,missingAskPairs:r.entryPairsMissingClaimedAsOfAsk,rows,envelopeSha256:expectedHash,json:raw};
}
