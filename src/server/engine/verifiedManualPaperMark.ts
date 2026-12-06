import type Database from 'better-sqlite3';
import type {PaperPosition,OptionChainSnapshot} from '../../types.js';
import {paperId} from './paperManualMutation.js';
import {enqueueManualPaperReview,assertManualPaperReviewReceipt} from './manualPaperReviewOutbox.js';
import {deriveManualPaperMark,type ModeledPaperMark} from './manualPaperMtmEvidence.js';
type Result={status:'MARKED'|'CLOSED';mark:ModeledPaperMark;timestamp:string}|{status:'SKIPPED'|'UNAVAILABLE'};
/** Apply one modeled mark against the exact owner/position state originally read.
 * A concurrent edit, reset, close or changed risk threshold must not be
 * overwritten. No broker dispatch; review callbacks belong after commit. */
export function applyVerifiedManualPaperMark(db:Database.Database,p:PaperPosition,snapshot:OptionChainSnapshot|null,now:number):Result{
 return applyVerifiedManualPaperMarkInternal(db,p,snapshot,now);
}
function applyVerifiedManualPaperMarkInternal(db:Database.Database,p:PaperPosition,snapshot:OptionChainSnapshot|null,now:number,groupReason?:'Group Stop Loss Hit'|'Group Target Hit'):Result{
 if(!p||!paperId(p.id)||!paperId(p.userId)||p.userId==='GLOBAL')return {status:'SKIPPED'};
 const mark=deriveManualPaperMark(p,snapshot,now);
 const opened=Date.parse(p.openedAt),received=Date.parse(snapshot?.timestamp??'');
 if(!mark||!snapshot||!Number.isFinite(opened)||opened>received||(groupReason&&mark.source!=='PRACTICE_MODELED'))return {status:'SKIPPED'};
 const closeReason=groupReason??mark.autoCloseReason;
 try{return db.transaction(():Result=>{
  const read=db.prepare("SELECT * FROM paper_positions WHERE id=? AND user_id=?");
  const row=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
  if(!row||row.status!=='OPEN'||row.symbol!==p.symbol||row.expiry!==p.expiry||row.strike_price!==p.strikePrice||
    row.option_type!==p.type||row.action!==p.action||row.quantity!==p.quantity||row.entry_price!==p.entryPrice||
    row.current_price!==p.currentPrice||row.pnl!==p.pnl||row.opened_at!==p.openedAt||
    row.stop_loss!==(p.stopLoss??null)||row.target_price!==(p.targetPrice??null))return {status:'SKIPPED'};
  // Persist the last accepted local receipt time even for unchanged prices.
  // This is a local cache-order fence, not exchange sequence authentication.
  db.exec(`CREATE TABLE IF NOT EXISTS manual_paper_mark_watermark_v1(
    owner_id TEXT NOT NULL,position_id TEXT NOT NULL,opened_at TEXT NOT NULL,
    received_ms INTEGER NOT NULL,PRIMARY KEY(owner_id,position_id,opened_at))`);
  const watermark=db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1 WHERE owner_id=? AND position_id=? AND opened_at=?').get(p.userId,p.id,p.openedAt) as {received_ms:number}|undefined;
  if(watermark&&(!Number.isSafeInteger(watermark.received_ms)||watermark.received_ms<opened||watermark.received_ms>now))throw Error('PAPER_MTM_WATERMARK_INVALID');
  if(watermark&&received<=watermark.received_ms)return {status:'SKIPPED'};
  const written=db.prepare(`INSERT INTO manual_paper_mark_watermark_v1 VALUES(?,?,?,?)
    ON CONFLICT(owner_id,position_id,opened_at) DO UPDATE SET received_ms=excluded.received_ms`).run(p.userId,p.id,p.openedAt,received);
  const assertWatermark=()=>{
   const saved=db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1 WHERE owner_id=? AND position_id=? AND opened_at=?').get(p.userId,p.id,p.openedAt) as {received_ms:number}|undefined;
   if(written.changes!==1||saved?.received_ms!==received)throw Error('PAPER_MTM_WATERMARK_UNCONFIRMED');
  };
  const timestamp=new Date(now).toISOString();
  const expected:Record<string,unknown>={...row,current_price:mark.currentPrice,pnl:mark.pnl};
  let changed:number;
  if(closeReason){
   Object.assign(expected,{status:'CLOSED',closed_at:timestamp,exit_price:mark.currentPrice,close_reason:closeReason});
   changed=db.prepare("UPDATE paper_positions SET current_price=?,pnl=?,status='CLOSED',closed_at=?,exit_price=?,close_reason=? WHERE id=? AND user_id=? AND status='OPEN'").run(mark.currentPrice,mark.pnl,timestamp,mark.currentPrice,closeReason,p.id,p.userId).changes;
  }else{
   if(row.current_price===mark.currentPrice&&row.pnl===mark.pnl){
    assertWatermark();
    const unchanged=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
    if(!unchanged||Object.keys(row).some(k=>unchanged[k]!==row[k]))throw Error('PAPER_MTM_WRITE_UNCONFIRMED');
    return {status:'SKIPPED'};
   }
   changed=db.prepare("UPDATE paper_positions SET current_price=?,pnl=? WHERE id=? AND user_id=? AND status='OPEN'").run(mark.currentPrice,mark.pnl,p.id,p.userId).changes;
  }
  const saved=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
  if(changed!==1||!saved||Object.keys(expected).some(k=>saved[k]!==expected[k]))throw Error('PAPER_MTM_WRITE_UNCONFIRMED');
  if(closeReason){
   enqueueManualPaperReview(db,{...p,
     strategyName:typeof row.strategy_name==='string'?row.strategy_name:p.strategyName,
     legLabel:typeof row.leg_label==='string'?row.leg_label:undefined},mark.currentPrice,mark.pnl,closeReason,timestamp);
   const after=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
   if(!after||Object.keys(expected).some(k=>after[k]!==expected[k]))throw Error('PAPER_MTM_WRITE_UNCONFIRMED');
  }
  assertWatermark();
  return {status:closeReason?'CLOSED':'MARKED',mark,timestamp};
 }).immediate();}catch{return {status:'UNAVAILABLE'};}
}

const MAX_GROUP_LEGS=20;
type GroupRow={id:string;user_id:string;strategy_group_id:string|null;symbol:string;strategy_name:string;leg_label:string|null;expiry:string;strike_price:number;option_type:PaperPosition['type'];action:PaperPosition['action'];quantity:number;lot_size:number;entry_price:number;current_price:number;pnl:number;opened_at:string;stop_loss:number|null;target_price:number|null;status:string;[key:string]:unknown};
type GroupResult={status:'CLOSED'|'MARKED'|'SKIPPED'|'UNAVAILABLE';closedCount:number};
const groupResult=(status:GroupResult['status'],closedCount=0):GroupResult=>({status,closedCount});
/** Practice-only automatic strategy-group close. Any remaining open leg's
 * configured stop/target can trigger the entire group (stop takes priority).
 * All open legs need fresh, strictly newer modeled marks; no live-chain
 * indicative mark may participate in automatic settlement. The outer
 * transaction includes every leg, watermark and pending review receipt.
 * Previously manually closed members remain unchanged. */
export function applyVerifiedManualPaperGroup(db:Database.Database,owner:string,groupId:string,lookup:(p:PaperPosition)=>OptionChainSnapshot|null,now:number):GroupResult{
 if(!paperId(owner)||owner==='GLOBAL'||!paperId(groupId)||!Number.isSafeInteger(now)||now<=0)return groupResult('SKIPPED');
 try{return db.transaction(()=>{
  const read=()=>db.prepare("SELECT * FROM paper_positions WHERE user_id=? AND COALESCE(NULLIF(strategy_group_id,''),id)=? ORDER BY id LIMIT ?").all(owner,groupId,MAX_GROUP_LEGS+1) as GroupRow[];
  const before=read();
  if(before.length>MAX_GROUP_LEGS||before.some(r=>!paperId(r.id)||r.user_id!==owner||!['OPEN','CLOSED'].includes(r.status)))return groupResult('UNAVAILABLE');
  const open=before.filter(r=>r.status==='OPEN');
  if(!open.length)return groupResult('SKIPPED');
  const candidates=open.map(r=>{
   const p:PaperPosition={id:r.id,userId:owner,strategyGroupId:groupId,legLabel:r.leg_label??undefined,symbol:r.symbol,strategyName:r.strategy_name,
    expiry:r.expiry,strikePrice:r.strike_price,type:r.option_type,action:r.action,quantity:r.quantity,lotSize:r.lot_size,
    entryPrice:r.entry_price,currentPrice:r.current_price,pnl:r.pnl,pnlPercent:0,status:'OPEN',openedAt:r.opened_at,stopLoss:r.stop_loss??undefined,targetPrice:r.target_price??undefined};
   const snapshot=lookup(p);
   const mark=deriveManualPaperMark(p,snapshot,now);
   return {r,p,snapshot,mark};
  });
  // Incomplete group evidence cannot cause a partial close or advance
  // watermarks that would prevent a later complete settlement.
  if(candidates.some(c=>!c.mark||!c.snapshot))return groupResult('SKIPPED');
  if(before.length===1){
   const c=candidates[0];
   const result=applyVerifiedManualPaperMarkInternal(db,c.p,c.snapshot,now);
   return groupResult(result.status,result.status==='CLOSED'?1:0);
  }
  const stop=candidates.some(c=>c.mark?.autoCloseReason==='Stop Loss Hit');
  const target=candidates.some(c=>c.mark?.autoCloseReason==='Target Hit');
  const reason=stop?'Group Stop Loss Hit':target?'Group Target Hit':undefined;
  if(reason&&candidates.some(c=>c.mark?.source!=='PRACTICE_MODELED'))return groupResult('SKIPPED');
  if(!reason){
   // No automatic close is requested. Reuse existing indicative marking
   // and watermark behavior; stale legs cannot trigger a partial exit.
   let marked=0;
   for(const c of candidates){
    const result=applyVerifiedManualPaperMarkInternal(db,c.p,c.snapshot,now);
    if(result.status==='UNAVAILABLE'||result.status==='CLOSED')throw Error('PAPER_GROUP_MARK_UNCONFIRMED');
    if(result.status==='MARKED')marked++;
   }
   return groupResult(marked?'MARKED':'SKIPPED');
  }
  const timestamp=new Date(now).toISOString();
  const expected=new Map(before.map(r=>[r.id,{...r}]));
  for(const c of candidates){
   const result=applyVerifiedManualPaperMarkInternal(db,c.p,c.snapshot,now,reason);
   if(result.status!=='CLOSED')throw Error('PAPER_GROUP_CLOSE_UNCONFIRMED');
   const m=c.mark!;
   expected.set(c.r.id,{...c.r,current_price:m.currentPrice,pnl:m.pnl,status:'CLOSED',closed_at:timestamp,exit_price:m.currentPrice,close_reason:reason});
  }
  const after=read();
  if(after.length!==before.length||after.some(r=>{
   const wanted=expected.get(r.id);return !wanted||Object.keys(wanted).some(k=>wanted[k]!==r[k]);
  }))throw Error('PAPER_GROUP_FINAL_READBACK_UNCONFIRMED');
  for(const c of candidates){
   const m=c.mark!;
   const watermark=db.prepare('SELECT received_ms FROM manual_paper_mark_watermark_v1 WHERE owner_id=? AND position_id=? AND opened_at=?').get(owner,c.p.id,c.p.openedAt) as {received_ms:number}|undefined;
   if(watermark?.received_ms!==Date.parse(c.snapshot!.timestamp))throw Error('PAPER_GROUP_WATERMARK_UNCONFIRMED');
   assertManualPaperReviewReceipt(db,{owner_id:owner,position_id:c.p.id,opened_at:c.p.openedAt,closed_at:timestamp,symbol:c.p.symbol,
    strategy_name:c.p.strategyName||'Paper Position',leg_label:c.p.legLabel??'',entry_price:c.p.entryPrice,stop_loss:c.p.stopLoss??null,
    exit_price:m.currentPrice,pnl:m.pnl,reason,state:'PENDING'});
  }
  return groupResult('CLOSED',open.length);
 }).immediate();}catch{return groupResult('UNAVAILABLE');}
}
