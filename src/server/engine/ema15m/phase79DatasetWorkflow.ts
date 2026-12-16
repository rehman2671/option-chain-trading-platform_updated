import {createHash} from 'node:crypto';
import type {Phase79Input,Phase79Pins,Phase79ChronologicalRequest,Phase79FixedAlertRequest} from './adaptivePhase79OriginalPremiumPathCoverage.js';
import {exportPhase79ResearchEvidence,verifyPhase79ResearchEvidence,type ResearchEvidenceExport} from './phase79ResearchEvidenceExport.js';

export const PHASE79_CONFIG_MAX_BYTES=16*1024*1024;
export const PHASE79_CSV_MAX_BYTES=50*1024*1024;
export const PHASE79_EXPORT_MAX_BYTES=5*1024*1024;
const SHA=/^[0-9a-f]{64}$/,REV=/^[0-9a-f]{40}$/;
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const sha=(x:Uint8Array)=>createHash('sha256').update(x).digest('hex');
export type Phase79WorkflowConfig={
 schemaVersion:'PHASE79_PRIVATE_RESEARCH_WORKFLOW_V1';
 input:Omit<Phase79Input,'originalNativeL1Csv'>;
 pins:Phase79Pins;
 comparison?:Phase79ChronologicalRequest;
 fixedAlerts?:Phase79FixedAlertRequest;
};
type Loaded={input:Phase79Input;pins:Phase79Pins;comparison?:Phase79ChronologicalRequest;fixedAlerts?:Phase79FixedAlertRequest};
export function loadPhase79PinnedDataset(config:Uint8Array,csv:Uint8Array,expectedConfigSha256:string):Loaded|null{
 if(!(config instanceof Uint8Array)||!(csv instanceof Uint8Array)||!config.length||config.length>PHASE79_CONFIG_MAX_BYTES||!csv.length||csv.length>PHASE79_CSV_MAX_BYTES||
  typeof expectedConfigSha256!=='string'||!SHA.test(expectedConfigSha256)||sha(config)!==expectedConfigSha256)return null;
 try{
  const c:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(config));
  if(!object(c)||c.schemaVersion!=='PHASE79_PRIVATE_RESEARCH_WORKFLOW_V1'||!Object.keys(c).every(k=>['schemaVersion','input','pins','comparison','fixedAlerts'].includes(k))||
   !object(c.input)||!object(c.pins)||Object.hasOwn(c.input,'originalNativeL1Csv')||
   !Object.keys(c.input).every(k=>['schemaVersion','source','datasetKind','originalCatalog','declaredSessions','policy'].includes(k))||
   (Object.hasOwn(c,'comparison')&&!object(c.comparison))||(Object.hasOwn(c,'fixedAlerts')&&!object(c.fixedAlerts)))return null;
  const parsed=c as unknown as Phase79WorkflowConfig;
  if(sha(csv)!==parsed.pins.expectedNativeCsvSha256)return null;
  return {input:{...parsed.input,originalNativeL1Csv:csv},pins:parsed.pins,comparison:parsed.comparison,fixedAlerts:parsed.fixedAlerts};
 }catch{return null;}
}
export function executePhase79DatasetWorkflow(config:Uint8Array,csv:Uint8Array,expectedConfigSha256:string,revision:string):
 {status:'EXPORTED_DESCRIPTIVE_EVIDENCE'|'CONFIG_OR_SOURCE_PIN_INVALID'|'INVALID_OR_INCOMPLETE_EVIDENCE'|'EXPORT_TOO_LARGE';evidence:ResearchEvidenceExport|null;json:string|null;executionAuthorized:false}{
 const blocked=(status:'CONFIG_OR_SOURCE_PIN_INVALID'|'INVALID_OR_INCOMPLETE_EVIDENCE'|'EXPORT_TOO_LARGE')=>({status,evidence:null,json:null,executionAuthorized:false as const});
 const loaded=loadPhase79PinnedDataset(config,csv,expectedConfigSha256);
 if(!loaded||typeof revision!=='string'||!REV.test(revision))return blocked('CONFIG_OR_SOURCE_PIN_INVALID');
 try{
  const r=exportPhase79ResearchEvidence(loaded.input,loaded.pins,revision,loaded.comparison,loaded.fixedAlerts);
  if(!r.evidence)return blocked('INVALID_OR_INCOMPLETE_EVIDENCE');
  const json=JSON.stringify(r.evidence);
  if(Buffer.byteLength(json,'utf8')>PHASE79_EXPORT_MAX_BYTES)return blocked('EXPORT_TOO_LARGE');
  return {status:'EXPORTED_DESCRIPTIVE_EVIDENCE',evidence:r.evidence,json,executionAuthorized:false};
 }catch{return blocked('INVALID_OR_INCOMPLETE_EVIDENCE');}
}
export function replayPhase79DatasetWorkflow(config:Uint8Array,csv:Uint8Array,expectedConfigSha256:string,revision:string,evidenceBytes:Uint8Array,expectedEnvelopeSha256:string){
 const blocked=(status:'CONFIG_OR_SOURCE_PIN_INVALID'|'INVALID_EVIDENCE_FILE')=>({status,exactReplayMatched:false,executionAuthorized:false as const});
 const loaded=loadPhase79PinnedDataset(config,csv,expectedConfigSha256);
 if(!loaded)return blocked('CONFIG_OR_SOURCE_PIN_INVALID');
 if(!(evidenceBytes instanceof Uint8Array)||!evidenceBytes.length||evidenceBytes.length>PHASE79_EXPORT_MAX_BYTES)return blocked('INVALID_EVIDENCE_FILE');
 try{
  const evidence:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(evidenceBytes));
  return verifyPhase79ResearchEvidence(evidence,expectedEnvelopeSha256,revision,loaded.input,loaded.pins,loaded.comparison,loaded.fixedAlerts);
 }catch{return blocked('INVALID_EVIDENCE_FILE');}
}
