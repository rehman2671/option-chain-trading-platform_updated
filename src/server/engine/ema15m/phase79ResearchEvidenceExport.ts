import {auditPhase79OriginalPremiumPathCoverage,hashPhase79Object,type Phase79Input,type Phase79Pins,type Phase79ChronologicalRequest,type Phase79FixedAlertRequest,type Phase79Report} from './adaptivePhase79OriginalPremiumPathCoverage.js';

/** Exact JSON serialization integrity, not a signature, source authentication or timestamp proof. */
const SHA=/^[0-9a-f]{64}$/;
const REV=/^[0-9a-f]{40}$/;
export type ResearchEvidenceManifest={
 schemaVersion:'PHASE79_RESEARCH_EVIDENCE_EXPORT_V1';
 declaredEngineRevision:string;
 datasetKind:Phase79Input['datasetKind'];
 inputPinsSha256:string;
 nativeCsvSha256:string;
 originalCatalogSha256:string;
 declaredSessionsSha256:string;
 basePolicySha256:string;
 chronologicalRequestSha256:string|null;
 fixedAlertRequestSha256:string|null;
 reportSha256:string;
 serialization:'EXACT_JSON_STRINGIFY_UTF8_SHA256';
};
export type ResearchEvidenceExport={manifest:ResearchEvidenceManifest;report:Phase79Report;envelopeSha256:string};
type ExportResult={status:'EXPORTED_DESCRIPTIVE_EVIDENCE';evidence:ResearchEvidenceExport}|{status:'INVALID_OR_INCOMPLETE_EVIDENCE';evidence:null};
export function exportPhase79ResearchEvidence(input:Phase79Input,pins:Phase79Pins,declaredEngineRevision:string,comparison?:Phase79ChronologicalRequest,fixedAlerts?:Phase79FixedAlertRequest):ExportResult{
 if(typeof declaredEngineRevision!=='string'||!REV.test(declaredEngineRevision))return {status:'INVALID_OR_INCOMPLETE_EVIDENCE',evidence:null};
 const report=auditPhase79OriginalPremiumPathCoverage(input,pins,comparison,fixedAlerts);
 if(report.status==='INVALID_EVIDENCE'||report.status==='INCOMPLETE_EVIDENCE')return {status:'INVALID_OR_INCOMPLETE_EVIDENCE',evidence:null};
 // Export only aggregate report and digests, not private native quotes/catalog/session rows.
 const manifest:ResearchEvidenceManifest={schemaVersion:'PHASE79_RESEARCH_EVIDENCE_EXPORT_V1',declaredEngineRevision,datasetKind:input.datasetKind,
  inputPinsSha256:hashPhase79Object(pins),nativeCsvSha256:pins.expectedNativeCsvSha256,originalCatalogSha256:pins.expectedOriginalCatalogSha256,
  declaredSessionsSha256:pins.expectedDeclaredSessionsSha256,basePolicySha256:pins.expectedPolicySha256,
  chronologicalRequestSha256:comparison===undefined?null:hashPhase79Object(comparison),fixedAlertRequestSha256:fixedAlerts===undefined?null:hashPhase79Object(fixedAlerts),
  reportSha256:hashPhase79Object(report),serialization:'EXACT_JSON_STRINGIFY_UTF8_SHA256'};
 return {status:'EXPORTED_DESCRIPTIVE_EVIDENCE',evidence:{manifest,report,envelopeSha256:hashPhase79Object({manifest,report})}};
}
export function verifyPhase79ResearchEvidence(evidence:unknown,expectedEnvelopeSha256:string,expectedEngineRevision:string,input:Phase79Input,pins:Phase79Pins,comparison?:Phase79ChronologicalRequest,fixedAlerts?:Phase79FixedAlertRequest){
 const finish=(status:'INVALID_EXTERNAL_PIN'|'ENVELOPE_INTEGRITY_MISMATCH'|'REPLAY_INPUT_INVALID'|'REPLAY_MISMATCH'|'DESCRIPTIVE_REPLAY_MATCH')=>({status,
  exactReplayMatched:status==='DESCRIPTIVE_REPLAY_MATCH',sourceAuthenticated:false as const,engineRevisionIndependentlyVerified:false as const,
  historicalTimestampVerified:false as const,actualProfitabilityProven:false as const,executionAuthorized:false as const});
 if(typeof expectedEnvelopeSha256!=='string'||!SHA.test(expectedEnvelopeSha256)||typeof expectedEngineRevision!=='string'||!REV.test(expectedEngineRevision))return finish('INVALID_EXTERNAL_PIN');
 try{
  if(!evidence||typeof evidence!=='object'||Object.keys(evidence).length!==3)return finish('ENVELOPE_INTEGRITY_MISMATCH');
  const e=evidence as ResearchEvidenceExport;
  if(!e.manifest||!e.report||e.envelopeSha256!==expectedEnvelopeSha256||e.manifest.declaredEngineRevision!==expectedEngineRevision||
   hashPhase79Object(e.report)!==e.manifest.reportSha256||hashPhase79Object({manifest:e.manifest,report:e.report})!==expectedEnvelopeSha256)return finish('ENVELOPE_INTEGRITY_MISMATCH');
  const replay=exportPhase79ResearchEvidence(input,pins,expectedEngineRevision,comparison,fixedAlerts);
  if(!replay.evidence)return finish('REPLAY_INPUT_INVALID');
  if(replay.evidence.envelopeSha256!==expectedEnvelopeSha256)return finish('REPLAY_MISMATCH');
  return finish('DESCRIPTIVE_REPLAY_MATCH');
 }catch{return finish('ENVELOPE_INTEGRITY_MISMATCH');}
}
