import React,{useEffect,useState,useRef} from 'react';
import {apiFetch} from '../lib/api.js';
import {parseRecoveryResponse,parseRecoveryAction,recoveryActionEligibility,type RecoveryView} from '../lib/brokerRecoveryView.js';

// Key the entire request/state lifecycle by owner, not just the refresh effect.
export const BrokerPreparationRecoveryPanel:React.FC<{ownerId:string}>=({ownerId})=><OwnerRecoveryPanel key={ownerId} ownerId={ownerId}/>;
const OwnerRecoveryPanel:React.FC<{ownerId:string}>=({ownerId})=>{
 const [view,setView]=useState<RecoveryView|null>(null);
 const [status,setStatus]=useState<'IDLE'|'LOADING'|'UNAVAILABLE'>('IDLE');
 const [checkedAt,setCheckedAt]=useState<number|null>(null);
 const request=useRef<AbortController|null>(null);
 const mutation=useRef<AbortController|null>(null);
 const [busy,setBusy]=useState(false);
 const [outcome,setOutcome]=useState<string|null>(null);
 const refresh=async()=>{
  if(mutation.current)return;
  request.current?.abort();
  const controller=new AbortController();request.current=controller;
  setView(null);setCheckedAt(null);setStatus('LOADING');
  try{
   const res=await apiFetch('/api/auth/broker-preparation/recovery',{signal:controller.signal});
   if(!res.ok)throw Error('Recovery unavailable');
   const parsed=parseRecoveryResponse(await res.json());
   if(!parsed||parsed.status==='UNKNOWN')throw Error('Recovery unavailable');
   if(!controller.signal.aborted){setView(parsed);setCheckedAt(Date.now());setStatus('IDLE');}
  }catch{if(!controller.signal.aborted){setView(null);setStatus('UNAVAILABLE');}}
 };
 const act=async(intentId:string,kind:'reconcile'|'capital-review')=>{
  if(mutation.current||status==='LOADING'||view?.status!=='REVIEW_REQUIRED')return;
  const selected=view.items.find(r=>r.intentId===intentId);
  if(!selected)return;
  const eligible=recoveryActionEligibility(selected,view);
  if(kind==='reconcile'?!eligible.reconcile:!eligible.capitalReview)return;
  const controller=new AbortController();mutation.current=controller;setBusy(true);setOutcome(null);
  try{
   const res=await apiFetch('/api/auth/broker-preparation/recovery/'+encodeURIComponent(intentId)+'/'+kind,{method:'POST',signal:controller.signal});
   if(!res.ok)throw Error('Unavailable');
   const parsed=parseRecoveryAction(await res.json(),kind);
   if(!parsed)throw Error('Invalid response');
   if(!controller.signal.aborted)setOutcome(parsed.message);
  }catch{if(!controller.signal.aborted)setOutcome('Action outcome unconfirmed. Capital remains reserved; refresh the journal.');}
  finally{
   if(mutation.current===controller){mutation.current=null;setBusy(false);if(!controller.signal.aborted)void refresh();}
  }
 };
 useEffect(()=>{
  setView(null);setCheckedAt(null);setStatus('IDLE');setOutcome(null);setBusy(false);
  void refresh();
  return ()=>{request.current?.abort();mutation.current?.abort();mutation.current=null;};
 },[ownerId]);
 return <section className="bg-slate-900 border border-slate-700 rounded-2xl p-4 space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h3 className="text-sm font-bold text-slate-100">Broker preparation recovery</h3>
    <p className="text-xs text-slate-400">Owner-scoped local journal • Native read-only evidence review • Not live broker exposure</p></div>
   <button type="button" disabled={status==='LOADING'||busy} onClick={()=>void refresh()}
    className="px-3 py-2 text-xs rounded-lg border border-slate-600 text-slate-100 disabled:opacity-50">
    {status==='LOADING'?'Checking…':'Refresh recovery'}</button>
  </div>
  {outcome&&<p role="status" className="text-xs text-amber-300">{outcome}</p>}
  {status==='UNAVAILABLE'&&<p role="alert" className="text-xs text-amber-300">Recovery unavailable or access not established. Do not assume there are no pending orders or reservations.</p>}
  {view&&<p role="status" className="text-xs text-amber-300">Native evidence receipt: {({
   EMPTY:'No local candidate or receipt recorded',
   LOCAL_RECEIPT_MATCHED:'Original local receipt matches candidate (not independent broker certification)',
   LEGACY_RECEIPT_MISSING:'Legacy candidate has no original receipt; independent review required',
   REVIEW_REQUIRED:'Receipt mismatch or orphan; independent review required',
   UNKNOWN:'Receipt state unavailable; do not infer absence or release eligibility'
  } as const)[view.nativeReceiptStatus]}.</p>}
  {view&&<p role="status" className="text-xs text-amber-300">Terminal evidence: {({
   EMPTY:'No terminal intent recorded',
   LOCAL_RECEIPTS_LINKED:'Original receipt metadata linked (not independent broker certification)',
   LEGACY_RECEIPT_MISSING:'One or more terminal intents lack original receipts; independent review required',
   REVIEW_REQUIRED:'Terminal evidence inconsistent; independent review required',
   UNKNOWN:'Terminal receipt state unavailable'
  } as const)[view.terminalReceiptStatus]}.</p>}
  {view?.status==='EMPTY'&&<p className="text-xs text-slate-300">No records in this owner’s preparation journal at last check. This does not establish broker account flatness.</p>}
  {view?.status==='REVIEW_REQUIRED'&&<div className="overflow-x-auto">
   <table className="w-full text-xs text-left">
    <thead className="text-slate-400"><tr>{['Intent','Journal state','Review required','Filled units','Reserved','Reservation','Evidence review'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead>
    <tbody>{view.items.map(r=><tr className="border-t border-slate-700" key={r.intentId}>
     <td className="p-2 font-mono">{r.intentId}</td><td className="p-2">{r.intentState??'Unknown'}</td>
     <td className="p-2 text-amber-300">{r.disposition.replaceAll('_',' ')}</td>
     <td className="p-2">{r.filledQuantity??'Unknown'}</td><td className="p-2">{r.reservedPaise===null?'Unknown':(r.reservedPaise/100).toLocaleString('en-IN',{style:'currency',currency:'INR'})}</td>
     <td className="p-2">{r.reservationState??'Unknown'}</td>
     <td className="p-2 space-y-1">{recoveryActionEligibility(r,view).reconcile&&<button type="button" disabled={busy||status==='LOADING'} className="block border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void act(r.intentId,'reconcile')}>Reconcile evidence</button>}
     {recoveryActionEligibility(r,view).capitalReview&&<button type="button" disabled={busy||status==='LOADING'} className="block border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void act(r.intentId,'capital-review')}>Review zero-fill capital</button>}</td>
    </tr>)}</tbody>
   </table>
  </div>}
  {checkedAt!==null&&<p className="text-xs text-slate-500">Local review checked {new Date(checkedAt).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'})} IST. Refresh before relying on this view.</p>}
  <p className="text-xs text-slate-400">No retry, order placement, account-flat certification, or capital release is available from this panel.</p>
 </section>;
};
