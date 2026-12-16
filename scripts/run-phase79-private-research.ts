/** Local offline runner. All private files must be outside the source checkout. */
import {open,realpath,unlink} from 'node:fs/promises';
import {dirname,basename,isAbsolute,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {executePhase79DatasetWorkflow,replayPhase79DatasetWorkflow,PHASE79_CONFIG_MAX_BYTES,PHASE79_CSV_MAX_BYTES,PHASE79_EXPORT_MAX_BYTES} from '../src/server/engine/ema15m/phase79DatasetWorkflow.js';

const SHA=/^[0-9a-f]{64}$/,REV=/^[0-9a-f]{40}$/;
function outside(path:string,repo:string){
 if(path===repo||path.startsWith(repo+sep))throw Error('PRIVATE_PATH_INSIDE_CHECKOUT');
 return path;
}
async function readBounded(path:string,max:number){
 const handle=await open(path,'r');
 try{
  const s=await handle.stat();
  if(!s.isFile()||s.size<1||s.size>max)throw Error('INVALID_PRIVATE_FILE_SIZE');
  const b=Buffer.alloc(s.size+1);let offset=0;
  while(offset<b.length){const {bytesRead}=await handle.read(b,offset,b.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}
  if(offset!==s.size)throw Error('PRIVATE_FILE_CHANGED_DURING_READ');
  return b.subarray(0,offset);
 }finally{await handle.close();}
}
async function run(){
 const [mode,configPath,csvPath,configPin,revision,evidencePath,envelopePin,...extra]=process.argv.slice(2);
 if(!['export','verify'].includes(mode)||!configPath||!csvPath||!evidencePath||!SHA.test(configPin??'')||!REV.test(revision??'')||extra.length||
  (mode==='export'&&envelopePin!==undefined)||(mode==='verify'&&!SHA.test(envelopePin??''))||
  ![configPath,csvPath,evidencePath].every(isAbsolute))throw Error('INVALID_WORKFLOW_ARGUMENTS');
 const repo=await realpath(fileURLToPath(new URL('../',import.meta.url)));
 const configFile=outside(await realpath(configPath),repo),csvFile=outside(await realpath(csvPath),repo);
 if(configFile===csvFile)throw Error('DUPLICATE_SOURCE_FILE');
 const config=await readBounded(configFile,PHASE79_CONFIG_MAX_BYTES),csv=await readBounded(csvFile,PHASE79_CSV_MAX_BYTES);
 if(mode==='verify'){
  const evidenceFile=outside(await realpath(evidencePath),repo);
  if(evidenceFile===configFile||evidenceFile===csvFile)throw Error('DUPLICATE_SOURCE_FILE');
  const evidence=await readBounded(evidenceFile,PHASE79_EXPORT_MAX_BYTES);
  const r=replayPhase79DatasetWorkflow(config,csv,configPin,revision,evidence,envelopePin!);
  console.log(JSON.stringify({status:r.status,exactReplayMatched:r.exactReplayMatched,executionAuthorized:false}));
  if(!r.exactReplayMatched)process.exitCode=1;
  return;
 }
 const parent=outside(await realpath(dirname(resolve(evidencePath))),repo),target=outside(resolve(parent,basename(evidencePath)),repo);
 if(target===configFile||target===csvFile)throw Error('DUPLICATE_SOURCE_FILE');
 const r=executePhase79DatasetWorkflow(config,csv,configPin,revision);
 if(!r.evidence||r.json===null){console.log(JSON.stringify({status:r.status,executionAuthorized:false}));process.exitCode=1;return;}
 const handle=await open(target,'wx',0o600);
 let written=false;
 try{await handle.writeFile(r.json,'utf8');await handle.sync();written=true;}
 finally{try{await handle.close();}finally{if(!written)await unlink(target);}}
 console.log(JSON.stringify({status:r.status,envelopeSha256:r.evidence.envelopeSha256,declaredEngineRevision:revision,executionAuthorized:false}));
}
run().catch(()=>{console.error('PHASE79_PRIVATE_WORKFLOW_BLOCKED');process.exitCode=1;});
