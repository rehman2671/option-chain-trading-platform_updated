import type Database from 'better-sqlite3';
import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal,type NativeConnectionIdentity,type BrokerOwnerBinding} from './serverBrokerOwnerBinding.js';
import {readServerPreparationPolicy} from './serverPreparationPolicy.js';
import {validListedOptionRequest,type ListedOptionRequest,type ListedOptionEvidence} from './exactListedOptionEvidence.js';
import type {BrokerEntryIdentity,BoundBrokerEntryEvidence} from './boundBrokerEntryEvidence.js';
import {prepareAuthenticatedCandidate} from './authenticatedCandidateJournal.js';
import {fingerprintOwnerAccountJournal} from './entryPreparationJournal.js';
import {fingerprintSignedEquityForPreparation} from './signedEquityObservation.js';
import {verifySignedGreekBatch,type SignedGreekBatch} from './signedGreekEvidence.js';
import {readNativeCandidateEvidence,writeNativeCandidateEvidence} from './nativeCandidateEvidenceReceipt.js';

export interface NativeCandidatePreparationProvider{
 getLiveConnectionStatus:()=>{isConnected:boolean;userId?:string};
 getBrokerAuthEpoch:()=>number;
 getExactListedOptionEvidence:(request:ListedOptionRequest)=>Promise<ListedOptionEvidence|null>;
 getBoundBrokerEntryEvidence:(expected:BrokerEntryIdentity)=>Promise<BoundBrokerEntryEvidence|null>;
}
export interface NativeCandidatePreparationInput{
 intentId:string;tag:string;instrumentKey:string;quantity:number;product:'I'|'D';
 underlying:ListedOptionRequest['underlying'];optionType:'CE'|'PE';strike:number;expiry:string;
 limitPricePaise:number;
 // INTERNAL issuer-attested marks only; no client or synthetic fallback.
 greekBatch:SignedGreekBatch;
}
type Result=ReturnType<typeof prepareAuthenticatedCandidate>;
const deny=(reason:string):Result=>({status:'DENIED',reason,orderAuthorized:false,capitalReleaseAuthorized:false});
const id=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const clockValid=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<4102444800000;
const fresh=(n:number,start:number,end:number)=>Number.isSafeInteger(n)&&n>=start&&n<=end;
function connection(p:NativeCandidatePreparationProvider):NativeConnectionIdentity{
 const c=p.getLiveConnectionStatus();return {isConnected:c.isConnected,userId:c.userId,authEpoch:p.getBrokerAuthEpoch()};
}
/** Internal coordinator, no HTTP entrypoint. Native reads only; margin calculation
 * is a non-order POST. Original principal, trusted provider and independently
 * sourced normalized Greek marks must come from the server. NAV remains a
 * separate durable prerequisite. No broker dispatch or capital release. */
export async function prepareFromNativeCandidateReads(db:Database.Database,principal:VerifiedPrincipal,
 provider:NativeCandidatePreparationProvider,input:NativeCandidatePreparationInput,clock:()=>number=Date.now):Promise<Result>{
 try{
  const start=clock();
  if(!clockValid(start)||db.inTransaction||!principal||!id(principal.userId)||!input||!id(input.intentId)||
    typeof input.tag!=='string'||!/^[A-Za-z0-9_-]{1,40}$/.test(input.tag)||!Number.isSafeInteger(input.limitPricePaise)||input.limitPricePaise<=0||
    !input.greekBatch||!Array.isArray(input.greekBatch.marks)||input.greekBatch.marks.length>50)return deny('INVALID_NATIVE_PREPARATION_INPUT');
  // Copy only primitive request and mark data before the asynchronous boundary.
  const x={...input,greekBatch:{...input.greekBatch,marks:input.greekBatch.marks.map(m=>({...m}))}};
  const p={...principal};
  const bind=(now:number)=>{
   const c=connection(provider);
   const row=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(p.userId) as {session_version:number}|undefined;
   const b=resolveServerBrokerOwnerBinding(p,row?.session_version??null,c,process.env.BROKER_PREPARATION_OWNER_MAP,now);
   if(!b)return null;
   const policy=readServerPreparationPolicy(process.env.BROKER_PREPARATION_RISK_POLICY,b.accountId);
   const fingerprint=fingerprintOwnerAccountJournal(db,b.accountId,b.ownerId,now);
   const equity=fingerprintSignedEquityForPreparation(db,p,c,now);
   const receipt=readNativeCandidateEvidence(db,b.accountId,b.ownerId,now);
   return policy&&fingerprint&&equity&&receipt?{c,b,policy,fingerprint,equity,receipt}:null;
  };
  const initial=db.transaction(()=>bind(start))();
  if(!initial)return deny('NATIVE_PREPARATION_BINDING_UNAVAILABLE');
  const identity:BrokerEntryIdentity={accountId:initial.b.accountId,authEpoch:initial.b.authEpoch,instrumentKey:x.instrumentKey,quantity:x.quantity,product:x.product};
  const request:ListedOptionRequest={identity,underlying:x.underlying,optionType:x.optionType,strike:x.strike,expiry:x.expiry};
  if(!validListedOptionRequest(request))return deny('NATIVE_CANDIDATE_IDENTITY_INVALID');
  const verifyGreeks=(b:BrokerOwnerBinding,keys:readonly string[],now:number)=>
   verifySignedGreekBatch(x.greekBatch,b,p.sessionVersion,keys,now,process.env.BROKER_GREEK_ISSUER_KEYS);
  const initialGreek=verifyGreeks(initial.b,x.greekBatch.marks.map(m=>m.instrumentKey),start);
  if(!initialGreek||!initialGreek.marks.some(m=>m.instrumentKey===identity.instrumentKey&&m.underlying===x.underlying))
   return deny('SIGNED_GREEK_EVIDENCE_REQUIRED');
  const same=(current:ReturnType<typeof bind>)=>!!current&&current.b.accountId===initial.b.accountId&&current.b.ownerId===initial.b.ownerId&&
    current.b.authEpoch===initial.b.authEpoch&&JSON.stringify(current.policy)===JSON.stringify(initial.policy)&&current.fingerprint===initial.fingerprint&&current.equity===initial.equity&&JSON.stringify(current.receipt)===JSON.stringify(initial.receipt);
  const [listing,broker]=await Promise.all([
   provider.getExactListedOptionEvidence({...request,identity:{...identity}}),
   provider.getBoundBrokerEntryEvidence({...identity})
  ]);
  const end=clock();
  if(!clockValid(end)||end<start||end-start>15000||!listing||!broker||!fresh(listing.observedAt,start,end)||
    !fresh(broker.observedAt,start,end)||!fresh(broker.receivedAt,start,end)||broker.receivedAt<broker.observedAt||
    listing.orderAuthorized!==false||listing.exchangeTimestampVerified!==false||broker.orderAuthorized!==false||broker.accountCompletenessCertified!==false)
   return deny('NATIVE_PREPARATION_EVIDENCE_UNAVAILABLE');
  const r=listing.request;
  if(!r||r.underlying!==request.underlying||r.optionType!==request.optionType||r.strike!==request.strike||r.expiry!==request.expiry||
     !r.identity||!Object.keys(identity).every(k=>r.identity[k as keyof BrokerEntryIdentity]===identity[k as keyof BrokerEntryIdentity]))
   return deny('NATIVE_LISTING_REQUEST_MISMATCH');
  return db.transaction(()=>{
   const current=bind(end);
   if(!current||!same(current))return deny('NATIVE_PREPARATION_BINDING_CHANGED');
   if(!Array.isArray(broker.reportedOptionPositions)||broker.reportedOptionPositions.length>5000)return deny('SIGNED_GREEK_POSITION_SCOPE_INVALID');
   const positionKeys=[...new Set(broker.reportedOptionPositions.filter(p=>p.netQuantity!==0).map(p=>p.instrumentKey))];
   const keys=[...new Set([...positionKeys,identity.instrumentKey])];
   const greeks=verifyGreeks(current.b,keys,end);
   if(!greeks||greeks.fingerprint!==initialGreek.fingerprint)return deny('SIGNED_GREEK_EVIDENCE_CHANGED_OR_INCOMPLETE');
   const candidateMark=greeks.marks.find(m=>m.instrumentKey===identity.instrumentKey);
   if(!candidateMark||candidateMark.underlying!==x.underlying)return deny('SIGNED_GREEK_CANDIDATE_MISMATCH');
   const currentMarks=greeks.marks.filter(m=>positionKeys.includes(m.instrumentKey));
   const result=prepareAuthenticatedCandidate(db,p,current.c,{intentId:x.intentId,tag:x.tag,listing,
    risk:{broker,expected:identity,sessionEpoch:String(identity.authEpoch),currentMarks,candidateMark,limitPricePaise:x.limitPricePaise}},end);
   if(result.status==='PREPARED'){
    if(current.receipt.status!=='EMPTY')throw Error('NATIVE_EVIDENCE_ALREADY_RECORDED');
    const preparedFingerprint=fingerprintOwnerAccountJournal(db,current.b.accountId,current.b.ownerId,end);
    if(!preparedFingerprint)throw Error('NATIVE_PREPARED_JOURNAL_UNCONFIRMED');
    writeNativeCandidateEvidence(db,current.b.accountId,current.b.ownerId,x.intentId,current.b.authEpoch,p.sessionVersion,initial.equity,initialGreek.fingerprint,end);
    if(fingerprintOwnerAccountJournal(db,current.b.accountId,current.b.ownerId,end)!==preparedFingerprint||
     JSON.stringify(readServerPreparationPolicy(process.env.BROKER_PREPARATION_RISK_POLICY,current.b.accountId))!==JSON.stringify(current.policy))
      throw Error('NATIVE_EVIDENCE_WRITE_CHANGED_PREREQUISITES');
   }else if(result.status==='REPLAY'){
    if(current.receipt.status!=='RECORDED'||current.receipt.row.intent_id!==x.intentId||
     JSON.stringify(readNativeCandidateEvidence(db,current.b.accountId,current.b.ownerId,end))!==JSON.stringify(current.receipt))
      throw Error('NATIVE_EVIDENCE_REPLAY_UNCONFIRMED');
   }
   if(fingerprintSignedEquityForPreparation(db,p,connection(provider),end)!==initial.equity)throw Error('SIGNED_EQUITY_CHANGED_DURING_PREPARATION');
   if(verifyGreeks(current.b,keys,end)?.fingerprint!==initialGreek.fingerprint)throw Error('SIGNED_GREEK_TRUST_CHANGED_DURING_PREPARATION');
   return result;
  }).immediate();
 }catch{return deny('NATIVE_PREPARATION_UNAVAILABLE');}
}
