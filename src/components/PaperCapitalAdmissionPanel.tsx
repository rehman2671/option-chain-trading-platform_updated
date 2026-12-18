import React,{useEffect,useRef,useState} from 'react';
import {validPaperAdmissionPolicy,type PaperAdmissionPolicy} from '../lib/paperCapitalAdmission.js';
import {apiFetch} from '../lib/api.js';
export type StoredAdmissionPolicy={policy:PaperAdmissionPolicy;policyHash:string};
export function parseStoredAdmissionPolicy(raw:unknown):StoredAdmissionPolicy|null|undefined{
 if(!raw||typeof raw!=='object'||!Object.hasOwn(raw,'admissionPolicy'))return undefined;
 const x=(raw as {admissionPolicy:unknown}).admissionPolicy;
 if(x===null)return null;
 if(!x||typeof x!=='object'||Object.keys(x).length!==2)return undefined;
 const r=x as StoredAdmissionPolicy;
 return validPaperAdmissionPolicy(r.policy)&&typeof r.policyHash==='string'&&/^[a-f0-9]{64}$/.test(r.policyHash)?r:undefined;
}
const fields=[['capitalPaise','Hypothetical capital'],['maximumTotalDebitPaise','Total debit ceiling'],['maximumHorizonDebitPaise','Per-horizon ceiling'],['maximumPositionDebitPaise','Per-position ceiling'],['maximumFullPremiumLossPaise','Full premium loss ceiling']] as const;
type Field=typeof fields[number][0];
export function PaperCapitalAdmissionPanel({stored,busy,onRefresh}:{stored:StoredAdmissionPolicy|null|undefined;busy:boolean;onRefresh:()=>void}){
 const [draft,setDraft]=useState<Record<Field,string>>(()=>Object.fromEntries(fields.map(([k])=>[k,''])) as Record<Field,string>);
 const [confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false),[message,setMessage]=useState('');
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>()=>pending.current?.abort(),[]);
 const policy=Object.fromEntries(fields.map(([k])=>[k,/^\d{1,13}$/.test(draft[k])?Number(draft[k]):NaN]));
 const save=async()=>{
  if(pending.current||busy||stored!==null||!confirmed||!validPaperAdmissionPolicy(policy))return;
  const c=new AbortController();pending.current=c;setSaving(true);setMessage('');
  try{
   const res=await apiFetch('/api/auth/positional-paper-admission-policy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(policy),signal:c.signal});
   if(!res.ok)throw Error('rejected');
   const raw=await res.json();
   if(raw.status!=='OK'||raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||!validPaperAdmissionPolicy(raw.policy)||fields.some(([k])=>raw.policy[k]!==policy[k])||!/^[a-f0-9]{64}$/.test(raw.policyHash))throw Error('unconfirmed');
   if(!c.signal.aborted){setMessage('Policy stored. Refreshing owner snapshot.');onRefresh();}
  }catch{if(!c.signal.aborted)setMessage('Policy rejected or outcome unconfirmed. Refresh before retrying.');}
  finally{if(!c.signal.aborted){pending.current=null;setSaving(false);}}
 };
 return <section className="border border-slate-700 rounded p-3 text-xs space-y-2">
  <h3 className="font-semibold">Atomic hypothetical capital admission</h3>
  <p className="text-amber-300">Opt-in, create-once policy for this owner's positional journal. New openings use the latest server reservation in a write transaction. Full premium loss is assumed for the hard ceiling; no funded account, broker margin, fees, or live order authority.</p>
  {stored===undefined?<p>Policy snapshot unavailable. Refresh to check.</p>:stored?<><p>Configured — no policy edits or removal through this interface.</p><dl>{fields.map(([k,label])=><div key={k}><dt>{label}</dt><dd>{stored.policy[k]} paise</dd></div>)}</dl></>:<>
   <p>Not configured. Existing independent simulation mode remains available. Enter all ceilings in integer paise.</p>
   <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{fields.map(([k,label])=><label key={k}>{label}<input className="block w-full border rounded bg-slate-950 p-2" inputMode="numeric" maxLength={13} disabled={busy||saving} value={draft[k]} onChange={e=>{setConfirmed(false);setDraft({...draft,[k]:e.target.value});}}/></label>)}</div>
   <label><input type="checkbox" disabled={busy||saving} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I understand the policy cannot be edited or removed through this API.</label>
   <button type="button" className="block border rounded p-2 disabled:opacity-50" disabled={busy||saving||!confirmed||!validPaperAdmissionPolicy(policy)} onClick={()=>void save()}>Configure hypothetical admission policy</button>
  </>}
  {message&&<p role="status">{message}</p>}
 </section>;
}
