import type Database from 'better-sqlite3';

export const historicalIntervals=['1minute','5minute','15minute','30minute','60minute','day'] as const;
export type HistoricalInterval=typeof historicalIntervals[number];
export type HistoricalBar={timestamp:string;open:number;high:number;low:number;close:number;volume:number|null};
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>0;
export function civilDay(s:unknown):s is string{
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;
}
export function historicalWindow(from:string,to:string,now=Date.now()){
 if(!civilDay(from)||!civilDay(to)||!Number.isSafeInteger(now))return null;
 const start=Date.parse(from+'T00:00:00+05:30'),end=Date.parse(to+'T00:00:00+05:30')+86400000;
 if(end<=start||end-start>366*86400000||start>now)return null;
 return {start,end:Math.min(end,now)};
}
function timestamp(raw:unknown):number|null{
 if(typeof raw!=='string')return null;
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|([+-])(\d\d):(\d\d))$/.exec(raw);
 if(!m)return null;
 const ms=Date.parse(raw),h=Number(m[5]??0),min=Number(m[6]??0);
 if(!Number.isFinite(ms)||h>14||min>59||(h===14&&min!==0))return null;
 const offset=m[3]==='Z'?0:(m[4]==='+'?1:-1)*(h*60+min);
 return new Date(ms+offset*60000).toISOString().slice(0,23)===m[1]+'.'+(m[2]??'').padEnd(3,'0')?ms:null;
}
export function validateBar(raw:unknown):HistoricalBar|null{
 if(!Array.isArray(raw)||raw.length<6)return null;
 const [t,o,h,l,c,v]=raw,ms=timestamp(t);
 if(ms===null||!positive(o)||!positive(h)||!positive(l)||!positive(c)||l>Math.min(o,c)||h<Math.max(o,c)||h<l||
  !(v===null||v===undefined||(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)))return null;
 return {timestamp:new Date(ms).toISOString(),open:o,high:h,low:l,close:c,volume:v??null};
}
export function parseNativeHistoricalBars(raw:unknown,interval:HistoricalInterval,from:string,to:string,now=Date.now()):HistoricalBar[]|null{
 const bounds=historicalWindow(from,to,now);
 if(!bounds||!historicalIntervals.includes(interval))return null;
 const r=raw as {status?:unknown;data?:{candles?:unknown}};
 if(r?.status!=='success'||!Array.isArray(r.data?.candles)||r.data.candles.length>60000)return null;
 const rows=new Map<string,HistoricalBar>();
 const duration=interval==='day'?86400000:Number.parseInt(interval)*60000;
 for(const item of r.data.candles){
  const b=validateBar(item);if(!b)return null;
  const ms=Date.parse(b.timestamp);
  if(ms<bounds.start||ms>=bounds.end)return null;
  if(ms+duration>now)continue; // currently forming bar, never archive as closed
  const prior=rows.get(b.timestamp);
  if(prior&&JSON.stringify(prior)!==JSON.stringify(b))return null;
  rows.set(b.timestamp,b);
 }
 return [...rows.values()].sort((a,b)=>a.timestamp.localeCompare(b.timestamp));
}
export function initHistoricalCandleArchive(db:Database.Database){
 db.exec(`CREATE TABLE IF NOT EXISTS native_history_v1(
 instrument_key TEXT NOT NULL, interval TEXT NOT NULL, market_ts TEXT NOT NULL,
 open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume INTEGER,
 source TEXT NOT NULL CHECK(source='UPSTOX_HISTORICAL_RESPONSE'),
 PRIMARY KEY(instrument_key,interval,market_ts))`);
}
export function archiveNativeBars(db:Database.Database,key:string,interval:HistoricalInterval,bars:HistoricalBar[]):{inserted:number;existing:number}|null{
 if(typeof key!=='string'||!key.includes('|')||key.length>128||!historicalIntervals.includes(interval)||!Array.isArray(bars)||bars.length>60000)return null;
 try{
  initHistoricalCandleArchive(db);
  return db.transaction(()=>{
   const find=db.prepare('SELECT open,high,low,close,volume FROM native_history_v1 WHERE instrument_key=? AND interval=? AND market_ts=?');
   const insert=db.prepare("INSERT INTO native_history_v1 VALUES(?,?,?,?,?,?,?,?,'UPSTOX_HISTORICAL_RESPONSE')");
   let inserted=0,existing=0;
   for(const b of bars){
    const validated=validateBar([b.timestamp,b.open,b.high,b.low,b.close,b.volume]);
    if(!validated||validated.timestamp!==b.timestamp)throw Error('Invalid bar');
    const prior=find.get(key,interval,b.timestamp) as Omit<HistoricalBar,'timestamp'>|undefined;
    if(prior){
     if(prior.open!==b.open||prior.high!==b.high||prior.low!==b.low||prior.close!==b.close||prior.volume!==b.volume)throw Error('Historical revision conflict');
     existing++;continue;
    }
    if(insert.run(key,interval,b.timestamp,b.open,b.high,b.low,b.close,b.volume).changes!==1)throw Error('Archive write unconfirmed');
    inserted++;
   }
   return {inserted,existing};
  }).immediate();
 }catch{return null;}
}
export function readNativeBars(db:Database.Database,key:string,interval:HistoricalInterval,from:string,to:string,now=Date.now()):HistoricalBar[]{
 const bounds=historicalWindow(from,to,now);
 if(!bounds||!historicalIntervals.includes(interval))return [];
 try{
  initHistoricalCandleArchive(db);
  const rows=db.prepare('SELECT market_ts AS timestamp,open,high,low,close,volume FROM native_history_v1 WHERE instrument_key=? AND interval=? AND market_ts>=? AND market_ts<? ORDER BY market_ts LIMIT 60001')
   .all(key,interval,new Date(bounds.start).toISOString(),new Date(bounds.end).toISOString()) as HistoricalBar[];
  if(rows.length>60000||rows.some(b=>!validateBar([b.timestamp,b.open,b.high,b.low,b.close,b.volume])))return [];
  return rows;
 }catch{return [];}
}
