import type Database from 'better-sqlite3';
import {paperId} from './paperManualMutation.js';

export const WATERMARK_MAINTENANCE_PAGE_SIZE=100;
export const ORPHAN_WATERMARK_RETENTION_MS=7*24*60*60*1000;
type Result={status:'OK'|'UNAVAILABLE';nextCursor:number|null;scanned:number;deleted:number};
type Row={row_id:number;owner_id:string;position_id:string;opened_at:string;received_ms:number};
/** Internal maintenance only. Retain all marks for any existing position ID
 * (including closed or reused IDs), and retain malformed evidence for review.
 * The seven-day grace exceeds the modeled cache lifetime. No trade or
 * admission receipt is deleted. Scan/delete work is bounded per invocation. */
export function pruneOrphanPaperMarkWatermarks(db:Database.Database,cursor:number|null,now:number):Result{
 const unavailable=():Result=>({status:'UNAVAILABLE',nextCursor:cursor,scanned:0,deleted:0});
 if(!Number.isSafeInteger(now)||now<=ORPHAN_WATERMARK_RETENTION_MS||
   (cursor!==null&&(!Number.isSafeInteger(cursor)||cursor<=0)))return unavailable();
 try{return db.transaction(():Result=>{
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='manual_paper_mark_watermark_v1'").get())
   return {status:'OK',nextCursor:null,scanned:0,deleted:0};
  const fields='rowid AS row_id,owner_id,position_id,opened_at,received_ms';
  const rows=(cursor===null?
   db.prepare(`SELECT ${fields} FROM manual_paper_mark_watermark_v1 ORDER BY rowid LIMIT ?`).all(WATERMARK_MAINTENANCE_PAGE_SIZE+1):
   db.prepare(`SELECT ${fields} FROM manual_paper_mark_watermark_v1 WHERE rowid>? ORDER BY rowid LIMIT ?`).all(cursor,WATERMARK_MAINTENANCE_PAGE_SIZE+1)) as Row[];
  if(rows.some(r=>!Number.isSafeInteger(r.row_id)||r.row_id<=0))throw Error('PAPER_WATERMARK_CURSOR_INVALID');
  const page=rows.slice(0,WATERMARK_MAINTENANCE_PAGE_SIZE);
  const exists=db.prepare('SELECT 1 FROM paper_positions WHERE id=? LIMIT 1');
  const remove=db.prepare(`DELETE FROM manual_paper_mark_watermark_v1 WHERE rowid=? AND owner_id=? AND position_id=? AND opened_at=? AND received_ms=?
   AND NOT EXISTS(SELECT 1 FROM paper_positions WHERE id=?)`);
  const read=db.prepare('SELECT 1 FROM manual_paper_mark_watermark_v1 WHERE owner_id=? AND position_id=? AND opened_at=?');
  const cutoff=now-ORPHAN_WATERMARK_RETENTION_MS;
  const removed:Row[]=[];
  for(const r of page){
   const opened=Date.parse(r.opened_at);
   if(!paperId(r.owner_id)||r.owner_id==='GLOBAL'||!paperId(r.position_id)||
     !Number.isFinite(opened)||!Number.isSafeInteger(r.received_ms)||r.received_ms<opened||r.received_ms>cutoff||exists.get(r.position_id))continue;
   if(remove.run(r.row_id,r.owner_id,r.position_id,r.opened_at,r.received_ms,r.position_id).changes!==1)
    throw Error('PAPER_WATERMARK_DELETE_UNCONFIRMED');
   removed.push(r);
  }
  for(const r of removed)if(read.get(r.owner_id,r.position_id,r.opened_at)||exists.get(r.position_id))
    throw Error('PAPER_WATERMARK_DELETE_UNCONFIRMED');
  return {status:'OK',nextCursor:rows.length>WATERMARK_MAINTENANCE_PAGE_SIZE?page[page.length-1].row_id:null,scanned:page.length,deleted:removed.length};
 }).immediate();}catch{return unavailable();}
}
