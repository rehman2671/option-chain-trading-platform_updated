import type Database from 'better-sqlite3';
import {validStoredIntentState} from './durableOrderIntentLedger.js';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const nonnegative=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const limit=500;
type Issue='RESERVATION_MISSING'|'INTENT_MISSING'|'INVALID_INTENT'|'INVALID_RESERVATION'|'CANDIDATE_MISMATCH'|'CANDIDATE_MISSING';
type Item={intentId:string;issues:Issue[]};
type Intent=Parameters<typeof validStoredIntentState>[0]&{intent_id:string;owner_id:string;instrument_key:string;product:string;side:string;tag:string};
type Reservation={intent_id:string;owner_id:string;amount_paise:number;state:string;created_at:number};
type Candidate={intent_id:string;owner_id:string;instrument_key:string;product:string;quantity:number;tag:string;expiry:string;underlying:string;option_type:string;strike:number;reserved_paise:number;observed_at:number;auth_epoch:number;session_version:number;policy_hash:string;policy_version:string;lot_size:number;tick_paise:number;limit_paise:number;fee_paise:number};
const civilDate=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const contractFields=(c:Candidate)=>civilDate(c.expiry)&&['NIFTY','BANKNIFTY','SENSEX'].includes(c.underlying)&&
 ['CE','PE'].includes(c.option_type)&&typeof c.strike==='number'&&Number.isFinite(c.strike)&&c.strike>0&&
 typeof c.instrument_key==='string'&&c.instrument_key.startsWith(c.underlying==='SENSEX'?'BSE_FO|':'NSE_FO|');
const base={orderAuthorized:false as const,retryAuthorized:false as const,capitalReleaseAuthorized:false as const,accountFlatCertified:false as const};
type Result=typeof base&{status:'EMPTY'|'LOCAL_JOURNALS_CONSISTENT'|'REVIEW_REQUIRED'|'UNKNOWN';items:Item[];reservedPaise:number|null};
/** Cross-journal local audit only. One owner per configured broker account.
 * A consistent journal is NOT proof of exchange positions, dispatch or release. */
export function inspectExecutionJournalIntegrity(db:Database.Database,account:string,owner:string,now:number):Result{
 const unknown=():Result=>({...base,status:'UNKNOWN',items:[],reservedPaise:null});
 if(!id(account)||!id(owner)||owner==='GLOBAL'||!positive(now))return unknown();
 try{return db.transaction(():Result=>{
  const load=(table:'execution_intent_v1'|'capital_reservation_v1'|'candidate_preparation_v1')=>db.prepare('SELECT * FROM '+table+' WHERE account_scope=? ORDER BY intent_id LIMIT ?').all(account,limit+1);
  const intents=load('execution_intent_v1') as Intent[],reservations=load('capital_reservation_v1') as Reservation[],candidates=load('candidate_preparation_v1') as Candidate[];
  if([intents,reservations,candidates].some(rows=>rows.length>limit||rows.some(r=>!id(r.intent_id)||r.owner_id!==owner)))return unknown();
  const im=new Map(intents.map(r=>[r.intent_id,r])),rm=new Map(reservations.map(r=>[r.intent_id,r])),cm=new Map(candidates.map(r=>[r.intent_id,r]));
  const ids=[...new Set([...im.keys(),...rm.keys(),...cm.keys()])].sort();
  if(ids.length>limit)return unknown();
  let total=0n;
  const items:Item[]=ids.map(intentId=>{
   const i=im.get(intentId),r=rm.get(intentId),c=cm.get(intentId);
   const issues:Issue[]=[];
   if(!i)issues.push('INTENT_MISSING');
   else if(!validStoredIntentState(i,now)||! /^(NSE_FO|BSE_FO)\|[0-9]+$/.test(i.instrument_key)||
     !['I','D'].includes(i.product)||!['BUY','SELL'].includes(i.side)||! /^[A-Za-z0-9_-]{1,40}$/.test(i.tag))issues.push('INVALID_INTENT');
   if(!r)issues.push('RESERVATION_MISSING');
   else if(!positive(r.amount_paise)||!positive(r.created_at)||r.created_at>now||!['HELD','UNKNOWN'].includes(r.state)||
     (i&&i.observed_at<r.created_at)||(i&&i.state!=='CLAIMED_UNRESOLVED'&&r.state!=='UNKNOWN'))issues.push('INVALID_RESERVATION');
   else total+=BigInt(r.amount_paise);
   if(!c)issues.push('CANDIDATE_MISSING');
   else if(!i||!r||c.instrument_key!==i.instrument_key||c.product!==i.product||c.quantity!==i.quantity||c.tag!==i.tag||i.side!=='BUY'||
      c.reserved_paise!==r.amount_paise||!positive(c.observed_at)||c.observed_at>r.created_at||
      !contractFields(c)||!positive(c.auth_epoch)||!nonnegative(c.session_version)||!id(c.policy_version)||
      ! /^[a-f0-9]{64}$/.test(c.policy_hash)||!positive(c.lot_size)||!positive(c.tick_paise)||!positive(c.limit_paise)||!nonnegative(c.fee_paise)||
      !positive(c.quantity)||c.quantity%c.lot_size!==0||c.limit_paise%c.tick_paise!==0||
      !positive(c.reserved_paise)||BigInt(c.limit_paise)*BigInt(c.quantity)+BigInt(c.fee_paise)>BigInt(c.reserved_paise))issues.push('CANDIDATE_MISMATCH');
   return {intentId,issues};
  });
  if(total>BigInt(Number.MAX_SAFE_INTEGER))return unknown();
  const invalid=items.some(i=>i.issues.length>0);
  return {...base,status:invalid?'REVIEW_REQUIRED':items.length?'LOCAL_JOURNALS_CONSISTENT':'EMPTY',items,reservedPaise:invalid?null:Number(total)};
 })();}catch{return unknown();}
}
