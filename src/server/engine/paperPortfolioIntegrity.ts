import type Database from 'better-sqlite3';
import {paperId,paperPremium,paperReason} from './paperManualMutation.js';
import {enqueueManualPaperReview,assertManualPaperReviewReceipt} from './manualPaperReviewOutbox.js';
import {readPaperAdmissionSnapshot,standalonePaperRequirement,PAPER_ADMISSION_ROW_LIMIT} from './paperAdmissionSnapshot.js';
import type {MarginCheckRequest} from '../../types.js';

const validMoney=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER/100;
const money=(v:number)=>{if(!validMoney(v))throw Error('PAPER_LEDGER_AMOUNT_INVALID');return Number(v.toFixed(2));};

type Group={open:number;closed:number;pnl:number};
export function readPaperPortfolioEvidence(db:Database.Database,owner:string){
 return db.transaction(()=>{
  const snapshot=readPaperAdmissionSnapshot(db,owner);
  const membership=db.prepare('SELECT id,strategy_group_id FROM paper_positions WHERE user_id=? ORDER BY id LIMIT ?').all(owner,PAPER_ADMISSION_ROW_LIMIT+1) as {id:string;strategy_group_id:string|null}[];
  if(membership.length!==snapshot.rows.length)throw Error('PAPER_LEDGER_GROUP_MISMATCH');
  const groups=new Map<string,Group>();
  for(let i=0;i<membership.length;i++){
   const m=membership[i],r=snapshot.rows[i],gid=m.strategy_group_id||m.id;
   if(m.id!==r.id||!paperId(gid))throw Error('PAPER_LEDGER_GROUP_INVALID');
   const g=groups.get(gid)||{open:0,closed:0,pnl:0};
   if(r.status==='OPEN')g.open++;else g.closed++;
   g.pnl+=r.pnl;groups.set(gid,g);
  }
  for(const g of groups.values())g.pnl=money(g.pnl);
  return {snapshot,groups};
 })();
}

/** The same modeled standalone reserve used by manual admission; no broker authority. */
export async function buildPaperPortfolioLedger(evidence:ReturnType<typeof readPaperPortfolioEvidence>,capital:number){
 if(!validMoney(capital)||capital<=0)throw Error('PAPER_LEDGER_CAPITAL_INVALID');
 const rows=evidence.snapshot.rows,open=rows.filter(r=>r.status==='OPEN');
 const legs:MarginCheckRequest['legs']=open.map(r=>({symbol:r.symbol,strikePrice:r.strike_price,type:r.option_type,action:r.action,
  quantity:r.quantity/r.lot_size,lotSize:r.lot_size,price:Math.max(r.entry_price,r.current_price),product:'NRML'}));
 const usedMargin=await standalonePaperRequirement(legs);
 const realized=rows.reduce((sum,r)=>sum+(r.status==='CLOSED'?r.pnl:0),0);
 const unrealized=open.reduce((sum,r)=>sum+r.pnl,0);
 // Match admission rounding and exclude all positive open P&L, not merely net gain.
 const admissionPnl=rows.reduce((sum,r)=>sum+(r.status==='CLOSED'?r.pnl:Math.min(0,r.pnl)),0);
 const available=capital+admissionPnl-usedMargin;
 if(!validMoney(available))throw Error('PAPER_LEDGER_AMOUNT_INVALID');
 let winCount=0,lossCount=0;
 for(const g of evidence.groups.values())if(!g.open){if(g.pnl>=0)winCount++;else lossCount++;}
 return {totalCapital:capital,usedMargin,availableMargin:Math.max(0,Math.floor(available*100)/100),
  realizedPnl:money(realized),unrealizedPnl:money(unrealized),winCount,lossCount};
}

type CloseRow={id:string;user_id:string;status:string;symbol:string;strategy_group_id:string|null;entry_price:number;current_price:number;quantity:number;action:'BUY'|'SELL';[key:string]:unknown};
/** Manual paper group close is independent of portfolio pagination and financial snapshot limits. */
export function closeOwnedPaperGroup(db:Database.Database,owner:string,groupId:string,reason:string,queueReview=false){
 if(!paperId(owner)||owner==='GLOBAL'||!paperId(groupId)||!paperReason(reason))throw Error('PAPER_GROUP_INVALID_REQUEST');
 return db.transaction(()=>{
  const rows=db.prepare("SELECT * FROM paper_positions WHERE user_id=? AND COALESCE(NULLIF(strategy_group_id,''),id)=? AND status='OPEN' ORDER BY id LIMIT ?").all(owner,groupId,PAPER_ADMISSION_ROW_LIMIT+1) as CloseRow[];
  if(rows.length>PAPER_ADMISSION_ROW_LIMIT)throw Error('PAPER_GROUP_TOO_LARGE');
  const calculated=settleOpenPaperRows(db,owner,rows,reason,undefined,queueReview);
  if(db.prepare("SELECT id FROM paper_positions WHERE user_id=? AND COALESCE(NULLIF(strategy_group_id,''),id)=? AND status='OPEN' LIMIT 1").get(owner,groupId))
   throw Error('PAPER_GROUP_RESIDUAL_OPEN');
  return calculated;
 }).immediate();
}

/** Shared single/group settlement, called only inside an immediate transaction.
 * Explicit user exits are hypothetical, never broker-confirmed or market-authenticated. */
function settleOpenPaperRows(db:Database.Database,owner:string,rows:CloseRow[],reason:string,explicitExit?:number,queueReview=false){
  const timestamp=new Date().toISOString();
  const calculated=rows.map(row=>{
   if(!paperId(row.id)||row.user_id!==owner||row.status!=='OPEN'||!paperPremium(row.current_price)||!paperPremium(row.entry_price)||row.entry_price<=0||
    !Number.isSafeInteger(row.quantity)||row.quantity<=0||!['BUY','SELL'].includes(row.action))throw Error('PAPER_GROUP_INVALID_LEG');
   const exitPrice=explicitExit??row.current_price;
   if(!paperPremium(exitPrice))throw Error('PAPER_GROUP_INVALID_LEG');
   const pnl=money((row.action==='BUY'?1:-1)*(exitPrice-row.entry_price)*row.quantity);
   return {row,exitPrice,pnl,timestamp,source:explicitExit===undefined?'STORED_MODELED_MARK' as const:'CALLER_HYPOTHETICAL_PREMIUM' as const};
  });
  const update=db.prepare("UPDATE paper_positions SET status='CLOSED',closed_at=?,exit_price=?,pnl=?,close_reason=? WHERE id=? AND user_id=? AND status='OPEN'");
  const read=db.prepare("SELECT * FROM paper_positions WHERE id=? AND user_id=?");
  for(const item of calculated){
   if(update.run(timestamp,item.exitPrice,item.pnl,reason,item.row.id,owner).changes!==1)throw Error('PAPER_GROUP_WRITE_UNCONFIRMED');
  }
  if(queueReview){
   const receipts:ReturnType<typeof enqueueManualPaperReview>[]=[];
   for(const {row,exitPrice,pnl} of calculated){
    if(typeof row.opened_at!=='string'||typeof row.symbol!=='string'||
       (row.stop_loss!=null&&!paperPremium(row.stop_loss)))throw Error('PAPER_REVIEW_RECEIPT_INVALID');
    receipts.push(enqueueManualPaperReview(db,{id:row.id,userId:owner,openedAt:row.opened_at,symbol:row.symbol,
      strategyName:typeof row.strategy_name==='string'?row.strategy_name:'Paper Position',
      legLabel:typeof row.leg_label==='string'?row.leg_label:undefined,
      entryPrice:row.entry_price,stopLoss:typeof row.stop_loss==='number'?row.stop_loss:undefined},exitPrice,pnl,reason,timestamp));
   }
   for(const receipt of receipts)assertManualPaperReviewReceipt(db,receipt);
  }
  for(const item of calculated){
   const saved=read.get(item.row.id,owner) as Record<string,unknown>|undefined;
   const expected={...item.row,status:'CLOSED',closed_at:timestamp,exit_price:item.exitPrice,pnl:item.pnl,close_reason:reason};
   if(!saved||Object.entries(expected).some(([k,v])=>saved[k]!==v))
    throw Error('PAPER_GROUP_WRITE_UNCONFIRMED');
  }
 return calculated;
}
/** Owner-only single close. Preserve explicit hypothetical exit support; no caller P&L. */
export function closeOwnedPaperLeg(db:Database.Database,owner:string,id:string,reason:string,explicitExit?:number,queueReview=false){
 if(!paperId(owner)||owner==='GLOBAL'||!paperId(id)||!paperReason(reason)||(explicitExit!==undefined&&!paperPremium(explicitExit)))throw Error('PAPER_LEG_INVALID_REQUEST');
 return db.transaction(()=>{
  const row=db.prepare("SELECT * FROM paper_positions WHERE user_id=? AND id=? AND status='OPEN'").get(owner,id) as CloseRow|undefined;
  if(!row)return null;
  return settleOpenPaperRows(db,owner,[row],reason,explicitExit,queueReview)[0];
 }).immediate();
}
/** Account reset does not delete durable idempotency receipts or other owners. */
export function resetOwnedPaperPositions(db:Database.Database,owner:string){
 if(!paperId(owner)||owner==='GLOBAL')throw Error('PAPER_RESET_INVALID_OWNER');
 return db.transaction(()=>{
  const before=db.prepare('SELECT COUNT(*) FROM paper_positions WHERE user_id=?').pluck().get(owner) as number;
  if(!Number.isSafeInteger(before)||before<0)throw Error('PAPER_RESET_COUNT_INVALID');
  const result=db.prepare('DELETE FROM paper_positions WHERE user_id=?').run(owner);
  const remaining=db.prepare('SELECT 1 FROM paper_positions WHERE user_id=? LIMIT 1').get(owner);
  if(result.changes!==before||remaining)throw Error('PAPER_RESET_WRITE_UNCONFIRMED');
  return before;
 }).immediate();
}
