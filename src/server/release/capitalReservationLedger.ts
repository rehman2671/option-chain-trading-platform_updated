import type Database from 'better-sqlite3';

/** Isolated SQLite reservation primitive. No broker calls or order authorization.
 * Budget evidence must be authenticated by a future unified gateway. Monetary
 * values use integer paise, account-wide (not separate per user). */
export interface ReservationInput {
  accountScope:string; ownerId:string; intentId:string; amountPaise:number;
  budgetPaise:number; budgetObservedAt:number;
}
type Result={status:'HELD'|'EXISTING_HELD'|'EXISTING_UNKNOWN'|'DENIED';reason:string;orderAuthorized:false};
const identifier=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const money=(v:number)=>Number.isSafeInteger(v)&&v>0;
const denied=(reason:string):Result=>({status:'DENIED',reason,orderAuthorized:false});
const MAX_ACCOUNT_RESERVATIONS=500;
type ReservationRow={owner_id:string;intent_id:string;amount_paise:number;state:'HELD'|'UNKNOWN';created_at:number};
const validRow=(r:ReservationRow)=>identifier(r.owner_id)&&identifier(r.intent_id)&&money(r.amount_paise)&&['HELD','UNKNOWN'].includes(r.state)&&Number.isSafeInteger(r.created_at)&&r.created_at>0;
const rows=(db:Database.Database,scope:string)=>db.prepare('SELECT owner_id,intent_id,amount_paise,state,created_at FROM capital_reservation_v1 WHERE account_scope=? ORDER BY intent_id LIMIT ?').all(scope,MAX_ACCOUNT_RESERVATIONS+1) as ReservationRow[];
const validRows=(r:ReservationRow[])=>r.length<=MAX_ACCOUNT_RESERVATIONS&&r.every(validRow)&&new Set(r.map(x=>x.intent_id)).size===r.length;
const sum=(r:ReservationRow[])=>r.reduce((a,x)=>a+BigInt(x.amount_paise),0n);
function sameRows(a:ReservationRow[],b:ReservationRow[]){
 return a.length===b.length&&a.every((r,i)=>r.owner_id===b[i].owner_id&&r.intent_id===b[i].intent_id&&r.amount_paise===b[i].amount_paise&&r.state===b[i].state&&r.created_at===b[i].created_at);
}
/** Local held and unknown reservations only; never authoritative broker margin. */
export function inspectCapitalReservations(db:Database.Database,scope:string,owner:string,now:number){
 const base={orderAuthorized:false as const,capitalReleaseAuthorized:false as const,brokerMarginPaise:null,retryAuthorized:false as const};
 const unknown=()=>({...base,status:'UNKNOWN' as const,heldPaise:null,unknownPaise:null,totalPaise:null,count:null});
 if(!identifier(scope)||!identifier(owner)||!Number.isSafeInteger(now)||now<=0)return unknown();
 try{return db.transaction(()=>{
  const all=rows(db,scope);
  if(!validRows(all)||all.some(r=>r.created_at>now||r.owner_id!==owner))return unknown();
  const total=sum(all),held=sum(all.filter(r=>r.state==='HELD')),unknownAmount=total-held;
  if(total>BigInt(Number.MAX_SAFE_INTEGER))return unknown();
  return {...base,status:'LOCAL_RESERVATION_EVIDENCE' as const,heldPaise:Number(held),unknownPaise:Number(unknownAmount),totalPaise:Number(total),count:all.length};
 })();}catch{return unknown();}
}
export function initCapitalReservationLedger(db:Database.Database):void{
  db.exec(`CREATE TABLE IF NOT EXISTS capital_reservation_v1 (
    account_scope TEXT NOT NULL, owner_id TEXT NOT NULL, intent_id TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
    state TEXT NOT NULL CHECK(state IN ('HELD','UNKNOWN')),
    created_at INTEGER NOT NULL, PRIMARY KEY(account_scope,intent_id)
  )`);
}
export function reserveCapitalReadOnlyAuthority(db:Database.Database,i:ReservationInput,now:number):Result{
  if(!i||!identifier(i.accountScope)||!identifier(i.ownerId)||!identifier(i.intentId)||
    !money(i.amountPaise)||!money(i.budgetPaise)||!Number.isSafeInteger(now)||
    !Number.isSafeInteger(i.budgetObservedAt)||i.budgetObservedAt<=0||
    i.budgetObservedAt>now||now-i.budgetObservedAt>15000)return denied('INVALID_OR_STALE_BUDGET_INPUT');
  try{
    return db.transaction(():Result=>{
      const before=rows(db,i.accountScope);
      if(!validRows(before)||before.some(r=>r.created_at>now))return denied('RESERVATION_LEDGER_INVALID');
      const previous=before.find(r=>r.intent_id===i.intentId);
      if(previous){
        if(previous.owner_id!==i.ownerId||previous.amount_paise!==i.amountPaise)return denied('INTENT_CONFLICT');
        return {status:previous.state==='HELD'?'EXISTING_HELD':'EXISTING_UNKNOWN',reason:'Existing reservation; never resubmit an order based on replay.',orderAuthorized:false};
      }
      const total=sum(before),budget=BigInt(i.budgetPaise);
      if(before.length>=MAX_ACCOUNT_RESERVATIONS)return denied('RESERVATION_LEDGER_CAPACITY');
      if(total>budget||BigInt(i.amountPaise)>budget-total)return denied('INSUFFICIENT_UNRESERVED_BUDGET');
      const inserted=db.prepare("INSERT INTO capital_reservation_v1(account_scope,owner_id,intent_id,amount_paise,state,created_at) VALUES(?,?,?,?,'HELD',?)").run(i.accountScope,i.ownerId,i.intentId,i.amountPaise,now);
      const after=rows(db,i.accountScope),check=after.find(r=>r.intent_id===i.intentId);
      if(inserted.changes!==1||!validRows(after)||!check||check.owner_id!==i.ownerId||check.amount_paise!==i.amountPaise||check.state!=='HELD'||check.created_at!==now||
         !sameRows(before,after.filter(r=>r.intent_id!==i.intentId)))throw Error('RESERVATION_READBACK_UNCONFIRMED');
      return {status:'HELD',reason:'Reservation persisted; no order permission.',orderAuthorized:false};
    }).immediate();
  }catch{return denied('RESERVATION_STORAGE_UNAVAILABLE');}
}
/** Ambiguous order outcomes keep all capital held. No expiry or unverified release. */
export function markReservationUnknown(db:Database.Database,accountScope:string,ownerId:string,intentId:string):boolean{
  if(!identifier(accountScope)||!identifier(ownerId)||!identifier(intentId))return false;
  try{return db.transaction(()=>{
    const before=rows(db,accountScope);
    if(!validRows(before))return false;
    const target=before.find(r=>r.intent_id===intentId);
    if(!target||target.owner_id!==ownerId)return false;
    const w=db.prepare("UPDATE capital_reservation_v1 SET state='UNKNOWN' WHERE account_scope=? AND owner_id=? AND intent_id=? AND state IN ('HELD','UNKNOWN')").run(accountScope,ownerId,intentId);
    const after=rows(db,accountScope);
    if(w.changes!==1||!validRows(after)||!sameRows(before.map(r=>r.intent_id===intentId?{...r,state:'UNKNOWN'}:r),after))
      throw Error('RESERVATION_RETENTION_UNCONFIRMED');
    return true;
  }).immediate();}catch{return false;}
}
