import React,{useEffect,useState} from 'react';
import {apiFetch} from '../lib/api.js';
type Exhausted={incident_id:number;event_kind:string;next_at:number;attempts:number;retry_available:number};
type Incident={id:number;opened_at:number;last_seen_at:number;resolved_at:number|null;acknowledged_at:number|null;reason_json:string};
export function parseIncidentHistory(raw:unknown):{items:Incident[];exhausted:Exhausted[];workerConfigured:boolean;notifications:{incident_id:number;event_kind:string;created_at:number}[];health:{observed_at:number;outcome:string}|null;inbox:{incident_id:number;event_kind:string;received_at:number}[]}|null{
 if(!raw||typeof raw!=='object')return null;
 const r=raw as Record<string,unknown>;
 if(r.status!=='OK'||r.orderAuthorized!==false||r.liveExecutionAuthorized!==false||typeof r.workerConfigured!=='boolean'||!Array.isArray(r.items)||r.items.length>100)return null;
 const positive=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0;
 const ids=new Set<number>();
 for(const i of r.items){
  if(!i||!positive(i.id)||ids.has(i.id)||!positive(i.opened_at)||!positive(i.last_seen_at)||i.last_seen_at<i.opened_at||!(i.resolved_at===null||positive(i.resolved_at)&&i.resolved_at===i.last_seen_at)||!(i.acknowledged_at===null||positive(i.acknowledged_at)&&i.acknowledged_at>=i.opened_at)||typeof i.reason_json!=='string'||i.reason_json.length>262144)return null;
  ids.add(i.id);
 }
 const notifications=r.notifications,health=r.health;
 if(!Array.isArray(notifications)||notifications.length>100||notifications.some(n=>!n||!positive(n.incident_id)||!positive(n.created_at)||!['OPENED','RESOLVED'].includes(n.event_kind)))return null;
 if(health!==null&&(!health||typeof health!=='object'||!positive((health as any).observed_at)||!['OPENED','ONGOING','RESOLVED','CLEAR','UNAVAILABLE'].includes((health as any).outcome)))return null;
 const inbox=r.inbox;
 if(!Array.isArray(inbox)||inbox.length>100||inbox.some(n=>!n||!positive(n.incident_id)||!positive(n.received_at)||!['OPENED','RESOLVED'].includes(n.event_kind)))return null;
 const exhausted=r.exhausted;
 if(!Array.isArray(exhausted)||exhausted.length>100||exhausted.some(n=>!n||!positive(n.incident_id)||!positive(n.next_at)||n.attempts!==5||![0,1].includes(n.retry_available)||!['OPENED','RESOLVED'].includes(n.event_kind)))return null;
 return {exhausted,items:r.items,workerConfigured:r.workerConfigured,notifications,inbox,health:health as {observed_at:number;outcome:string}|null};
}
export function PaperIncidentHistoryPanel({ownerId}:{key?:string;ownerId:string}){
 const [retry,setRetry]=useState<Exhausted|null>(null);
 const [data,setData]=useState<ReturnType<typeof parseIncidentHistory>>(null);
 const [refresh,setRefresh]=useState(0),[selected,setSelected]=useState<Incident|null>(null),[message,setMessage]=useState('');
 useEffect(()=>{
  const c=new AbortController();setData(null);setSelected(null);setRetry(null);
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
 useEffect(()=>{
  if(!retry)return;
  const c=new AbortController();
  void(async()=>{try{
   const res=await apiFetch('/api/auth/paper-breach-delivery/'+retry.incident_id+'/retry',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({eventKind:retry.event_kind,expectedNextAt:retry.next_at}),signal:c.signal});
   const raw=await res.json();
   if(!c.signal.aborted)setMessage(res.ok&&raw.status==='OK'&&raw.orderAuthorized===false&&raw.liveExecutionAuthorized===false?'Local retry queued; delivery not yet confirmed.':'Retry rejected or stale.');
  }catch{if(!c.signal.aborted)setMessage('Retry outcome unavailable. Refresh.');}
  finally{if(!c.signal.aborted)setRefresh(v=>v+1);}})();
  return ()=>c.abort();
 },[retry,ownerId]);
 return <section className="border border-slate-700 rounded p-3 text-xs space-y-2">
 <h3 className="font-semibold">Persistent paper breach history</h3>
 <button type="button" disabled={!!selected||!!retry} onClick={()=>setRefresh(v=>v+1)}>Refresh incident history</button>
 <p>Latest 100 incidents, open first. Acknowledgment does not resolve a breach or release capital.</p>
 {message&&<p role="status">{message}</p>}
 {!data?<p>History unavailable or loading.</p>:<>
 <p>Worker configuration: {data.workerConfigured?'enabled (runtime health unverified)':'disabled'}</p>
 <p>Last worker observation: {data.health?new Date(data.health.observed_at).toISOString()+' · '+data.health.outcome:'Not recorded'}. This is historical evidence, not a liveness guarantee.</p>
 <p>Observation age at render: {data.health?Math.max(0,Math.floor((Date.now()-data.health.observed_at)/1000))+' seconds':'unknown'}. Refresh for current evidence; owner scan intervals vary.</p>
 <details open><summary>Delivered local inbox ({data.inbox.length})</summary>{data.inbox.map(n=><p key={n.incident_id+':'+n.event_kind}>Incident {n.incident_id} · {n.event_kind} · {new Date(n.received_at).toISOString()}</p>)}</details>
 <details><summary>Local notification events ({data.notifications.length})</summary>{data.notifications.map(n=><p key={n.incident_id+':'+n.event_kind}>Incident {n.incident_id} · {n.event_kind} · {new Date(n.created_at).toISOString()}</p>)}</details>
 <details open><summary>Exhausted local deliveries ({data.exhausted.length})</summary>{data.exhausted.map(n=><div key={n.incident_id+':'+n.event_kind}>Incident {n.incident_id} · {n.event_kind} · {n.attempts} failed attempts {n.retry_available===1?<button type="button" disabled={!!selected||!!retry} onClick={()=>setRetry(n)}>Queue one recovery cycle</button>:<span>Recovery cycle exhausted</span>}</div>)}</details>
 {data.items.length===0&&<p>No recorded incidents.</p>}
 {data.items.map(i=><div key={i.id} className="border rounded p-2"><p>Incident {i.id} · {i.resolved_at===null?'OPEN':'RESOLVED'} · {i.acknowledged_at===null?'Unacknowledged':'Acknowledged'}</p><p>Opened {new Date(i.opened_at).toISOString()} · Last observed {new Date(i.last_seen_at).toISOString()}</p><details><summary>Last breach evidence</summary><pre className="whitespace-pre-wrap break-all">{i.reason_json}</pre></details>{i.resolved_at===null&&i.acknowledged_at===null&&<button type="button" disabled={!!selected||!!retry} onClick={()=>setSelected(i)}>Acknowledge incident</button>}</div>)}
 </>}
 </section>;
}
