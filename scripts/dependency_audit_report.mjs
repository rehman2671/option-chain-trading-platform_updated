/** Read-only lockfile audit. No install, fix, broker calls, or runtime changes. */
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const severities=['info','low','moderate','high','critical'];
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const count=x=>Number.isSafeInteger(x)&&x>=0;
export function parseAuditReport(report,lock,scope){
 if(!['all','production'].includes(scope)||!object(report)||report.error||report.auditReportVersion!==2||
  !object(report.vulnerabilities)||!object(report.metadata?.vulnerabilities)||!object(lock?.packages))throw Error('AUDIT_EVIDENCE_UNAVAILABLE');
 const counts=report.metadata.vulnerabilities;
 if(![...severities,'total'].every(k=>count(counts[k]))||severities.reduce((a,k)=>a+counts[k],0)!==counts.total)throw Error('AUDIT_COUNTS_INVALID');
 const observed=Object.fromEntries(severities.map(k=>[k,0]));
 const packages=Object.entries(report.vulnerabilities).sort(([a],[b])=>a.localeCompare(b)).map(([name,v])=>{
  if(!object(v)||v.name!==name||!severities.includes(v.severity)||typeof v.isDirect!=='boolean'||typeof v.range!=='string'||
   !Array.isArray(v.nodes)||v.nodes.length===0||!Array.isArray(v.via))throw Error('AUDIT_PACKAGE_INVALID');
  observed[v.severity]++;
  const nodes=v.nodes.map(path=>{
   const entry=lock.packages[path];
   if(typeof path!=='string'||!object(entry)||typeof entry.version!=='string')throw Error('AUDIT_LOCKFILE_NODE_MISSING');
   return {path,version:entry.version,devOnly:entry.dev===true};
  });
  const via=v.via.map(item=>{
   if(typeof item==='string')return {dependency:item};
   if(!object(item)||typeof item.title!=='string'||typeof item.url!=='string'||typeof item.range!=='string')throw Error('AUDIT_ADVISORY_INVALID');
   return {title:item.title,url:item.url,range:item.range};
  });
  const fix=v.fixAvailable;
  if(typeof fix!=='boolean'&&(!object(fix)||typeof fix.name!=='string'||typeof fix.version!=='string'||typeof fix.isSemVerMajor!=='boolean'))throw Error('AUDIT_FIX_STATUS_INVALID');
  return {name,severity:v.severity,direct:v.isDirect,range:v.range,nodes,via,fixAvailable:fix};
 });
 if(severities.some(k=>observed[k]!==counts[k])||packages.length!==counts.total)throw Error('AUDIT_PACKAGE_COUNT_MISMATCH');
 return {scope,counts:Object.fromEntries([...severities,'total'].map(k=>[k,counts[k]])),packages};
}
function run(scope,lock){
 const args=['audit','--package-lock-only','--ignore-scripts','--json','--audit-level=low',...(scope==='production'?['--omit=dev']:[])];
 const result=spawnSync('npm',args,{encoding:'utf8',timeout:180000,maxBuffer:16*1024*1024});
 if(result.error||result.signal||![0,1].includes(result.status))throw Error('NPM_AUDIT_COMMAND_UNAVAILABLE');
 let report;
 try{report=JSON.parse(result.stdout);}catch{throw Error('NPM_AUDIT_JSON_UNAVAILABLE');}
 const parsed=parseAuditReport(report,lock,scope);
 if(result.status===0&&parsed.counts.total!==0)throw Error('NPM_AUDIT_EXIT_MISMATCH');
 if(result.status===1&&parsed.counts.total===0)throw Error('NPM_AUDIT_EXIT_MISMATCH');
 return parsed;
}
export function main(){
 const lock=JSON.parse(readFileSync('package-lock.json','utf8'));
 const all=run('all',lock),production=run('production',lock);
 for(const report of [all,production]){
  console.log('Audit scope and counts: '+JSON.stringify({scope:report.scope,counts:report.counts}));
  for(const pkg of report.packages)console.log('Audit package: '+JSON.stringify({scope:report.scope,...pkg}));
 }
 // This is a separate dependency evidence check, not a trading release gate.
 // Keep high/critical findings visible as failed security checks.
 if(all.counts.high+all.counts.critical+production.counts.high+production.counts.critical>0){
  console.error('High or critical dependency findings remain. Review advisory paths and compatible fixes.');
  return 1;
 }
 return 0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{process.exitCode=main();}catch(error){console.error('Dependency audit unavailable: '+String(error.message));process.exitCode=2;}
}
