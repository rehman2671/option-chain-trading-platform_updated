import type Database from 'better-sqlite3';
export type PaperExpiryView={symbol:string;expiry:string};
export const HELD_EXPIRY_LIMIT=100;
const civil=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const symbolValid=(x:unknown):x is string=>typeof x==='string'&&/^[A-Z0-9:_-]{1,40}$/.test(x);
export const paperExpiryKey=(v:PaperExpiryView)=>v.symbol+'_'+v.expiry;
/** Internal monitoring only, no owner identifiers or order authority. */
export function readHeldPaperExpiries(db:Database.Database):PaperExpiryView[]|null{
 try{
  const rows=db.prepare("SELECT DISTINCT symbol,expiry FROM paper_positions WHERE status='OPEN' AND strike_price>0 AND user_id IS NOT NULL AND user_id<>'' AND user_id<>'GLOBAL' ORDER BY symbol,expiry LIMIT ?").all(HELD_EXPIRY_LIMIT+1) as PaperExpiryView[];
  return rows.length>HELD_EXPIRY_LIMIT?null:rows.filter(r=>symbolValid(r.symbol)&&civil(r.expiry));
 }catch{return null;}
}
/** At most two additional snapshots per poll, no rolling expiry substitution.
 * Failed requests count as attempts, so one failing key cannot starve others.
 * No provider authentication or exchange calendar is inferred from config. */
export function selectHeldPaperExpiries(rows:PaperExpiryView[]|null,active:PaperExpiryView[],supported:(symbol:string,expiry:string)=>boolean,attempts:Map<string,number>,now:number):PaperExpiryView[]{
 if(!Number.isSafeInteger(now)||now<=0||!rows||rows.length>HELD_EXPIRY_LIMIT){attempts.clear();return [];}
 const today=new Date(now+19800000).toISOString().slice(0,10);
 const eligible=new Map<string,PaperExpiryView>();
 for(const r of rows)if(symbolValid(r.symbol)&&civil(r.expiry)&&r.expiry>=today&&supported(r.symbol,r.expiry))eligible.set(paperExpiryKey(r),r);
 for(const k of attempts.keys())if(!eligible.has(k))attempts.delete(k);
 const activeKeys=new Set(active.map(paperExpiryKey));
 const candidates=[...eligible.entries()].filter(([k])=>!activeKeys.has(k)&&(!attempts.has(k)||now-(attempts.get(k)!)>=15000));
 candidates.sort(([a],[b])=>(attempts.get(a)??-1)-(attempts.get(b)??-1)||a.localeCompare(b));
 const selected=candidates.slice(0,2);
 for(const [k] of selected)attempts.set(k,now);
 return selected.map(([,v])=>v);
}
