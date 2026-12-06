import type Database from 'better-sqlite3';
import {createHash,createPublicKey,verify,type KeyObject} from 'node:crypto';
import {resolveServerBrokerOwnerBinding,type VerifiedPrincipal,type NativeConnectionIdentity} from './serverBrokerOwnerBinding.js';
import {observeDurableDrawdown,readDurableDrawdown} from './durableDrawdownLedger.js';

/** Proposed internal issuer protocol, not a broker API or a claim of verified NAV.
 * Issuer is responsible for complete account valuation and cash-flow adjustment.
 * Never sign margin, simulated equity, or browser inputs with a local fallback key.
 * No key generation, private-key storage, HTTP intake or live dispatch here. */
export interface SignedEquityObservation{
 accountId:string;ownerId:string;issuerId:string;sequence:number;observedAt:number;
 adjustedEquityPaise:number;basis:'FLOW_ADJUSTED_EQUITY_PAISE_V1';signature:string;
}
type Trust={issuerId:string;key:KeyObject;fingerprint:string};
type Row={account_scope:string;owner_id:string;issuer_id:string;key_fingerprint:string;sequence:number;observed_at:number;equity_paise:number;signature:string;peak_paise:number;halted:number};
type Drawdown={account_scope:string;peak_paise:number;equity_paise:number;observed_at:number;halted:number};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const pos=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const deny=(reason:string)=>({status:'DENIED' as const,reason,orderAuthorized:false as const,capitalReleaseAuthorized:false as const,externalNavIndependentlyVerified:false as const});
const accepted=(status:'RECORDED'|'REPLAY',halted:boolean)=>({status,halted,orderAuthorized:false as const,capitalReleaseAuthorized:false as const,externalNavIndependentlyVerified:false as const});
function trust(raw:unknown,account:string):Trust|null{
 if(typeof raw!=='string'||!raw||raw.length>65536)return null;
 try{
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length<1||rows.length>100)return null;
  const accounts=new Set<string>();let selected:Trust|null=null;
  for(const r of rows){
   if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==3||!id(r.accountId)||!id(r.issuerId)||accounts.has(r.accountId)||
    typeof r.publicKeyPem!=='string'||r.publicKeyPem.length>2048||!r.publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))return null;
   accounts.add(r.accountId);
   const key=createPublicKey(r.publicKeyPem);
   if(key.asymmetricKeyType!=='ed25519')return null;
   const fingerprint=createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
   if(r.accountId===account)selected={issuerId:r.issuerId,key,fingerprint};
  }
  return selected;
 }catch{return null;}
}
export function equityObservationSigningBytes(x:Omit<SignedEquityObservation,'signature'>):Buffer{
 return Buffer.from(JSON.stringify(['equity-observation-v1',x.accountId,x.ownerId,x.issuerId,x.sequence,x.observedAt,x.adjustedEquityPaise,x.basis]),'utf8');
}
function signatureValid(x:SignedEquityObservation,t:Trust):boolean{
 if(!x||!id(x.accountId)||!id(x.ownerId)||x.ownerId==='GLOBAL'||x.issuerId!==t.issuerId||!pos(x.sequence)||!pos(x.observedAt)||
 !Number.isSafeInteger(x.adjustedEquityPaise)||x.basis!=='FLOW_ADJUSTED_EQUITY_PAISE_V1'||
 typeof x.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(x.signature))return false;
 const sig=Buffer.from(x.signature,'base64url');
 return sig.length===64&&sig.toString('base64url')===x.signature&&verify(null,equityObservationSigningBytes(x),t.key,sig);
}
const storedObservation=(r:Row):SignedEquityObservation=>({accountId:r.account_scope,ownerId:r.owner_id,issuerId:r.issuer_id,sequence:r.sequence,
 observedAt:r.observed_at,adjustedEquityPaise:r.equity_paise,basis:'FLOW_ADJUSTED_EQUITY_PAISE_V1',signature:r.signature});
const matchingDrawdown=(r:Row,d:Drawdown|undefined)=>!!d&&d.account_scope===r.account_scope&&d.peak_paise===r.peak_paise&&d.equity_paise===r.equity_paise&&
 d.observed_at===r.observed_at&&d.halted===r.halted&&pos(r.peak_paise)&&r.equity_paise<=r.peak_paise&&[0,1].includes(r.halted)&&
 (r.halted===1||BigInt(r.equity_paise)*100n>BigInt(r.peak_paise)*85n);
/** Synchronous internal adapter. Existing unsigned baselines are not silently
 * adopted. Key changes require a separately reviewed migration. */
export function recordSignedEquityObservation(db:Database.Database,principal:VerifiedPrincipal,connection:NativeConnectionIdentity,x:SignedEquityObservation,now:number){
 try{
  if(!x||!pos(now)||!pos(x.observedAt)||x.observedAt>now||now-x.observedAt>15000||!principal||db.inTransaction)return deny('INVALID_OR_STALE_EQUITY_INPUT');
  return db.transaction(()=>{
   const resolve=()=>{
    const active=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(principal.userId) as {session_version:number}|undefined;
    return resolveServerBrokerOwnerBinding(principal,active?.session_version??null,connection,process.env.BROKER_PREPARATION_OWNER_MAP,now);
   };
   const binding=resolve();
   if(!binding||binding.accountId!==x.accountId||binding.ownerId!==x.ownerId)return deny('EQUITY_OWNER_BINDING_REQUIRED');
   const t=trust(process.env.BROKER_EQUITY_ISSUER_KEYS,binding.accountId);
   if(!t||!signatureValid(x,t))return deny('EQUITY_SIGNATURE_UNVERIFIED');
   db.exec(`CREATE TABLE IF NOT EXISTS signed_equity_checkpoint_v1(
    account_scope TEXT PRIMARY KEY,owner_id TEXT NOT NULL,issuer_id TEXT NOT NULL,key_fingerprint TEXT NOT NULL,
    sequence INTEGER NOT NULL,observed_at INTEGER NOT NULL,equity_paise INTEGER NOT NULL,signature TEXT NOT NULL,
    peak_paise INTEGER NOT NULL,halted INTEGER NOT NULL)`);
   const read=()=>db.prepare('SELECT * FROM signed_equity_checkpoint_v1 WHERE account_scope=?').get(binding.accountId) as Row|undefined;
   const drawdown=()=>db.prepare('SELECT * FROM account_drawdown_v1 WHERE account_scope=?').get(binding.accountId) as Drawdown|undefined;
   const old=read(),d=drawdown();
   if(old){
    if(old.owner_id!==binding.ownerId||old.key_fingerprint!==t.fingerprint||!signatureValid(storedObservation(old),t)||!matchingDrawdown(old,d)||old.observed_at>now)
     return deny('EQUITY_BASELINE_REVIEW_REQUIRED');
    if(x.sequence===old.sequence){
     return JSON.stringify(storedObservation(old))===JSON.stringify({accountId:x.accountId,ownerId:x.ownerId,issuerId:x.issuerId,sequence:x.sequence,
      observedAt:x.observedAt,adjustedEquityPaise:x.adjustedEquityPaise,basis:x.basis,signature:x.signature})?accepted('REPLAY',old.halted===1):deny('EQUITY_SEQUENCE_CONFLICT');
    }
    if(x.sequence!==old.sequence+1||x.observedAt<=old.observed_at)return deny('EQUITY_SEQUENCE_OR_TIME_GAP');
   }else if(d||x.sequence!==1)return deny('EQUITY_BASELINE_REVIEW_REQUIRED');
   const state=observeDurableDrawdown(db,{accountScope:x.accountId,equityPaise:x.adjustedEquityPaise,observedAt:x.observedAt},now);
   if(state.status!=='OBSERVED'||state.peakPaise===null)throw Error('EQUITY_DRAW_DOWN_UNCONFIRMED');
   const row:Row={account_scope:x.accountId,owner_id:x.ownerId,issuer_id:x.issuerId,key_fingerprint:t.fingerprint,sequence:x.sequence,
    observed_at:x.observedAt,equity_paise:x.adjustedEquityPaise,signature:x.signature,peak_paise:state.peakPaise,halted:state.halted?1:0};
   const w=db.prepare(`INSERT INTO signed_equity_checkpoint_v1 VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(account_scope) DO UPDATE SET owner_id=excluded.owner_id,issuer_id=excluded.issuer_id,key_fingerprint=excluded.key_fingerprint,
    sequence=excluded.sequence,observed_at=excluded.observed_at,equity_paise=excluded.equity_paise,signature=excluded.signature,peak_paise=excluded.peak_paise,halted=excluded.halted`)
    .run(...Object.values(row));
   const final=read(),current=resolve(),currentTrust=trust(process.env.BROKER_EQUITY_ISSUER_KEYS,binding.accountId);
   const check=readDurableDrawdown(db,binding.accountId,now);
   if(w.changes!==1||!final||JSON.stringify(final)!==JSON.stringify(row)||!matchingDrawdown(final,drawdown())||
    check.status!=='OBSERVED'||check.halted!==state.halted||!current||current.accountId!==binding.accountId||current.ownerId!==binding.ownerId||
    current.authEpoch!==binding.authEpoch||currentTrust?.fingerprint!==t.fingerprint||currentTrust.issuerId!==t.issuerId)throw Error('SIGNED_EQUITY_READBACK_UNCONFIRMED');
   return accepted('RECORDED',state.halted);
  }).immediate();
 }catch{return deny('SIGNED_EQUITY_STORAGE_UNAVAILABLE');}
}

/** Revalidate the issuer signature, active owner binding and exact paired durable
 * checkpoint at consumption time. The fingerprint is only a local race fence,
 * not independent NAV certification or protection against privileged DB rollback.
 * No writes, automatic reset, order or capital release authority. */
export function fingerprintSignedEquityForPreparation(db:Database.Database,principal:VerifiedPrincipal,
 connection:NativeConnectionIdentity,now:number):string|null{
 try{
  if(!principal||!pos(now))return null;
  return db.transaction(()=>{
   const active=db.prepare('SELECT session_version FROM users WHERE id=? AND is_active=1').get(principal.userId) as {session_version:number}|undefined;
   const binding=resolveServerBrokerOwnerBinding(principal,active?.session_version??null,connection,process.env.BROKER_PREPARATION_OWNER_MAP,now);
   if(!binding)return null;
   const t=trust(process.env.BROKER_EQUITY_ISSUER_KEYS,binding.accountId);
   if(!t)return null;
   const r=db.prepare('SELECT * FROM signed_equity_checkpoint_v1 WHERE account_scope=?').get(binding.accountId) as Row|undefined;
   const d=db.prepare('SELECT * FROM account_drawdown_v1 WHERE account_scope=?').get(binding.accountId) as Drawdown|undefined;
   if(!r||r.owner_id!==binding.ownerId||r.key_fingerprint!==t.fingerprint||!signatureValid(storedObservation(r),t)||
    !matchingDrawdown(r,d)||r.halted!==0)return null;
   const state=readDurableDrawdown(db,binding.accountId,now);
   if(state.status!=='OBSERVED'||state.halted)return null;
   return createHash('sha256').update(JSON.stringify([binding.accountId,binding.ownerId,binding.authEpoch,principal.sessionVersion,
     r.issuer_id,r.key_fingerprint,r.sequence,r.observed_at,r.equity_paise,r.signature,r.peak_paise,r.halted])).digest('hex');
  })();
 }catch{return null;}
}
