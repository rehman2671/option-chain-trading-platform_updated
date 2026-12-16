/** Offline private holdout runner; no broker calls or server upload. */
import {open,realpath,unlink} from 'node:fs/promises';
import {dirname,basename,isAbsolute,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PHASE79_CONFIG_MAX_BYTES,PHASE79_CSV_MAX_BYTES,PHASE79_EXPORT_MAX_BYTES} from '../src/server/engine/ema15m/phase79DatasetWorkflow.js';
import {PHASE79_HOLDOUT_PLAN_MAX_BYTES,exportPhase79HoldoutEvidence,verifyPhase79HoldoutEvidence} from '../src/server/engine/ema15m/phase79HoldoutEvidenceExport.js';
const SHA=/^[0-9a-f]{64}$/;
function outside(path:string,repo:string){
 if(path===repo||path.startsWith(repo+sep))throw Error('PRIVATE_PATH_INSIDE_CHECKOUT');
 return path;
}
async function readBounded(path:string,max:number){
 const handle=await open(path,'r');
 try{
  const s=await handle.stat();if(!s.isFile()||s.size<1||s.size>max)throw Error('INVALID_PRIVATE_FILE_SIZE');
  const b=Buffer.alloc(s.size+1);let offset=0;
  while(offset<b.length){const {bytesRead}=await handle.read(b,offset,b.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}
  if(offset!==s.size)throw Error('PRIVATE_FILE_CHANGED_DURING_READ');
  return b.subarray(0,offset);
 }finally{await handle.close();}
}
async function run(){
 const [mode,planPath,planPin,calConfig,calCsv,holdConfig,holdCsv,evidencePath,envelopePin,...extra]=process.argv.slice(2);
 if(!['export','verify'].includes(mode)||!SHA.test(planPin??'')||extra.length||
  (mode==='export'&&envelopePin!==undefined)||(mode==='verify'&&!SHA.test(envelopePin??''))||
  ![planPath,calConfig,calCsv,holdConfig,holdCsv,evidencePath].every(p=>typeof p==='string'&&isAbsolute(p)))throw Error('INVALID_ARGUMENTS');
 const repo=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const paths=await Promise.all([planPath,calConfig,calCsv,holdConfig,holdCsv].map(async p=>outside(await realpath(p),repo)));
 if(new Set(paths).size!==paths.length)throw Error('DUPLICATE_SOURCE');
 const [plan,c1,q1,c2,q2]=await Promise.all(paths.map((p,i)=>readBounded(p,[PHASE79_HOLDOUT_PLAN_MAX_BYTES,PHASE79_CONFIG_MAX_BYTES,PHASE79_CSV_MAX_BYTES,PHASE79_CONFIG_MAX_BYTES,PHASE79_CSV_MAX_BYTES][i])));
 if(mode==='verify'){
  const file=outside(await realpath(evidencePath),repo);if(paths.includes(file))throw Error('DUPLICATE_SOURCE');
  const r=verifyPhase79HoldoutEvidence(plan,planPin,c1,q1,c2,q2,await readBounded(file,PHASE79_EXPORT_MAX_BYTES),envelopePin!);
  console.log(JSON.stringify({status:r.status,exactReplayMatched:r.exactReplayMatched,executionAuthorized:false}));
  if(!r.exactReplayMatched)process.exitCode=1;return;
 }
 const parent=outside(await realpath(dirname(resolve(evidencePath))),repo),target=outside(resolve(parent,basename(evidencePath)),repo);
 if(paths.includes(target))throw Error('DUPLICATE_SOURCE');
 const r=exportPhase79HoldoutEvidence(plan,planPin,c1,q1,c2,q2);
 if(!r.evidence||r.json===null){console.log(JSON.stringify({status:r.status,executionAuthorized:false}));process.exitCode=1;return;}
 const handle=await open(target,'wx',0o600);let written=false;
 try{await handle.writeFile(r.json,'utf8');await handle.sync();written=true;}
 finally{try{await handle.close();}finally{if(!written)await unlink(target);}}
 console.log(JSON.stringify({status:r.status,envelopeSha256:r.evidence.envelopeSha256,declaredEngineRevision:r.evidence.manifest.declaredEngineRevision,executionAuthorized:false}));
}
run().catch(()=>{console.error('PHASE79_PRIVATE_HOLDOUT_BLOCKED');process.exitCode=1;});
