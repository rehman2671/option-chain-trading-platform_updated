import {createHash,createPublicKey,verify,type KeyObject} from 'node:crypto';
import type {BrokerOwnerBinding} from './serverBrokerOwnerBinding.js';
import type {GreekMark} from './portfolioGreekEvidence.js';

/** Proposed independent issuer protocol, not an Upstox REST conversion.
 * The issuer must independently establish option identity, observation time,
 * normalization and data rights. Authentication is not accuracy certification.
 * No private keys, network fetch, order or capital release authority. */
export interface SignedGreekBatch{
 accountId:string;ownerId:string;authEpoch:number;sessionVersion:number;issuerId:string;
 observedAt:number;convention:'PER_UNIT_PER_POINT_PER_DAY_PER_IV_POINT';
 marks:ReadonlyArray<Pick<GreekMark,'instrumentKey'|'underlying'|'delta'|'gamma'|'theta'|'vega'>>;
 signature:string;
}
export interface VerifiedGreekBatch{
 marks:GreekMark[];fingerprint:string;orderAuthorized:false;capitalReleaseAuthorized:false;
 externalSourceIndependentlyVerified:false;
}
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const key=(v:unknown):v is string=>typeof v==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(v);
const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const clock=(v:unknown):v is number=>safe(v)&&v>=946684800000&&v<4102444800000;
type Trust={issuerId:string;key:KeyObject;fingerprint:string};
function trust(raw:unknown,account:string):Trust|null{
 if(typeof raw!=='string'||!raw||raw.length>65536)return null;
 try{
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length<1||rows.length>100)return null;
  const seen=new Set<string>();let result:Trust|null=null;
  for(const r of rows){
   if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==3||!id(r.accountId)||!id(r.issuerId)||seen.has(r.accountId)||
    typeof r.publicKeyPem!=='string'||r.publicKeyPem.length>2048||!r.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))return null;
   seen.add(r.accountId);
   const k=createPublicKey(r.publicKeyPem);
   if(k.asymmetricKeyType!=='ed25519')return null;
   if(r.accountId===account)result={issuerId:r.issuerId,key:k,fingerprint:createHash('sha256').update(k.export({type:'spki',format:'der'})).digest('hex')};
  }
  return result;
 }catch{return null;}
}
export function greekBatchSigningBytes(x:Omit<SignedGreekBatch,'signature'>):Buffer{
 return Buffer.from(JSON.stringify(['normalized-greek-batch-v1',x.accountId,x.ownerId,x.authEpoch,x.sessionVersion,x.issuerId,x.observedAt,x.convention,
  x.marks.map(m=>[m.instrumentKey,m.underlying,m.delta,m.gamma,m.theta,m.vega])]),'utf8');
}
/** The binding must come from the active server-side owner/session resolver.
 * Exact key coverage is checked against candidate + nonzero broker positions.
 * No use of local request time as an exchange observation timestamp. */
export function verifySignedGreekBatch(x:SignedGreekBatch,binding:BrokerOwnerBinding,sessionVersion:number,
 expectedKeys:readonly string[],now:number,rawTrust:unknown):VerifiedGreekBatch|null{
 try{
  if(!x||!binding||!id(binding.accountId)||!id(binding.ownerId)||binding.ownerId==='GLOBAL'||
   !safe(binding.authEpoch)||binding.authEpoch===0||!safe(sessionVersion)||!clock(now)||
   x.accountId!==binding.accountId||x.ownerId!==binding.ownerId||x.authEpoch!==binding.authEpoch||x.sessionVersion!==sessionVersion||
   !clock(x.observedAt)||x.observedAt>now||now-x.observedAt>15000||
   x.convention!=='PER_UNIT_PER_POINT_PER_DAY_PER_IV_POINT'||
   !Array.isArray(expectedKeys)||expectedKeys.length<1||expectedKeys.length>50||!expectedKeys.every(key)||new Set(expectedKeys).size!==expectedKeys.length||
   !Array.isArray(x.marks)||x.marks.length!==expectedKeys.length||
   typeof x.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(x.signature))return null;
  const t=trust(rawTrust,binding.accountId);
  if(!t||x.issuerId!==t.issuerId)return null;
  const expected=new Set(expectedKeys),seen=new Set<string>(),marks:GreekMark[]=[];
  for(const m of x.marks){
   if(!m||!key(m.instrumentKey)||!expected.has(m.instrumentKey)||seen.has(m.instrumentKey)||
    !['NIFTY','BANKNIFTY','SENSEX'].includes(m.underlying)||
    (m.underlying==='SENSEX'?!m.instrumentKey.startsWith('BSE_FO|'):!m.instrumentKey.startsWith('NSE_FO|'))||
    ![m.delta,m.gamma,m.theta,m.vega].every(Number.isFinite)||Math.abs(m.delta)>1||m.gamma<0||m.vega<0)return null;
   seen.add(m.instrumentKey);
   marks.push({instrumentKey:m.instrumentKey,underlying:m.underlying,delta:m.delta,gamma:m.gamma,theta:m.theta,vega:m.vega,
    observedAt:x.observedAt,sessionEpoch:String(binding.authEpoch),convention:x.convention});
  }
  const sig=Buffer.from(x.signature,'base64url'),bytes=greekBatchSigningBytes(x);
  if(sig.length!==64||sig.toString('base64url')!==x.signature||!verify(null,bytes,t.key,sig))return null;
  return {marks,fingerprint:createHash('sha256').update(JSON.stringify([t.fingerprint,x.signature])).update(bytes).digest('hex'),
   orderAuthorized:false,capitalReleaseAuthorized:false,externalSourceIndependentlyVerified:false};
 }catch{return null;}
}
