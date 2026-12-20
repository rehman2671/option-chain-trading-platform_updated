import React,{useEffect,useState} from 'react';
import {apiFetch} from '../lib/api.js';
type Incident={id:number;opened_at:number;last_seen_at:number;resolved_at:number|null;acknowledged_at:number|null;reason_json:string};
export function parseIncidentHistory(raw:unknown):{items:Incident[];workerConfigured:boolean}|null{
 if(!raw||typeof raw!=='object')return null;
 const r=raw as Record<string,unknown>;
 if(r.status!=='OK'||r.orderAuthorized!==false||r.liveExecutionAuthorized!==false||typeof r.workerConfigured!=='boolean'||!Array.isArray(r.items)||r.items.length>100)return null;
 const positive=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
 const ids=new Set<number>();
 for(const i of r.items){
  if(!i||!positive(i.id)||ids.has(i.id)||!positive(i.opened_at)||!positive(i.last_seen_at)||i.last_seen_at<i.opened_at||!(i.resolved_at===null||positive(i.resolved_at)&&i.resolved_at===i.last_seen_at)||!(i.acknowledged_at===null||positive(i.acknowledged_at)&&i.acknowledged_at>=i.opened_at)||typeof i.reason_json!=='string'||i.reason_json.length>262144)return null;
  ids.add(i.id);
 }
 return {items:r.items,workerConfigured:r.workerConfigured};
}
export function PaperIncidentHistoryPanel({ownerId}:{key?:string;ownerId:string}){
 const [data,setData]=useState<ReturnType<typeof parseIncidentHistory>>(null);
 const [refresh,setRefresh]=useState(0),[selected,setSelected]=useState<Incident|null>(null),[message,setMessage]=useState('');
 useEffect(()=>{
  const c=new AbortController();setData(null);setSelected(null);
  void (async()=>{try{const res=await apiFetch('/api/auth/paper-breach-incidents',{signal:c.signal});const raw=res.ok?await res.json():null;if(!c.signal.aborted)setData(parseIncidentHistory(raw));}catch{if(!c.signal.aborted)setData(null);}})();
  return ()=>c.abort();
 },[ownerId,refresh]);
 useEffect(()=>{
  if(!selected)return;
  const c=new AbortController();
  void(async()=>{try{
   const res=await apiFetch('/api/auth/paper-breach-incidents/'+selected.id+'/acknowledge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedLastSeen:selected.last_seen_at}),signal:c.signal});
   const raw=await res.json();
   if(!c.signal.aborted)setMessage(res.ok&&raw.status==='OK'&&raw.orderAuthorized===false&&raw.liveExecutionAuthorized===false?'Acknowledged; breach resolution is independent.':'Acknowledgment rejected or stale. Refresh.');
  }catch{if(!c.signal.aborted)setMessage('Acknowledgment outcome unavailable. Refresh.');}
  finally{if(!c.signal.aborted)setRefresh(v=>v+1);}})();
  return ()=>c.abort();
 },[selected,ownerId]);
 return <section className="border border-slate-700 rounded p-3 text-xs space-y-2">
 <h3 className="font-semibold">Persistent paper breach history</h3>
 <button type="button" disabled={!!selected} onClick={()=>setRefresh(v=>v+1)}>Refresh incident history</button>
 <p>Latest 100 incidents, open first. Acknowledgment does not resolve a breach or release capital.</p>
 {message&&<p role="status">{message}</p>}
 {!data?<p>History unavailable or loading.</p>:<>
 <p>Worker configuration: {data.workerConfigured?'enabled (runtime health unverified)':'disabled'}</p>
 {data.items.length===0&&<p>No recorded incidents.</p>}
 {data.items.map(i=><div key={i.id} className="border rounded p-2"><p>Incident {i.id} · {i.resolved_at===null?'OPEN':'RESOLVED'} · {i.acknowledged_at===null?'Unacknowledged':'Acknowledged'}</p><p>Opened {new Date(i.opened_at).toISOString()} · Last observed {new Date(i.last_seen_at).toISOString()}</p><details><summary>Last breach evidence</summary><pre className="whitespace-pre-wrap break-all">{i.reason_json}</pre></details>{i.resolved_at===null&&i.acknowledged_at===null&&<button type="button" disabled={!!selected} onClick={()=>setSelected(i)}>Acknowledge incident</button>}</div>)}
 </>}
 </section>;
}
