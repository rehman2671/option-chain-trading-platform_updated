import type Database from 'better-sqlite3';
import type {PaperPosition,OptionChainSnapshot} from '../../types.js';
import {paperId} from './paperManualMutation.js';
import {deriveManualPaperMark,type ModeledPaperMark} from './manualPaperMtmEvidence.js';
type Result={status:'MARKED'|'CLOSED';mark:ModeledPaperMark;timestamp:string}|{status:'SKIPPED'|'UNAVAILABLE'};
/** Apply one modeled mark against the exact owner/position state originally read.
 * A concurrent edit, reset, close or changed risk threshold must not be
 * overwritten. No broker dispatch; review callbacks belong after commit. */
export function applyVerifiedManualPaperMark(db:Database.Database,p:PaperPosition,snapshot:OptionChainSnapshot|null,now:number):Result{
 if(!p||!paperId(p.id)||!paperId(p.userId)||p.userId==='GLOBAL')return {status:'SKIPPED'};
 const mark=deriveManualPaperMark(p,snapshot,now);
 const opened=Date.parse(p.openedAt);
 if(!mark||!snapshot||!Number.isFinite(opened)||opened>Date.parse(snapshot.timestamp))return {status:'SKIPPED'};
 try{return db.transaction(():Result=>{
  const read=db.prepare("SELECT * FROM paper_positions WHERE id=? AND user_id=?");
  const row=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
  if(!row||row.status!=='OPEN'||row.symbol!==p.symbol||row.expiry!==p.expiry||row.strike_price!==p.strikePrice||
    row.option_type!==p.type||row.action!==p.action||row.quantity!==p.quantity||row.entry_price!==p.entryPrice||
    row.current_price!==p.currentPrice||row.pnl!==p.pnl||row.opened_at!==p.openedAt||
    row.stop_loss!==(p.stopLoss??null)||row.target_price!==(p.targetPrice??null))return {status:'SKIPPED'};
  const timestamp=new Date(now).toISOString();
  const expected:Record<string,unknown>={...row,current_price:mark.currentPrice,pnl:mark.pnl};
  let changed:number;
  if(mark.autoCloseReason){
   Object.assign(expected,{status:'CLOSED',closed_at:timestamp,exit_price:mark.currentPrice,close_reason:mark.autoCloseReason});
   changed=db.prepare("UPDATE paper_positions SET current_price=?,pnl=?,status='CLOSED',closed_at=?,exit_price=?,close_reason=? WHERE id=? AND user_id=? AND status='OPEN'").run(mark.currentPrice,mark.pnl,timestamp,mark.currentPrice,mark.autoCloseReason,p.id,p.userId).changes;
  }else{
   if(row.current_price===mark.currentPrice&&row.pnl===mark.pnl)return {status:'SKIPPED'};
   changed=db.prepare("UPDATE paper_positions SET current_price=?,pnl=? WHERE id=? AND user_id=? AND status='OPEN'").run(mark.currentPrice,mark.pnl,p.id,p.userId).changes;
  }
  const saved=read.get(p.id,p.userId) as Record<string,unknown>|undefined;
  if(changed!==1||!saved||Object.keys(expected).some(k=>saved[k]!==expected[k]))throw Error('PAPER_MTM_WRITE_UNCONFIRMED');
  return {status:mark.autoCloseReason?'CLOSED':'MARKED',mark,timestamp};
 }).immediate();}catch{return {status:'UNAVAILABLE'};}
}
