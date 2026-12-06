import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {initCapitalReservationLedger,reserveCapitalReadOnlyAuthority,markReservationUnknown} from './capitalReservationLedger.js';
import {initDurableOrderIntentLedger,claimDurableIntent,recordIntentEvidence,validStoredIntentState,type DurableIntent} from './durableOrderIntentLedger.js';
import {initDurableDrawdownLedger,readDurableDrawdown} from './durableDrawdownLedger.js';
import {aggregatePortfolioGreekEvidence,type PortfolioGreekInput} from './portfolioGreekEvidence.js';

/** Internal preparation journal only. No broker dispatch or release authority.
 * A future authenticated gateway must supply trusted account binding, current
 * broker capital/Greek observations and candidate-order risk. Never expose
 * this function directly to a client or treat PREPARED as approval to trade. */
export interface PreparationInput {
  intent:DurableIntent;
  accountScope:string; ownerId:string; sessionEpoch:string;
  budget:{accountScope:string;sessionEpoch:string;availablePaise:number;observedAt:number};
  amountPaise:number; portfolio:PortfolioGreekInput;
}
type Result={status:'PREPARED'|'REPLAY'|'RECORDED'|'DENIED';reason:string;orderAuthorized:false;capitalReleaseAuthorized:false};
const result=(status:Result['status'],reason:string):Result=>({status,reason,orderAuthorized:false,capitalReleaseAuthorized:false});
const identifier=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
type Reservation={owner_id:string;amount_paise:number;state:string};
function reservation(db:Database.Database,i:DurableIntent):Reservation|undefined{
  return db.prepare('SELECT owner_id,amount_paise,state FROM capital_reservation_v1 WHERE account_scope=? AND intent_id=?').get(i.accountScope,i.intentId) as Reservation|undefined;
}

const ACCOUNT_JOURNAL_LIMIT=500;
type AccountIntentRow={account_scope:string;owner_id:string;intent_id:string;instrument_key:string;product:string;side:string;quantity:number;tag:string;broker_order_id:string|null;state:string;filled_quantity:number|null;terminal:number;observed_at:number};
type AccountReservationRow={account_scope:string;owner_id:string;intent_id:string;amount_paise:number;state:string;created_at:number};
type AccountSnapshot={intents:AccountIntentRow[];reservations:AccountReservationRow[]};
const validIntentRow=(r:AccountIntentRow,scope:string,now:number)=>r.account_scope===scope&&identifier(r.owner_id)&&identifier(r.intent_id)&&
 typeof r.instrument_key==='string'&&/^(NSE_FO|BSE_FO)\|[0-9]+$/.test(r.instrument_key)&&['I','D'].includes(r.product)&&['BUY','SELL'].includes(r.side)&&
 typeof r.tag==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(r.tag)&&validStoredIntentState(r,now);
const validReservationRow=(r:AccountReservationRow,scope:string,now:number)=>r.account_scope===scope&&identifier(r.owner_id)&&identifier(r.intent_id)&&
 Number.isSafeInteger(r.amount_paise)&&r.amount_paise>0&&['HELD','UNKNOWN'].includes(r.state)&&Number.isSafeInteger(r.created_at)&&r.created_at>0&&r.created_at<=now;
function readAccountSnapshot(db:Database.Database,scope:string,now:number):AccountSnapshot|null{
 const intents=db.prepare('SELECT account_scope,owner_id,intent_id,instrument_key,product,side,quantity,tag,broker_order_id,state,filled_quantity,terminal,observed_at FROM execution_intent_v1 WHERE account_scope=? ORDER BY intent_id LIMIT ?').all(scope,ACCOUNT_JOURNAL_LIMIT+1) as AccountIntentRow[];
 const reservations=db.prepare('SELECT account_scope,owner_id,intent_id,amount_paise,state,created_at FROM capital_reservation_v1 WHERE account_scope=? ORDER BY intent_id LIMIT ?').all(scope,ACCOUNT_JOURNAL_LIMIT+1) as AccountReservationRow[];
 if(intents.length>ACCOUNT_JOURNAL_LIMIT||reservations.length>ACCOUNT_JOURNAL_LIMIT||
 !intents.every(r=>validIntentRow(r,scope,now))||!reservations.every(r=>validReservationRow(r,scope,now))||
 new Set(intents.map(r=>r.intent_id)).size!==intents.length||new Set(intents.map(r=>r.tag)).size!==intents.length||
 new Set(intents.filter(r=>r.broker_order_id!==null).map(r=>r.broker_order_id)).size!==intents.filter(r=>r.broker_order_id!==null).length||
 new Set(reservations.map(r=>r.intent_id)).size!==reservations.length||
 reservations.reduce((a,r)=>a+BigInt(r.amount_paise),0n)>BigInt(Number.MAX_SAFE_INTEGER))return null;
 return {intents,reservations};
}
function pairedAccountSnapshot(s:AccountSnapshot):boolean{
 const byId=new Map(s.reservations.map(r=>[r.intent_id,r]));
 return s.intents.length===s.reservations.length&&s.intents.every(i=>{
  const r=byId.get(i.intent_id);
  return !!r&&r.owner_id===i.owner_id&&r.created_at<=i.observed_at&&
    (i.state==='CLAIMED_UNRESOLVED'||r.state==='UNKNOWN');
 });
}
const sameSnapshot=(a:AccountSnapshot,b:AccountSnapshot)=>JSON.stringify(a)===JSON.stringify(b);
const withoutIntent=(s:AccountSnapshot,id:string):AccountSnapshot=>({intents:s.intents.filter(r=>r.intent_id!==id),reservations:s.reservations.filter(r=>r.intent_id!==id)});
/** Internal account-wide consistency fence; never return other owners' rows
 * or infer actual broker balance, dispatch authority or capital release. */
export function inspectAccountJournalIntegrity(db:Database.Database,scope:string,now:number){
 const flags={orderAuthorized:false as const,capitalReleaseAuthorized:false as const,retryAuthorized:false as const,brokerCapitalVerified:false as const};
 const unknown=()=>({...flags,status:'UNKNOWN' as const});
 if(!identifier(scope)||!Number.isSafeInteger(now)||now<=0)return unknown();
 try{return db.transaction(()=>{
  const s=readAccountSnapshot(db,scope,now);
  if(!s)return unknown();
  return {...flags,status:!pairedAccountSnapshot(s)||s.reservations.some(r=>r.state==='UNKNOWN')?'RECOVERY_REQUIRED' as const:'LOCAL_CONSISTENT' as const};
 })();}catch{return unknown();}
}

/** Internal compare-only fingerprint for a single configured owner's complete
 * paired account journal. UNKNOWN reservations are permitted for review,
 * never release. Do not expose the fingerprint or underlying rows to clients. */
export function fingerprintOwnerAccountJournal(db:Database.Database,scope:string,owner:string,now:number):string|null{
 if(!identifier(scope)||!identifier(owner)||owner==='GLOBAL'||!Number.isSafeInteger(now)||now<=0)return null;
 try{return db.transaction(()=>{
  const snapshot=readAccountSnapshot(db,scope,now);
  if(!snapshot||!pairedAccountSnapshot(snapshot)||snapshot.intents.some(r=>r.owner_id!==owner)||snapshot.reservations.some(r=>r.owner_id!==owner))return null;
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
 })();}catch{return null;}
}

export function initEntryPreparationJournal(db:Database.Database):void{
  db.transaction(()=>{initCapitalReservationLedger(db);initDurableOrderIntentLedger(db);initDurableDrawdownLedger(db);}).immediate();
}
export function prepareEntryJournal(db:Database.Database,x:PreparationInput,now:number):Result{
  if(!x||!x.intent||!x.budget||!identifier(x.accountScope)||!identifier(x.ownerId)||!identifier(x.sessionEpoch)||
    x.intent.accountScope!==x.accountScope||x.intent.ownerId!==x.ownerId||x.budget.accountScope!==x.accountScope||
    x.budget.sessionEpoch!==x.sessionEpoch||x.intent.side!=='BUY'||!Number.isSafeInteger(now)||now<=0)
    return result('DENIED','ACCOUNT_OR_INTENT_BINDING_INVALID');
  try{return db.transaction(()=>{
    // Both ledgers are inside the same outer immediate transaction. A failed
    // child operation rolls back both; an orphan is never silently repaired.
    const original=readAccountSnapshot(db,x.accountScope,now);
    if(!original||!pairedAccountSnapshot(original))throw Error('ACCOUNT_RECOVERY_REQUIRED');
    const before=reservation(db,x.intent);
    const claim=claimDurableIntent(db,x.intent,now);
    if(claim.status==='REPLAY'){
      if(!before||before.owner_id!==x.ownerId||before.amount_paise!==x.amountPaise||!['HELD','UNKNOWN'].includes(before.state))
        throw Error('REPLAY_RESERVATION_CONFLICT');
      return result('REPLAY','Existing intent and reservation; no retry or dispatch');
    }
    if(claim.status!=='CLAIMED'||before)throw Error('INTENT_OR_RESERVATION_CONFLICT');
    // Existing orphan/unknown reservations represent unresolved risk, not
    // merely a reduction in available budget. Prevent new preparations for
    // this broker account until independently reconciled, across all owners.
    const unresolved=db.prepare(`SELECT 1 FROM capital_reservation_v1 r
      LEFT JOIN execution_intent_v1 i ON i.account_scope=r.account_scope AND i.intent_id=r.intent_id AND i.owner_id=r.owner_id
      WHERE r.account_scope=? AND (r.state='UNKNOWN' OR i.intent_id IS NULL)
      UNION ALL
      SELECT 1 FROM execution_intent_v1 i LEFT JOIN capital_reservation_v1 r
        ON i.account_scope=r.account_scope AND i.intent_id=r.intent_id AND i.owner_id=r.owner_id
      WHERE i.account_scope=? AND i.intent_id<>? AND r.intent_id IS NULL LIMIT 1`).get(x.accountScope,x.accountScope,x.intent.intentId);
    if(unresolved)throw Error('ACCOUNT_RECOVERY_REQUIRED');
    const risk=readDurableDrawdown(db,x.accountScope,now);
    if(risk.status!=='OBSERVED'||risk.halted)throw Error('DRAWDOWN_EVIDENCE_BLOCKED');
    const greeks=aggregatePortfolioGreekEvidence(x.portfolio,x.accountScope,x.sessionEpoch,now);
    if(greeks.status!=='COMPLETE_INPUT_AGGREGATE')throw Error('PORTFOLIO_EVIDENCE_BLOCKED');
    // This is completeness validation, NOT a projected portfolio limit check.
    const held=reserveCapitalReadOnlyAuthority(db,{accountScope:x.accountScope,ownerId:x.ownerId,intentId:x.intent.intentId,
      amountPaise:x.amountPaise,budgetPaise:x.budget.availablePaise,budgetObservedAt:x.budget.observedAt},now);
    if(held.status!=='HELD')throw Error('CAPITAL_RESERVATION_DENIED');
    const final=readAccountSnapshot(db,x.accountScope,now);
    const saved=final?.intents.find(r=>r.intent_id===x.intent.intentId);
    const reserve=final?.reservations.find(r=>r.intent_id===x.intent.intentId);
    if(!final||!pairedAccountSnapshot(final)||!sameSnapshot(original,withoutIntent(final,x.intent.intentId))||
       !saved||saved.owner_id!==x.ownerId||saved.instrument_key!==x.intent.instrumentKey||saved.product!==x.intent.product||saved.side!==x.intent.side||saved.quantity!==x.intent.quantity||saved.tag!==x.intent.tag||saved.state!=='CLAIMED_UNRESOLVED'||saved.observed_at!==now||
       !reserve||reserve.amount_paise!==x.amountPaise||reserve.state!=='HELD'||reserve.created_at!==now)throw Error('ACCOUNT_JOURNAL_WRITE_UNCONFIRMED');
    return result('PREPARED','Atomic intent and reservation recorded; no dispatch authority');
  }).immediate();}catch(e){
    const code=e instanceof Error?e.message:'';
    return result('DENIED',['REPLAY_RESERVATION_CONFLICT','INTENT_OR_RESERVATION_CONFLICT','DRAWDOWN_EVIDENCE_BLOCKED',
      'PORTFOLIO_EVIDENCE_BLOCKED','CAPITAL_RESERVATION_DENIED','ACCOUNT_RECOVERY_REQUIRED','ACCOUNT_JOURNAL_WRITE_UNCONFIRMED'].includes(code)?code:'PREPARATION_STORAGE_UNAVAILABLE');
  }
}
/** Reconcile a previously journaled intent and retain all reserved capital.
 * Unknown/contradictory broker evidence cannot authorize retry or release.
 * Even a terminal fill or zero-fill report does not certify account exposure. */
export function recordPreparedEntryEvidence(db:Database.Database,i:DurableIntent,orderId:string,detail:unknown,trades:unknown,now:number):Result{
  if(!i||!identifier(i.accountScope)||!identifier(i.ownerId)||!identifier(i.intentId)||!Number.isSafeInteger(now)||now<=0)return result('DENIED','INVALID_INTENT');
  try{return db.transaction(()=>{
    const original=readAccountSnapshot(db,i.accountScope,now);
    const originalIntent=original?.intents.find(r=>r.intent_id===i.intentId);
    const originalReserve=original?.reservations.find(r=>r.intent_id===i.intentId);
    if(!original||!originalIntent||!originalReserve||originalIntent.owner_id!==i.ownerId||originalReserve.owner_id!==i.ownerId||
       originalReserve.created_at>originalIntent.observed_at||(originalIntent.state!=='CLAIMED_UNRESOLVED'&&originalReserve.state!=='UNKNOWN'))
      throw Error('EVIDENCE_TARGET_UNCONFIRMED');
    const held=reservation(db,i);
    if(!held||held.owner_id!==i.ownerId||!['HELD','UNKNOWN'].includes(held.state))throw Error('RESERVATION_NOT_CONFIRMED');
    const persisted=db.prepare('SELECT owner_id,instrument_key,product,side,quantity,tag FROM execution_intent_v1 WHERE account_scope=? AND intent_id=?').get(i.accountScope,i.intentId) as
      {owner_id:string;instrument_key:string;product:string;side:string;quantity:number;tag:string}|undefined;
    if(!persisted||persisted.owner_id!==i.ownerId||persisted.instrument_key!==i.instrumentKey||persisted.product!==i.product||
       persisted.side!==i.side||persisted.quantity!==i.quantity||persisted.tag!==i.tag)throw Error('INTENT_IDENTITY_UNCONFIRMED');
    const terminalRows=()=>db.prepare('SELECT * FROM execution_terminal_evidence_v1 WHERE account_scope=? ORDER BY intent_id LIMIT 501').all(i.accountScope) as {intent_id:string;owner_id:string}[];
    const terminalBefore=terminalRows();
    if(terminalBefore.length>500||terminalBefore.some(r=>r.owner_id!==i.ownerId))throw Error('TERMINAL_RECEIPT_SCOPE_INVALID');
    const recorded=recordIntentEvidence(db,i,orderId,detail,trades,now);
    const terminalAfter=terminalRows();
    if(terminalAfter.length>500||terminalAfter.some(r=>r.owner_id!==i.ownerId)||
      JSON.stringify(terminalBefore.filter(r=>r.intent_id!==i.intentId))!==JSON.stringify(terminalAfter.filter(r=>r.intent_id!==i.intentId))||
      (recorded.status!=='RECORDED'&&JSON.stringify(terminalBefore)!==JSON.stringify(terminalAfter)))throw Error('TERMINAL_RECEIPT_SCOPE_CHANGED');
    const intermediate=readAccountSnapshot(db,i.accountScope,now);
    const observed=intermediate?.intents.find(r=>r.intent_id===i.intentId);
    if(!intermediate||!observed||!sameSnapshot(withoutIntent(original,i.intentId),withoutIntent(intermediate,i.intentId))||
       JSON.stringify(original.reservations)!==JSON.stringify(intermediate.reservations)||
       observed.owner_id!==originalIntent.owner_id||observed.instrument_key!==originalIntent.instrument_key||
       observed.product!==originalIntent.product||observed.side!==originalIntent.side||observed.quantity!==originalIntent.quantity||observed.tag!==originalIntent.tag||
       (recorded.status==='RECORDED'?(observed.broker_order_id!==orderId||observed.observed_at!==now||observed.state==='CLAIMED_UNRESOLVED'):
         JSON.stringify(observed)!==JSON.stringify(originalIntent)))throw Error('EVIDENCE_READBACK_UNCONFIRMED');
    if(!markReservationUnknown(db,i.accountScope,i.ownerId,i.intentId))throw Error('RESERVATION_RETENTION_UNCONFIRMED');
    const final=readAccountSnapshot(db,i.accountScope,now);
    const expected:AccountSnapshot={intents:intermediate.intents,reservations:original.reservations.map(r=>r.intent_id===i.intentId?{...r,state:'UNKNOWN'}:r)};
    if(!final||!sameSnapshot(final,expected)||JSON.stringify(terminalRows())!==JSON.stringify(terminalAfter))throw Error('EVIDENCE_RETENTION_READBACK_UNCONFIRMED');
    if(recorded.status==='DENIED')return result('DENIED','UNRESOLVED_EVIDENCE_CAPITAL_RETAINED');
    if(recorded.status==='REPLAY')return result('REPLAY','Previously recorded evidence; capital retained');
    return result('RECORDED','Local broker evidence recorded; capital retained pending independent reconciliation');
  }).immediate();}catch{return result('DENIED','EVIDENCE_JOURNAL_UNAVAILABLE');}
}

export interface RecoveryItem {
  intentId:string; intentState:string|null; brokerOrderId:string|null;
  filledQuantity:number|null; reservedPaise:number|null; reservationState:string|null;
  disposition:'RECONCILIATION_REQUIRED'|'TERMINAL_REVIEW_REQUIRED'|'ORPHAN_REVIEW_REQUIRED';
}
type RecoveryResult={status:'REVIEW_REQUIRED'|'EMPTY'|'UNKNOWN';items:RecoveryItem[];orderAuthorized:false;capitalReleaseAuthorized:false};
/** Owner-scoped, bounded, read-only restart recovery. Never implies account flat,
 * retries or release. Account-wide access requires a separate supervisor policy. */
export function inspectPreparedEntries(db:Database.Database,scope:string,ownerId:string,now:number=Date.now()):RecoveryResult{
  const out=(status:RecoveryResult['status'],items:RecoveryItem[]=[]):RecoveryResult=>({status,items,orderAuthorized:false,capitalReleaseAuthorized:false});
  if(!identifier(scope)||!identifier(ownerId)||ownerId==='GLOBAL'||!Number.isSafeInteger(now)||now<=0)return out('UNKNOWN');
  try{return db.transaction(()=>{
    const intents=db.prepare('SELECT account_scope,owner_id,intent_id,instrument_key,product,side,quantity,tag,broker_order_id,state,filled_quantity,terminal,observed_at FROM execution_intent_v1 WHERE account_scope=? AND owner_id=? ORDER BY intent_id LIMIT ?').all(scope,ownerId,ACCOUNT_JOURNAL_LIMIT+1) as AccountIntentRow[];
    const reservations=db.prepare('SELECT account_scope,owner_id,intent_id,amount_paise,state,created_at FROM capital_reservation_v1 WHERE account_scope=? AND owner_id=? ORDER BY intent_id LIMIT ?').all(scope,ownerId,ACCOUNT_JOURNAL_LIMIT+1) as AccountReservationRow[];
    if(intents.length>ACCOUNT_JOURNAL_LIMIT||reservations.length>ACCOUNT_JOURNAL_LIMIT||
       intents.some(r=>r.owner_id!==ownerId||!validIntentRow(r,scope,now))||
       reservations.some(r=>r.owner_id!==ownerId||!validReservationRow(r,scope,now))||
       new Set(intents.map(r=>r.intent_id)).size!==intents.length||
       new Set(intents.map(r=>r.tag)).size!==intents.length||
       new Set(intents.filter(r=>r.broker_order_id!==null).map(r=>r.broker_order_id)).size!==intents.filter(r=>r.broker_order_id!==null).length||
       new Set(reservations.map(r=>r.intent_id)).size!==reservations.length||
       reservations.reduce((a,r)=>a+BigInt(r.amount_paise),0n)>BigInt(Number.MAX_SAFE_INTEGER))return out('UNKNOWN');
    const im=new Map(intents.map(r=>[r.intent_id,r])),rm=new Map(reservations.map(r=>[r.intent_id,r]));
    const ids=[...new Set([...im.keys(),...rm.keys()])].sort();
    if(ids.length>ACCOUNT_JOURNAL_LIMIT)return out('UNKNOWN');
    const items:RecoveryItem[]=[];
    for(const intentId of ids){
      const i=im.get(intentId),r=rm.get(intentId);
      if(i&&r&&(r.created_at>i.observed_at||(i.state!=='CLAIMED_UNRESOLVED'&&r.state!=='UNKNOWN')))return out('UNKNOWN');
      items.push({intentId,intentState:i?.state??null,brokerOrderId:i?.broker_order_id??null,
        filledQuantity:i?.filled_quantity??null,reservedPaise:r?.amount_paise??null,reservationState:r?.state??null,
        disposition:!i||!r?'ORPHAN_REVIEW_REQUIRED':i.terminal===1?'TERMINAL_REVIEW_REQUIRED':'RECONCILIATION_REQUIRED'});
    }
    return out(items.length?'REVIEW_REQUIRED':'EMPTY',items);
  })();}catch{return out('UNKNOWN');}
}
