import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import type {MarginCheckRequest} from '../../types.js';
import {calculateOrderAndBasketMargin} from './marginEngine.js';
import {paperId,paperPremium} from './paperManualMutation.js';

export const PAPER_ADMISSION_ROW_LIMIT=1000;
type Row={id:string;status:'OPEN'|'CLOSED';symbol:string;strike_price:number;option_type:'CE'|'PE';action:'BUY'|'SELL';quantity:number;lot_size:number;entry_price:number;current_price:number;pnl:number};
type Leg=MarginCheckRequest['legs'][number];
const validMoney=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER/100;

/** Strict owner-scoped financial snapshot, not the paginated presentation ledger. */
export function readPaperAdmissionSnapshot(db:Database.Database,owner:string){
 if(!paperId(owner)||owner==='GLOBAL')throw Error('PAPER_ADMISSION_OWNER_INVALID');
 const rows=db.prepare('SELECT id,status,symbol,strike_price,option_type,action,quantity,lot_size,entry_price,current_price,pnl FROM paper_positions WHERE user_id=? ORDER BY id LIMIT ?').all(owner,PAPER_ADMISSION_ROW_LIMIT+1) as Row[];
 if(rows.length>PAPER_ADMISSION_ROW_LIMIT)throw Error('PAPER_ADMISSION_HISTORY_LIMIT');
 for(const r of rows){
  if(!paperId(r.id)||!['OPEN','CLOSED'].includes(r.status)||!validMoney(r.pnl))throw Error('PAPER_ADMISSION_INVALID_LEDGER');
  if(r.status==='OPEN'&&(
    typeof r.symbol!=='string'||!r.symbol.trim()||r.symbol.length>40||
    !paperPremium(r.strike_price)||r.strike_price===0||!['CE','PE'].includes(r.option_type)||!['BUY','SELL'].includes(r.action)||
    !Number.isSafeInteger(r.quantity)||r.quantity<=0||r.quantity>1000000||
    !Number.isSafeInteger(r.lot_size)||r.lot_size<=0||r.lot_size>10000||r.quantity%r.lot_size!==0||
    !paperPremium(r.entry_price)||r.entry_price===0||!paperPremium(r.current_price)))throw Error('PAPER_ADMISSION_INVALID_OPEN_LEG');
 }
 return {rows,digest:createHash('sha256').update(JSON.stringify([owner,rows])).digest('hex')};
}

/** No hedge offsets, no unrealized gain credit, no broker calls. Model only. */
export async function standalonePaperRequirement(legs:Leg[]){
 let total=0;
 for(const leg of legs){
  const r=await calculateOrderAndBasketMargin({symbol:leg.symbol,legs:[leg],userAvailableMargin:0});
  if(!validMoney(r.requiredMarginWithCushion)||r.requiredMarginWithCushion<=0)throw Error('PAPER_ADMISSION_MARGIN_UNAVAILABLE');
  total+=r.requiredMarginWithCushion;
  if(!validMoney(total))throw Error('PAPER_ADMISSION_MARGIN_UNAVAILABLE');
 }
 return total;
}
export async function modeledPaperAdmissionAvailable(snapshot:ReturnType<typeof readPaperAdmissionSnapshot>,capital:number){
 if(!validMoney(capital)||capital<=0)throw Error('PAPER_ADMISSION_CAPITAL_INVALID');
 const open=snapshot.rows.filter(r=>r.status==='OPEN');
 const pnl=snapshot.rows.reduce((sum,r)=>sum+(r.status==='CLOSED'?r.pnl:Math.min(0,r.pnl)),0);
 const legs:Leg[]=open.map(r=>({symbol:r.symbol,strikePrice:r.strike_price,type:r.option_type,action:r.action,
  quantity:r.quantity/r.lot_size,lotSize:r.lot_size,price:Math.max(r.entry_price,r.current_price),product:'NRML'}));
 const required=await standalonePaperRequirement(legs);
 const available=capital+pnl-required;
 if(!validMoney(available))throw Error('PAPER_ADMISSION_CAPITAL_INVALID');
 return Math.max(0,Math.floor(available*100)/100);
}

/** Serialize the financial recheck and insert on the same SQLite connection. */
export function commitUnchangedPaperAdmission<T>(db:Database.Database,owner:string,digest:string,newLegCount:number,write:()=>T):T{
 return db.transaction(()=>{
  const current=readPaperAdmissionSnapshot(db,owner);
  if(current.digest!==digest)throw Error('PAPER_ADMISSION_LEDGER_CHANGED');
  if(!Number.isSafeInteger(newLegCount)||newLegCount<=0||current.rows.length+newLegCount>PAPER_ADMISSION_ROW_LIMIT)
   throw Error('PAPER_ADMISSION_HISTORY_LIMIT');
  return write();
 }).immediate();
}
