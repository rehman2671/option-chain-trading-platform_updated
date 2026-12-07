import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal,type NativeConnectionIdentity} from './serverBrokerOwnerBinding.js';
type Provider={getLiveConnectionStatus?:()=>{isConnected:boolean;userId?:string};getBrokerAuthEpoch?:()=>number};
type Failure={status:401|403|503;error:string};
type Success<T>={status:200;value:T};
const failure=(status:Failure['status'],error:string):Failure=>({status,error});
const unauth=()=>failure(401,'Authentication required.');
const unavailable=()=>failure(503,'Broker preparation recovery unavailable.');
const denied=()=>failure(403,'Broker preparation access not established.');
const same=(a:VerifiedPrincipal,b:VerifiedPrincipal|null)=>!!b&&a.userId===b.userId&&a.sessionVersion===b.sessionVersion;
function connection(provider:Provider):NativeConnectionIdentity|null{
 if(typeof provider.getLiveConnectionStatus!=='function'||typeof provider.getBrokerAuthEpoch!=='function')return null;
 const before=provider.getBrokerAuthEpoch(),live=provider.getLiveConnectionStatus(),after=provider.getBrokerAuthEpoch();
 if(!live||live.isConnected!==true||typeof live.userId!=='string'||!Number.isSafeInteger(before)||before<=0||before!==after)return null;
 return {isConnected:true,userId:live.userId,authEpoch:before};
}
/** Request-scoped, read-only local recovery. No native order calls.
 * Check original session and deployment owner binding on both sides of the
 * synchronous journal read; do not expose stale results on session drift. */
export async function readOwnerRecoverySnapshot<T>(deps:{
 principal:()=>VerifiedPrincipal|null;
 loadProvider:()=>Promise<Provider>;
 inspect:(principal:VerifiedPrincipal,connection:NativeConnectionIdentity,now:number)=>T|null;
 mapping:()=>unknown;
 clock:()=>number;
}):Promise<Failure|Success<T>>{
 try{
  const session=deps.principal();
  if(!session)return unauth();
  const original={userId:session.userId,sessionVersion:session.sessionVersion};
  const provider=await deps.loadProvider();
  if(!same(original,deps.principal()))return unauth();
  const initial=connection(provider);
  if(!initial)return unavailable();
  const start=deps.clock();
  const mapping=deps.mapping();
  if(!resolveServerBrokerOwnerBinding(original,original.sessionVersion,initial,mapping,start))return denied();
  if(!same(original,deps.principal()))return unauth();
  const result=deps.inspect({...original},{...initial},start);
  if(!same(original,deps.principal()))return unauth();
  const final=connection(provider),end=deps.clock(),finalMapping=deps.mapping();
  if(!same(original,deps.principal()))return unauth();
  if(!final||final.userId!==initial.userId||final.authEpoch!==initial.authEpoch||
    !Number.isSafeInteger(end)||end<start||end-start>15000||mapping!==finalMapping)return unavailable();
  if(!resolveServerBrokerOwnerBinding(original,original.sessionVersion,final,finalMapping,end))return denied();
  if(result===null)return denied();
  return {status:200,value:result};
 }catch{return unavailable();}
}
