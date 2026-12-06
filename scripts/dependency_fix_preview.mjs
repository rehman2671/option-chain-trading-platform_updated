/** Deterministic, bounded evidence for an ephemeral npm audit fix candidate. */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
/** Explicitly permitted single direct upgrade; never generalize to arbitrary manifest changes. */
export function validateNodemailerUpgrade(before,after){
 if(!object(before)||!object(after)||!object(before.dependencies)||!object(after.dependencies)||
  before.dependencies.nodemailer!=='^9.0.4'||after.dependencies.nodemailer!=='10.6.4')throw Error('UNEXPECTED_NODEMAILER_UPGRADE');
 const normalized=structuredClone(after);
 normalized.dependencies.nodemailer=before.dependencies.nodemailer;
 if(!isDeepStrictEqual(before,normalized))throw Error('UNEXPECTED_MANIFEST_CHANGE');
}
export function compareLockfiles(before,after,mode='compatible'){
 if(!object(before)||!object(after)||before.lockfileVersion!==3||after.lockfileVersion!==3||
  !object(before.packages)||!object(after.packages))throw Error('LOCKFILE_ROOT_CHANGED');
 if(mode==='nodemailer')validateNodemailerUpgrade(before.packages[''],after.packages['']);
 else if(mode!=='compatible'||!isDeepStrictEqual(before.packages[''],after.packages['']))throw Error('LOCKFILE_ROOT_CHANGED');
 const top=x=>Object.fromEntries(Object.entries(x).filter(([k])=>k!=='packages'));
 if(!isDeepStrictEqual(top(before),top(after)))throw Error('LOCKFILE_METADATA_CHANGED');
 const paths=[...new Set([...Object.keys(before.packages),...Object.keys(after.packages)])].sort();
 if(paths.length>10000)throw Error('LOCKFILE_TOO_LARGE');
 const changes=[];
 for(const path of paths){
  // Root was already validated above, including the narrowly allowed mail upgrade.
  if(path==='')continue;
  const a=before.packages[path],b=after.packages[path];
  if(isDeepStrictEqual(a,b))continue;
  if(!path.startsWith('node_modules/')||path.includes('..')||path.length>1024||
     (a!==undefined&&!object(a))||(b!==undefined&&!object(b)))throw Error('INVALID_LOCKFILE_CHANGE');
  if(b&&(!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(b.version||'')||
   typeof b.resolved!=='string'||!b.resolved.startsWith('https://registry.npmjs.org/')||
   typeof b.integrity!=='string'||!/^sha(?:512|384|256|1)-[A-Za-z0-9+/=]+$/.test(b.integrity)))
   throw Error('UNVERIFIED_CANDIDATE_PACKAGE');
  changes.push({path,before:a?.version??null,after:b?.version??null,entry:b??null});
 }
 if(changes.length>150||JSON.stringify(changes).length>200000)throw Error('CANDIDATE_REQUIRES_MANUAL_REVIEW');
 return changes;
}
export function main(originalPath,candidatePath,mode='compatible'){
 const before=readFileSync(originalPath,'utf8'),after=readFileSync(candidatePath,'utf8');
 const changes=compareLockfiles(JSON.parse(before),JSON.parse(after),mode);
 console.log('Fix preview summary: '+JSON.stringify({originalSha256:hash(before),candidateSha256:hash(after),changedEntries:changes.length}));
 for(const change of changes)console.log('Fix preview entry: '+JSON.stringify(change));
 console.log('Candidate is ephemeral; review full lockfile changes and regression evidence before committing.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{main(process.argv[2],process.argv[3],process.argv[4]);}catch(error){console.error('Fix preview unavailable: '+String(error.message));process.exitCode=2;}
}
