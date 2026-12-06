import type Database from 'better-sqlite3';

export const PAPER_MAINTENANCE_INTERVAL_MS=5000;
export type PaperMaintenanceCursor={mtmCursor:string|null;reviewCursor:number|null;backfillCursor:number|null;watermarkCursor:number|null;lastWatermarkMs:number};
type TickResult={status:'COMMITTED'|'SKIPPED'|'UNAVAILABLE'};
type Row={last_tick_ms:number;mtm_cursor:string|null;review_cursor:number|null;backfill_cursor:number|null;watermark_cursor:number|null;last_watermark_ms:number};
const initial:PaperMaintenanceCursor={mtmCursor:null,reviewCursor:null,backfillCursor:null,watermarkCursor:null,lastWatermarkMs:0};
const numericCursor=(n:unknown)=>n===null||(typeof n==='number'&&Number.isSafeInteger(n)&&n>0);
const validCursor=(c:PaperMaintenanceCursor,now:number)=>!!c&&
 (c.mtmCursor===null||(typeof c.mtmCursor==='string'&&c.mtmCursor.length<=4096))&&
 numericCursor(c.reviewCursor)&&numericCursor(c.backfillCursor)&&numericCursor(c.watermarkCursor)&&
 Number.isSafeInteger(c.lastWatermarkMs)&&c.lastWatermarkMs>=0&&c.lastWatermarkMs<=now;
const decode=(r:Row):PaperMaintenanceCursor=>({mtmCursor:r.mtm_cursor,reviewCursor:r.review_cursor,backfillCursor:r.backfill_cursor,watermarkCursor:r.watermark_cursor,lastWatermarkMs:r.last_watermark_ms});
/** Shared local SQLite coordination only. The callback must be synchronous,
 * bounded, database-only work on this connection (no network/broker side
 * effects). Its mutations and durable cursor checkpoint commit together.
 * No expiring lease or unsafe takeover while a worker is still writing.
 * Separate database replicas are NOT coordinated by this primitive. */
export function runSharedPaperMaintenanceTick(db:Database.Database,now:number,work:(cursor:PaperMaintenanceCursor)=>PaperMaintenanceCursor):TickResult{
 if(!Number.isSafeInteger(now)||now<=0||typeof work!=='function')return {status:'UNAVAILABLE'};
 try{return db.transaction(():TickResult=>{
  db.exec(`CREATE TABLE IF NOT EXISTS paper_maintenance_checkpoint_v1(
   id INTEGER PRIMARY KEY CHECK(id=1),last_tick_ms INTEGER NOT NULL,
   mtm_cursor TEXT,review_cursor INTEGER,backfill_cursor INTEGER,watermark_cursor INTEGER,last_watermark_ms INTEGER NOT NULL)`);
  const read=()=>db.prepare('SELECT last_tick_ms,mtm_cursor,review_cursor,backfill_cursor,watermark_cursor,last_watermark_ms FROM paper_maintenance_checkpoint_v1 WHERE id=1').get() as Row|undefined;
  const before=read();
  if(before&&(!Number.isSafeInteger(before.last_tick_ms)||before.last_tick_ms<=0||before.last_tick_ms>now||!validCursor(decode(before),before.last_tick_ms)))throw Error('PAPER_MAINTENANCE_CHECKPOINT_INVALID');
  if(before&&now-before.last_tick_ms<PAPER_MAINTENANCE_INTERVAL_MS)return {status:'SKIPPED'};
  const next=work(before?decode(before):{...initial});
  if(!validCursor(next,now)||next.lastWatermarkMs<(before?.last_watermark_ms??0))throw Error('PAPER_MAINTENANCE_CURSOR_INVALID');
  if(JSON.stringify(read())!==JSON.stringify(before))throw Error('PAPER_MAINTENANCE_CHECKPOINT_CHANGED');
  const values=[now,next.mtmCursor,next.reviewCursor,next.backfillCursor,next.watermarkCursor,next.lastWatermarkMs];
  const w=db.prepare(`INSERT INTO paper_maintenance_checkpoint_v1 VALUES(1,?,?,?,?,?,?)
   ON CONFLICT(id) DO UPDATE SET last_tick_ms=excluded.last_tick_ms,mtm_cursor=excluded.mtm_cursor,review_cursor=excluded.review_cursor,
   backfill_cursor=excluded.backfill_cursor,watermark_cursor=excluded.watermark_cursor,last_watermark_ms=excluded.last_watermark_ms`).run(...values);
  const after=read();
  if(w.changes!==1||!after||after.last_tick_ms!==now||JSON.stringify(decode(after))!==JSON.stringify({mtmCursor:next.mtmCursor,reviewCursor:next.reviewCursor,backfillCursor:next.backfillCursor,watermarkCursor:next.watermarkCursor,lastWatermarkMs:next.lastWatermarkMs}))throw Error('PAPER_MAINTENANCE_CHECKPOINT_UNCONFIRMED');
  return {status:'COMMITTED'};
 }).immediate();}catch{return {status:'UNAVAILABLE'};}
}
