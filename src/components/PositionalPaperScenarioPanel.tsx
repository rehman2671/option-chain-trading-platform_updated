import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';
type Item={scenarioId:string;revision?:number;horizon?:string;optionType?:string;status:string};
type Report={status:string;paperRemainingQuantity:number;openExitRequestQuantity:number;simulatedStressedLossINR:number|null;reasons:string[]};
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const safe=(x:unknown)=>object(x)&&x.mode==='OFFLINE_PAPER_ONLY'&&x.orderAuthorized===false&&x.liveExecutionAuthorized===false&&x.brokerAuthenticated===false&&x.status==='OK';
const identifier=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const qty=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export function parsePositionalPaperList(raw:unknown):Item[]|null{
 if(!safe(raw)||!object(raw)||!Array.isArray(raw.items)||raw.items.length>100)return null;
 const items:Item[]=[],seen=new Set<string>();
 for(const row of raw.items){
  if(!object(row)||!identifier(row.scenarioId)||seen.has(row.scenarioId)||!['STORED_SIMULATION','UNAVAILABLE'].includes(row.status))return null;
  seen.add(row.scenarioId);
  if(row.status==='STORED_SIMULATION'&&(!qty(row.revision)||row.revision<1||row.revision>256||!['1W','2W','4W','8W'].includes(row.horizon)||!['CE','PE'].includes(row.optionType)))return null;
  items.push(row.status==='UNAVAILABLE'?{scenarioId:row.scenarioId,status:'UNAVAILABLE'}:{scenarioId:row.scenarioId,status:row.status,revision:row.revision,horizon:row.horizon,optionType:row.optionType});
 }
 return items;
}
export function parsePositionalPaperReport(raw:unknown,id:string):Report|null{
 if(!safe(raw)||!object(raw)||raw.scenarioId!==id||!object(raw.report))return null;
 const r=raw.report;
 if(r.mode!=='OFFLINE_PAPER_ONLY'||r.executionAuthorized!==false||r.productionSafe!==false||r.brokerAuthenticated!==false||r.brokerStopInstalled!==false||r.orderInstruction!==null||
  !['WAITING_FOR_RECONCILIATION','BLOCKED_PROTECTION','EXIT_REVIEW','RECONCILED_PAPER_HOLD','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT','PAPER_CLOSED_PENDING_RECONCILIATION','PAPER_CLOSED_RECONCILED'].includes(r.status)||
  !qty(r.paperRemainingQuantity)||!qty(r.openExitRequestQuantity)||
  !(r.simulatedStressedLossINR===null||typeof r.simulatedStressedLossINR==='number'&&Number.isFinite(r.simulatedStressedLossINR)&&r.simulatedStressedLossINR>=0)||
  !Array.isArray(r.reasons)||r.reasons.length>30||r.reasons.some((v:unknown)=>!identifier(v)))return null;
 return {status:r.status,paperRemainingQuantity:r.paperRemainingQuantity,openExitRequestQuantity:r.openExitRequestQuantity,simulatedStressedLossINR:r.simulatedStressedLossINR,reasons:r.reasons};
}
export const PositionalPaperScenarioPanel:React.FC<{ownerId:string}>=({ownerId})=>{
 const [items,setItems]=useState<Item[]|null>(null),[detail,setDetail]=useState<Report|null>(null),[error,setError]=useState(''),[selected,setSelected]=useState('');
 const pending=useRef<AbortController|null>(null);
 const request=async(id?:string)=>{
  pending.current?.abort();const controller=new AbortController();pending.current=controller;setError('');setDetail(null);
  if(!id){setItems(null);setSelected('');}else setSelected(id);
  try{
   const res=await apiFetch('/api/auth/positional-paper'+(id?'/'+encodeURIComponent(id):''),{signal:controller.signal});
   if(!res.ok)throw Error('unavailable');
   const raw:unknown=await res.json();
   if(controller.signal.aborted)return;
   if(id){const value=parsePositionalPaperReport(raw,id);if(!value)throw Error('invalid');setDetail(value);}
   else{const value=parsePositionalPaperList(raw);if(!value)throw Error('invalid');setItems(value);}
  }catch{if(!controller.signal.aborted)setError('Hypothetical scenario evidence unavailable. No execution authority.');}
 };
 useEffect(()=>{void request();return ()=>pending.current?.abort();},[ownerId]);
 return <section className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
  <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-100">Positional NRML paper scenarios</h2><button type="button" onClick={()=>void request()} className="border rounded px-3 py-1 text-xs">Refresh</button></div>
  <p className="text-xs text-amber-300">Owner-operated hypothetical 1/2/4/8-week research only. Not broker positions, verified exchange calendar, actual fills, or live stops. Existing MIS trading is separate.</p>
  {error&&<p role="status" className="text-xs text-amber-300">{error}</p>}
  {items===null&&!error&&<p className="text-xs text-slate-400">Loading scenario evidence…</p>}
  {items?.length===0&&<p className="text-xs text-slate-400">No stored scenarios. Explicit simulated scenario creation is available through the authenticated paper-scenario API.</p>}
  {items?.map(x=><div key={x.scenarioId} className="flex items-center justify-between gap-2 border-b border-slate-800 py-2 text-xs"><span>{x.scenarioId} · {x.horizon||'Unknown'} {x.optionType||''} · revision {x.revision??'—'}</span><button type="button" disabled={x.status!=='STORED_SIMULATION'} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void request(x.scenarioId)}>Review</button></div>)}
  {detail&&<div className="border border-slate-700 rounded p-3 text-xs space-y-2"><p className="font-semibold">{selected}: {detail.status}</p><p>Remaining simulated units: {detail.paperRemainingQuantity} · pending review units: {detail.openExitRequestQuantity}</p><p>Stressed scenario loss: {detail.simulatedStressedLossINR===null?'Unavailable':'₹'+detail.simulatedStressedLossINR.toLocaleString('en-IN')}</p>{detail.reasons.map(reason=><p key={reason} className="text-amber-300">{reason}</p>)}</div>}
 </section>;
}
