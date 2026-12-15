import {hashPhase79Object} from './adaptivePhase79OriginalPremiumPathCoverage.js';
import {evaluatePhase79SeparateHoldout,type SeparateHoldoutPlan} from './phase79SeparateHoldout.js';
import {PHASE79_EXPORT_MAX_BYTES} from './phase79DatasetWorkflow.js';

export const PHASE79_HOLDOUT_PLAN_MAX_BYTES=64*1024;
const SHA=/^[0-9a-f]{64}$/;
export type HoldoutEvidenceReport=NonNullable<ReturnType<typeof evaluatePhase79SeparateHoldout>['report']>;
export type HoldoutEvidenceExport={manifest:{schemaVersion:'PHASE79_HOLDOUT_EVIDENCE_V1';serialization:'EXACT_JSON_STRINGIFY_UTF8_SHA256';declaredEngineRevision:string;planSha256:string;reportSha256:string};report:HoldoutEvidenceReport;envelopeSha256:string};
function parse(bytes:Uint8Array,max:number):unknown{
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>max)throw Error('INVALID_BYTES');
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export function exportPhase79HoldoutEvidence(planBytes:Uint8Array,expectedPlanSha256:string,calibrationConfig:Uint8Array,calibrationCsv:Uint8Array,holdoutConfig:Uint8Array,holdoutCsv:Uint8Array):
 {status:string;evidence:HoldoutEvidenceExport|null;json:string|null;executionAuthorized:false}{
 const fail=(status:string)=>({status,evidence:null,json:null,executionAuthorized:false as const});
 try{
  const plan=parse(planBytes,PHASE79_HOLDOUT_PLAN_MAX_BYTES) as SeparateHoldoutPlan;
  const r=evaluatePhase79SeparateHoldout(plan,expectedPlanSha256,calibrationConfig,calibrationCsv,holdoutConfig,holdoutCsv);
  if(!r.report)return fail(r.status);
  const manifest:HoldoutEvidenceExport['manifest']={schemaVersion:'PHASE79_HOLDOUT_EVIDENCE_V1',serialization:'EXACT_JSON_STRINGIFY_UTF8_SHA256',declaredEngineRevision:plan.declaredEngineRevision,planSha256:expectedPlanSha256,reportSha256:hashPhase79Object(r.report)};
  const evidence={manifest,report:r.report,envelopeSha256:hashPhase79Object({manifest,report:r.report})};
  const json=JSON.stringify(evidence);
  if(Buffer.byteLength(json,'utf8')>PHASE79_EXPORT_MAX_BYTES)return fail('HOLDOUT_EXPORT_TOO_LARGE');
  return {status:'EXPORTED_DESCRIPTIVE_HOLDOUT',evidence,json,executionAuthorized:false};
 }catch{return fail('INVALID_HOLDOUT_PLAN_FILE');}
}
export function verifyPhase79HoldoutEvidence(planBytes:Uint8Array,expectedPlanSha256:string,calibrationConfig:Uint8Array,calibrationCsv:Uint8Array,holdoutConfig:Uint8Array,holdoutCsv:Uint8Array,evidenceBytes:Uint8Array,expectedEnvelopeSha256:string){
 const finish=(status:string,matched=false)=>({status,exactReplayMatched:matched,actualUntouchedOosVerified:false as const,sourceAuthenticated:false as const,executionAuthorized:false as const});
 if(typeof expectedEnvelopeSha256!=='string'||!SHA.test(expectedEnvelopeSha256))return finish('INVALID_EXTERNAL_PIN');
 try{
  const e=parse(evidenceBytes,PHASE79_EXPORT_MAX_BYTES) as HoldoutEvidenceExport;
  if(!e||Object.keys(e).length!==3||!e.manifest||!e.report||e.envelopeSha256!==expectedEnvelopeSha256||e.manifest.planSha256!==expectedPlanSha256||
   hashPhase79Object(e.report)!==e.manifest.reportSha256||hashPhase79Object({manifest:e.manifest,report:e.report})!==expectedEnvelopeSha256)return finish('HOLDOUT_ENVELOPE_MISMATCH');
  const r=exportPhase79HoldoutEvidence(planBytes,expectedPlanSha256,calibrationConfig,calibrationCsv,holdoutConfig,holdoutCsv);
  if(!r.evidence)return finish(r.status);
  return r.evidence.envelopeSha256===expectedEnvelopeSha256?finish('DESCRIPTIVE_HOLDOUT_REPLAY_MATCH',true):finish('HOLDOUT_REPLAY_MISMATCH');
 }catch{return finish('INVALID_HOLDOUT_EVIDENCE_FILE');}
}
