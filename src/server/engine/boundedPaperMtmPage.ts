import type Database from 'better-sqlite3';
import type {PaperPosition} from '../../types.js';
import {paperId} from './paperManualMutation.js';
export const GLOBAL_PAPER_MTM_PAGE_SIZE=100;
export const OWNER_PAPER_MTM_PAGE_SIZE=1000;
type Page={positions:PaperPosition[];nextCursor:string|null;complete:boolean};
type Row={id:string;strategy_group_id:string|null;leg_label:string|null;symbol:string;strategy_name:string;strike_price:number;option_type:PaperPosition['type'];action:PaperPosition['action'];quantity:number;lot_size:number;entry_price:number;current_price:number;pnl:number;stop_loss:number|null;target_price:number|null;opened_at:string;expiry:string;user_id:string};
/** Internal, bounded scan. Global cursor is the raw last scanned primary key,
 * including malformed rows, so rejected rows cannot stall the scheduler.
 * An owner refresh never shares or advances the global cursor. */
export function readBoundedPaperMtmPage(db:Database.Database,owner:string|null,cursor:string|null):Page{
 if(owner!==null&&(!paperId(owner)||owner==='GLOBAL'))throw Error('PAPER_MTM_OWNER_INVALID');
 if(cursor!==null&&typeof cursor!=='string')throw Error('PAPER_MTM_CURSOR_INVALID');
 if(owner!==null&&cursor!==null)throw Error('PAPER_MTM_OWNER_CURSOR_INVALID');
 const limit=owner===null?GLOBAL_PAPER_MTM_PAGE_SIZE:OWNER_PAPER_MTM_PAGE_SIZE;
 const projection='id,strategy_group_id,leg_label,symbol,strategy_name,strike_price,option_type,action,quantity,lot_size,entry_price,current_price,pnl,stop_loss,target_price,opened_at,expiry,user_id';
 const rows=(owner!==null?
  db.prepare(`SELECT ${projection} FROM paper_positions WHERE user_id=? AND status='OPEN' ORDER BY id LIMIT ?`).all(owner,limit+1):
  cursor===null?
  db.prepare(`SELECT ${projection} FROM paper_positions WHERE status='OPEN' ORDER BY id LIMIT ?`).all(limit+1):
  db.prepare(`SELECT ${projection} FROM paper_positions WHERE status='OPEN' AND id>? ORDER BY id LIMIT ?`).all(cursor,limit+1)) as Row[];
 const complete=rows.length<=limit,scanned=rows.slice(0,limit);
 const positions:PaperPosition[]=scanned.filter(r=>paperId(r.id)&&paperId(r.user_id)&&r.user_id!=='GLOBAL').map(r=>({
  id:r.id,userId:r.user_id,strategyGroupId:r.strategy_group_id||r.id,legLabel:r.leg_label??undefined,symbol:r.symbol,strategyName:r.strategy_name,
  strikePrice:r.strike_price,type:r.option_type,action:r.action,quantity:r.quantity,lotSize:r.lot_size,
  entryPrice:r.entry_price,currentPrice:r.current_price,pnl:r.pnl,pnlPercent:r.entry_price>0?Number((r.pnl/(r.entry_price*r.quantity)*100).toFixed(2)):0,
  stopLoss:r.stop_loss??undefined,targetPrice:r.target_price??undefined,openedAt:r.opened_at,expiry:r.expiry,status:'OPEN'
 }));
 return {positions,complete,nextCursor:owner===null&&!complete?scanned[scanned.length-1].id:null};
}
