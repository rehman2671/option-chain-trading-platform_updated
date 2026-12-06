import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {paperId,paperPremium,paperReason} from './paperManualMutation.js';
import type {PaperPosition} from '../../types.js';
export const PAPER_REVIEW_DELIVERY_LIMIT=20;
type Receipt={owner_id:string;position_id:string;opened_at:string;closed_at:string;symbol:string;strategy_name:string;leg_label:string;entry_price:number;stop_loss:number|null;exit_price:number;pnl:number;reason:string;state:string};
type DeliveryRow=Receipt&{row_id:number};
const bounded=(v:unknown):v is string=>typeof v==='string'&&v.length<=256&&!/[\u0000-\u001f\u007f]/.test(v);
const valid=(r:Receipt)=>paperId(r.owner_id)&&r.owner_id!=='GLOBAL'&&paperId(r.position_id)&&
 Number.isFinite(Date.parse(r.opened_at))&&Number.isFinite(Date.parse(r.closed_at))&&Date.parse(r.opened_at)<=Date.parse(r.closed_at)&&
 bounded(r.symbol)&&r.symbol.length>0&&bounded(r.strategy_name)&&r.strategy_name.length>0&&bounded(r.leg_label)&&paperPremium(r.entry_price)&&r.entry_price>0&&
 (r.stop_loss===null||paperPremium(r.stop_loss))&&paperPremium(r.exit_price)&&Number.isFinite(r.pnl)&&Math.abs(r.pnl)<=Number.MAX_SAFE_INTEGER/100&&
 paperReason(r.reason)&&['PENDING','MATCHING_REVIEW_PRESENT'].includes(r.state);
const init=(db:Database.Database)=>db.exec(`CREATE TABLE IF NOT EXISTS manual_paper_review_outbox_v1(
 owner_id TEXT NOT NULL,position_id TEXT NOT NULL,opened_at TEXT NOT NULL,closed_at TEXT NOT NULL,
 symbol TEXT NOT NULL,strategy_name TEXT NOT NULL,leg_label TEXT NOT NULL,entry_price REAL NOT NULL,stop_loss REAL,
 exit_price REAL NOT NULL,pnl REAL NOT NULL,reason TEXT NOT NULL,state TEXT NOT NULL,
 PRIMARY KEY(owner_id,position_id,opened_at));
 CREATE INDEX IF NOT EXISTS idx_manual_paper_review_pending ON manual_paper_review_outbox_v1(state);
 CREATE INDEX IF NOT EXISTS idx_manual_paper_review_position ON manual_paper_review_outbox_v1(position_id)`);
/** Call inside the same transaction as simulated settlement. A failed outbox
 * write rolls back that settlement; it does not claim a review was delivered. */
export function enqueueManualPaperReview(db:Database.Database,p:Pick<PaperPosition,'id'|'userId'|'openedAt'|'symbol'|'strategyName'|'legLabel'|'entryPrice'|'stopLoss'>,exitPrice:number,pnl:number,reason:string,closedAt:string){
 const r:Receipt={owner_id:p.userId!,position_id:p.id,opened_at:p.openedAt,closed_at:closedAt,
 symbol:p.symbol,strategy_name:p.strategyName||'Paper Position',leg_label:p.legLabel??'',entry_price:p.entryPrice,stop_loss:p.stopLoss??null,
 exit_price:exitPrice,pnl,reason,state:'PENDING'};
 if(!valid(r))throw Error('PAPER_REVIEW_RECEIPT_INVALID');
 init(db);
 const w=db.prepare('INSERT INTO manual_paper_review_outbox_v1 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(r));
 if(w.changes!==1)throw Error('PAPER_REVIEW_RECEIPT_UNCONFIRMED');
 assertManualPaperReviewReceipt(db,r);
 return r;
}
export function assertManualPaperReviewReceipt(db:Database.Database,r:Receipt){
 const saved=db.prepare('SELECT * FROM manual_paper_review_outbox_v1 WHERE owner_id=? AND position_id=? AND opened_at=?').get(r.owner_id,r.position_id,r.opened_at) as Record<string,unknown>|undefined;
 if(!saved||Object.entries(r).some(([k,v])=>saved[k]!==v))throw Error('PAPER_REVIEW_RECEIPT_UNCONFIRMED');
}
type Writer=(pos:{id:string;symbol:string;strategyName:string;openedAt:string;entryPrice:number;stopLoss?:number;legLabel:string},exitPrice:number,pnl:number,reason:string,closedAt:string)=>void;
type DeliveryResult={status:'OK'|'UNAVAILABLE';nextCursor:number|null;scanned:number;matched:number;pending:number};
/** Local recovery only. Existing quant reviews are globally keyed REV_id,
 * not owner-certified. Never overwrite a conflicting review. A matching
 * record is persistence evidence, not broker fill or fee verification. */
export function deliverManualPaperReviews(db:Database.Database,cursor:number|null,write:Writer):DeliveryResult{
 const unavailable:DeliveryResult={status:'UNAVAILABLE',nextCursor:cursor,scanned:0,matched:0,pending:0};
 if(cursor!==null&&(!Number.isSafeInteger(cursor)||cursor<=0))return unavailable;
 try{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_paper_review_outbox_v1'").get())
   return {status:'OK',nextCursor:null,scanned:0,matched:0,pending:0};
  const rows=(cursor===null?
   db.prepare("SELECT rowid AS row_id,* FROM manual_paper_review_outbox_v1 WHERE state='PENDING' ORDER BY rowid LIMIT ?").all(PAPER_REVIEW_DELIVERY_LIMIT+1):
   db.prepare("SELECT rowid AS row_id,* FROM manual_paper_review_outbox_v1 WHERE state='PENDING' AND rowid>? ORDER BY rowid LIMIT ?").all(cursor,PAPER_REVIEW_DELIVERY_LIMIT+1)) as DeliveryRow[];
  if(rows.some(r=>!Number.isSafeInteger(r.row_id)||r.row_id<=0))return unavailable;
  const page=rows.slice(0,PAPER_REVIEW_DELIVERY_LIMIT);
  let matched=0;
  for(const item of page){
   try{
    const ok=db.transaction(()=>{
     const r=db.prepare("SELECT * FROM manual_paper_review_outbox_v1 WHERE rowid=? AND state='PENDING'").get(item.row_id) as Receipt|undefined;
     if(!r||!valid(r)||Object.entries(r).some(([k,v])=>item[k as keyof Receipt]!==v))return false;
     const read=db.prepare('SELECT symbol,strategy_name,entry_time,exit_time,exit_reason,gross_pnl FROM quant_trade_reviews WHERE trade_id=?');
     // A legacy global review ID cannot identify two distinct receipt lives.
     // Reject ambiguity rather than matching or overwriting either owner's review.
     const sameId=db.prepare('SELECT owner_id,opened_at FROM manual_paper_review_outbox_v1 WHERE position_id=? LIMIT 2').all(r.position_id);
     if(sameId.length!==1)throw Error('PAPER_REVIEW_LEGACY_ID_AMBIGUOUS');
     const id='REV_'+r.position_id;
     if(!read.get(id))write({id:r.position_id,symbol:r.symbol,strategyName:r.strategy_name,openedAt:r.opened_at,entryPrice:r.entry_price,stopLoss:r.stop_loss??undefined,legLabel:r.leg_label},r.exit_price,r.pnl,r.reason,r.closed_at);
     const review=read.get(id) as Record<string,unknown>|undefined;
     if(!review||review.symbol!==r.symbol||review.strategy_name!==r.strategy_name||review.entry_time!==r.opened_at||
       review.exit_time!==r.closed_at||review.exit_reason!==r.reason||review.gross_pnl!==r.pnl)throw Error('PAPER_REVIEW_NOT_MATCHED');
     const w=db.prepare("UPDATE manual_paper_review_outbox_v1 SET state='MATCHING_REVIEW_PRESENT' WHERE rowid=? AND state='PENDING'").run(item.row_id);
     const saved=db.prepare('SELECT * FROM manual_paper_review_outbox_v1 WHERE rowid=?').get(item.row_id) as Record<string,unknown>|undefined;
     if(w.changes!==1||!saved||Object.entries({...r,state:'MATCHING_REVIEW_PRESENT'}).some(([k,v])=>saved[k]!==v))throw Error('PAPER_REVIEW_DELIVERY_UNCONFIRMED');
     const after=read.get(id) as Record<string,unknown>|undefined;
     if(!after||Object.keys(review).some(k=>after[k]!==review[k]))throw Error('PAPER_REVIEW_DELIVERY_UNCONFIRMED');
     return true;
    }).immediate();
    if(ok)matched++;
   }catch{/* Pending receipt retained; continue unaffected rows. */}
  }
  return {status:'OK',nextCursor:rows.length>PAPER_REVIEW_DELIVERY_LIMIT?page[page.length-1].row_id:null,scanned:page.length,matched,pending:page.length-matched};
 }catch{return unavailable;}
}

/** Owner-local historical settlement evidence, not an authenticated fill or
 * an owner-certified legacy quant review. Bounded full read for summary. */
export function inspectOwnerPaperReviewReceipts(db:Database.Database,owner:string){
 const flags={source:'LOCAL_MODELED_SETTLEMENT_RECEIPTS' as const,legacyReviewOwnerCertified:false as const,brokerFillVerified:false as const,orderAuthorized:false as const,capitalReleaseAuthorized:false as const};
 const unavailable=()=>({...flags,status:'UNAVAILABLE' as const,receiptCount:null,pendingCount:null,matchingLegacyReviewCount:null});
 if(!paperId(owner)||owner==='GLOBAL')return unavailable();
 try{return db.transaction(()=>{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_paper_review_outbox_v1'").get())
   return {...flags,status:'EMPTY' as const,receiptCount:0,pendingCount:0,matchingLegacyReviewCount:0};
  const rows=db.prepare('SELECT * FROM manual_paper_review_outbox_v1 WHERE owner_id=? ORDER BY position_id,opened_at LIMIT 1001').all(owner) as Receipt[];
  if(rows.length>1000||rows.some(r=>r.owner_id!==owner||!valid(r)))return unavailable();
  const pendingCount=rows.filter(r=>r.state==='PENDING').length;
  return {...flags,status:rows.length?'LOCAL_RECEIPTS_PRESENT' as const:'EMPTY' as const,receiptCount:rows.length,pendingCount,matchingLegacyReviewCount:rows.length-pendingCount};
 })();}catch{return unavailable();}
}

/** Owner-scoped canonical modeled settlement history derived from durable
 * receipts, without joining or assigning ownership to legacy global reviews.
 * Optional snapshot hash fences cross-request pagination; no historical cache. */
export function readOwnerPaperReviewLedger(db:Database.Database,owner:string,limit=20,offset=0,expectedSnapshot?:string){
 const flags={source:'LOCAL_MODELED_SETTLEMENT_RECEIPTS' as const,legacyReviewOwnerCertified:false as const,
 brokerFillVerified:false as const,feesVerified:false as const,orderAuthorized:false as const,capitalReleaseAuthorized:false as const};
 const unavailable=()=>({...flags,status:'UNAVAILABLE' as const,items:null,totalRows:null,hasMore:null,snapshotHash:null});
 if(!paperId(owner)||owner==='GLOBAL'||!Number.isSafeInteger(limit)||limit<1||limit>100||
 !Number.isSafeInteger(offset)||offset<0||offset>1000||
 (expectedSnapshot!==undefined&&(typeof expectedSnapshot!=='string'||!/^[a-f0-9]{64}$/.test(expectedSnapshot))))return unavailable();
 try{return db.transaction(()=>{
  const rows=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_paper_review_outbox_v1'").get()?
   db.prepare('SELECT * FROM manual_paper_review_outbox_v1 WHERE owner_id=? ORDER BY position_id,opened_at LIMIT 1001').all(owner) as Receipt[]:[];
  if(rows.length>1000||rows.some(r=>r.owner_id!==owner||!valid(r)))return unavailable();
  rows.sort((a,b)=>Date.parse(b.closed_at)-Date.parse(a.closed_at)||a.position_id.localeCompare(b.position_id)||a.opened_at.localeCompare(b.opened_at));
  const snapshotHash=createHash('sha256').update(JSON.stringify(['paper-review-ledger-v1',owner,rows.map(r=>[r.position_id,r.opened_at,r.closed_at,r.symbol,r.strategy_name,r.leg_label,r.entry_price,r.stop_loss,r.exit_price,r.pnl,r.reason,r.state])])).digest('hex');
  if(expectedSnapshot!==undefined&&expectedSnapshot!==snapshotHash)
   return {...flags,status:'SNAPSHOT_CHANGED' as const,items:null,totalRows:null,hasMore:null,snapshotHash:null};
  const items=rows.slice(offset,offset+limit).map(r=>({positionId:r.position_id,openedAt:r.opened_at,closedAt:r.closed_at,
   symbol:r.symbol,strategyName:r.strategy_name,legLabel:r.leg_label,entryPrice:r.entry_price,exitPrice:r.exit_price,
   modeledGrossPnl:r.pnl,reason:r.reason,historicalReviewState:r.state==='PENDING'?'PENDING' as const:'MATCHING_REVIEW_PRESENT' as const}));
  return {...flags,status:'LOCAL_LEDGER' as const,items,totalRows:rows.length,hasMore:offset+items.length<rows.length,snapshotHash};
 })();}catch{return unavailable();}
}
