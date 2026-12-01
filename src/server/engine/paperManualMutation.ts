import type Database from 'better-sqlite3';
export const paperId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
export const paperPremium=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=10000000;
export const paperReason=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=256&&!/[\u0000-\u001f\u007f]/.test(v);
type Edit={stopLoss?:number|null;targetPrice?:number|null};
export function parsePaperRiskEdit(raw:unknown,legacyIdAllowed=false):Edit|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as Record<string,unknown>;
 if(Object.keys(r).some(k=>!['stopLoss','targetPrice',...(legacyIdAllowed?['id']:[])].includes(k))||
 !Object.hasOwn(r,'stopLoss')&&!Object.hasOwn(r,'targetPrice'))return null;
 const e:Edit={};
 for(const k of ['stopLoss','targetPrice'] as const){
  if(!Object.hasOwn(r,k))continue;
  const x=r[k];if(x!==null&&(!paperPremium(x)||x===0))return null;
  e[k]=x;
 }
 return e;
}
/** This updates only risk fields of an existing open paper leg. No full-row
 * upsert, no accidental reopening, and never a wildcard owner. */
export function updateOwnedPaperRisk(db:Database.Database,owner:string,id:string,raw:unknown){
 const e=parsePaperRiskEdit(raw,true);
 if(!paperId(owner)||owner==='GLOBAL'||!paperId(id)||!e)return {status:'INVALID' as const};
 try{return db.transaction(()=>{
  const r=db.prepare('SELECT stop_loss,target_price FROM paper_positions WHERE id=? AND user_id=? AND status=\'OPEN\'').get(id,owner) as {stop_loss:number|null;target_price:number|null}|undefined;
  if(!r)return {status:'NOT_FOUND' as const};
  const stop=Object.hasOwn(e,'stopLoss')?e.stopLoss:r.stop_loss,target=Object.hasOwn(e,'targetPrice')?e.targetPrice:r.target_price;
  if([stop,target].some(x=>x!==null&&(!paperPremium(x)||x===0)))return {status:'INVALID' as const};
  const w=db.prepare("UPDATE paper_positions SET stop_loss=?,target_price=? WHERE id=? AND user_id=? AND status='OPEN'").run(stop,target,id,owner);
  const saved=db.prepare("SELECT stop_loss,target_price FROM paper_positions WHERE id=? AND user_id=? AND status='OPEN'").get(id,owner) as typeof r;
  if(w.changes!==1||!saved||saved.stop_loss!==stop||saved.target_price!==target)throw Error('PAPER_RISK_WRITE_UNCONFIRMED');
  return {status:'OK' as const,stopLoss:stop,targetPrice:target};
 }).immediate();}catch{return {status:'UNAVAILABLE' as const};}
}
