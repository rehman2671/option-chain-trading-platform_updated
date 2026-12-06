import type Database from 'better-sqlite3';
import type {PaperPosition} from '../../types.js';
import {paperId,paperPremium} from './paperManualMutation.js';
import {PAPER_ADMISSION_ROW_LIMIT} from './paperAdmissionSnapshot.js';

/** Owner-only insert path for new modeled paper legs. No upsert or broker
 * transport. Read the whole owner snapshot before and after the batch. */
export function insertVerifiedPaperBatch(db:Database.Database,owner:string,positions:PaperPosition[]){
 if(!paperId(owner)||owner==='GLOBAL'||!Array.isArray(positions)||positions.length<1||positions.length>20)throw Error('INVALID_PAPER_BATCH');
 if(new Set(positions.map(p=>p?.id)).size!==positions.length)throw Error('INVALID_PAPER_BATCH_DUPLICATE_ID');
 return db.transaction(()=>{
  const read=()=>db.prepare('SELECT * FROM paper_positions WHERE user_id=? ORDER BY id LIMIT ?').all(owner,PAPER_ADMISSION_ROW_LIMIT+1) as Record<string,unknown>[];
  const before=read();
  if(before.length+positions.length>PAPER_ADMISSION_ROW_LIMIT)throw Error('PAPER_ADMISSION_HISTORY_LIMIT');
  const exists=db.prepare('SELECT id FROM paper_positions WHERE id=?');
  const insert=db.prepare(`INSERT INTO paper_positions (id,strategy_group_id,leg_label,symbol,strategy_name,strike_price,option_type,action,quantity,lot_size,entry_price,current_price,pnl,stop_loss,target_price,status,opened_at,closed_at,exit_price,close_reason,expiry,user_id)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const expected=new Map<string,Record<string,unknown>>();
  for(const p of positions){
   const lotSize=p?.lotSize??50;
   if(!p||!paperId(p.id)||exists.get(p.id)||!paperId(p.strategyGroupId||p.id)||p.status!=='OPEN'||
    !Number.isSafeInteger(p.quantity)||p.quantity<=0||p.quantity>1000000||!Number.isSafeInteger(lotSize)||lotSize<=0||lotSize>10000||p.quantity%lotSize!==0||
    !paperPremium(p.entryPrice)||p.entryPrice===0||p.currentPrice!==p.entryPrice||p.pnl!==0||
    !paperPremium(p.strikePrice)||p.strikePrice===0||!['BUY','SELL'].includes(p.action)||!['CE','PE'].includes(p.type)||
    typeof p.symbol!=='string'||!p.symbol.trim()||p.symbol.length>40||typeof p.strategyName!=='string'||!p.strategyName.trim()||
    typeof p.openedAt!=='string'||!Number.isFinite(Date.parse(p.openedAt))||p.closedAt!=null||p.exitPrice!=null||p.exitReason!=null||
    (p.stopLoss!=null&&!paperPremium(p.stopLoss))||(p.targetPrice!=null&&!paperPremium(p.targetPrice)))throw Error('INVALID_OR_DUPLICATE_PAPER_LEG');
   const row={id:p.id,strategy_group_id:p.strategyGroupId||p.id,leg_label:p.legLabel||null,symbol:p.symbol,strategy_name:p.strategyName,strike_price:p.strikePrice,
    option_type:p.type,action:p.action,quantity:p.quantity,lot_size:lotSize,entry_price:p.entryPrice,current_price:p.currentPrice,pnl:p.pnl,
    stop_loss:p.stopLoss||null,target_price:p.targetPrice||null,status:'OPEN',opened_at:p.openedAt,closed_at:null,exit_price:null,close_reason:null,expiry:p.expiry||'CURRENT',user_id:owner};
   if(insert.run(...Object.values(row)).changes!==1)throw Error('PAPER_BATCH_WRITE_UNCONFIRMED');
   expected.set(p.id,row);
  }
  const after=read();
  if(after.length!==before.length+positions.length)throw Error('PAPER_BATCH_WRITE_UNCONFIRMED');
  const existing=after.filter(r=>!expected.has(String(r.id)));
  if(JSON.stringify(existing)!==JSON.stringify(before))throw Error('PAPER_BATCH_PRIOR_LEDGER_CHANGED');
  for(const row of after){
   const wanted=expected.get(String(row.id));if(!wanted)continue;
   if(Object.keys(wanted).some(k=>row[k]!==wanted[k]))throw Error('PAPER_BATCH_WRITE_UNCONFIRMED');
   expected.delete(String(row.id));
  }
  if(expected.size)throw Error('PAPER_BATCH_WRITE_UNCONFIRMED');
 }).immediate();
}
