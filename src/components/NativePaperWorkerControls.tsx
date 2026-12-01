import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';
type WorkerStatus={enabled:boolean;configured:boolean;attempts:number;successes:number;maxAttempts:number;intervalSeconds:number;expiresAt:number|null;lastStatus:string};
export function parseNativePaperWorkerStatus(raw:unknown):WorkerStatus|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as Record<string,any>;
 if(r.status!=='OK'||r.mode!=='NATIVE_PAPER_OBSERVATION_WORKER_ONLY'||r.orderAuthorized!==false||r.liveExecutionAuthorized!==false||r.journalMutated!==false||r.brokerFillVerified!==false||
  typeof r.enabled!=='boolean'||typeof r.configured!=='boolean'||r.enabled&&!r.configured||r.intervalSeconds!==60||r.maxAttempts!==120||
  !Number.isSafeInteger(r.attempts)||r.attempts<0||r.attempts>120||!Number.isSafeInteger(r.successes)||r.successes<0||r.successes>r.attempts||
  !(r.expiresAt===null||Number.isSafeInteger(r.expiresAt)&&r.expiresAt>0)||typeof r.lastStatus!=='string'||!/^[A-Z_]{1,80}$/.test(r.lastStatus))return null;
 return {enabled:r.enabled,configured:r.configured,attempts:r.attempts,successes:r.successes,maxAttempts:r.maxAttempts,intervalSeconds:r.intervalSeconds,expiresAt:r.expiresAt,lastStatus:r.lastStatus};
}
export const NativePaperWorkerControls:React.FC<{scenarioId:string;ownerId:string;captureAllowed:boolean}>=({scenarioId,ownerId,captureAllowed})=>{
 const [status,setStatus]=useState<WorkerStatus|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef<AbortController|null>(null);
 const load=async(enabled?:boolean)=>{
  if(request.current||enabled===true&&!captureAllowed)return;
  const c=new AbortController();request.current=c;setBusy(true);setError('');
  try{
   const url='/api/auth/positional-paper/'+encodeURIComponent(scenarioId)+'/native-worker';
   const res=await apiFetch(url,enabled===undefined?{signal:c.signal}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled}),signal:c.signal});
   if(!res.ok)throw Error('unconfirmed');
   const parsed=parseNativePaperWorkerStatus(await res.json());if(!parsed)throw Error('invalid');
   if(!c.signal.aborted)setStatus(parsed);
  }catch{if(!c.signal.aborted){setStatus(null);setError('Worker disabled, unavailable or outcome unconfirmed. Refresh status; do not assume it has stopped.');}}
  finally{if(request.current===c){request.current=null;setBusy(false);}}
 };
 useEffect(()=>{setStatus(null);setBusy(false);void load();return ()=>{request.current?.abort();request.current=null;};},[ownerId,scenarioId]);
 return <div className="border border-slate-700 rounded p-3 space-y-2">
  <h4 className="font-semibold">Automatic native observation capture</h4>
  <p>Read-only quote capture, not auto-trading. One attempt per minute when eligible, at most 120 attempts or eight hours per opt-in. Requires configured deployment, owner binding and open declared session. Re-arm after restart.</p>
  {status&&<p role="status">{status.enabled?'Enabled':'Not enabled'} · {status.lastStatus} · {status.successes}/{status.attempts} captured/attempted{status.expiresAt!==null?' · expires '+new Date(status.expiresAt).toISOString():''}</p>}
  {error&&<p role="status" className="text-amber-300">{error}</p>}
  <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!captureAllowed||!status?.configured||status.enabled} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void load(true)}>Enable observation capture</button><button type="button" disabled={busy} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void load(false)}>Stop capture</button><button type="button" disabled={busy} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void load()}>Refresh worker status</button></div>
 </div>;
};
