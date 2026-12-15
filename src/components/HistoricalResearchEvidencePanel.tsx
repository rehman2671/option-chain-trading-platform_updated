import React,{useRef,useState,useEffect} from 'react';
import {inspectResearchEvidence,MAX_RESEARCH_EVIDENCE_BYTES,type ResearchDashboardEvidence} from '../lib/researchEvidenceDashboard.js';

export function HistoricalResearchEvidencePanel(){
 const [file,setFile]=useState<File|null>(null),[pin,setPin]=useState(''),[revision,setRevision]=useState('');
 const [result,setResult]=useState<ResearchDashboardEvidence|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const sequence=useRef(0),input=useRef<HTMLInputElement>(null);
 const invalidate=()=>{sequence.current++;setResult(null);setError('');setBusy(false);};
 useEffect(()=>()=>{sequence.current++;},[]);
 const verify=async()=>{
  invalidate();const current=sequence.current;
  if(!file)return;
  if(file.size>MAX_RESEARCH_EVIDENCE_BYTES){setError('Evidence exceeds 5 MiB.');return;}
  setBusy(true);
  try{const r=await inspectResearchEvidence(await file.text(),pin.trim(),revision.trim());
   if(sequence.current===current)setResult(r);
  }catch{if(sequence.current===current)setError('Verification failed. Check the file, independently retained pins, and secure browser context.');}
  finally{if(sequence.current===current)setBusy(false);}
 };
 const download=()=>{
  if(!result)return;
  const url=URL.createObjectURL(new Blob([result.json],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='phase79-evidence-'+result.envelopeSha256.slice(0,12)+'.json';a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const field='block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100';
 return <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/50 p-4">
  <h3 className="text-sm font-bold text-slate-100">Historical calibration evidence</h3>
  <p className="text-xs text-amber-300">Research only. Browser-local integrity review of an offline Phase79 aggregate export. No data upload, replay, strategy activation, or broker action. Hash matching is not source authentication or verified profitability.</p>
  <label className="block space-y-1 text-xs text-slate-300">Offline aggregate evidence JSON (maximum 5 MiB)
   <input ref={input} type="file" accept=".json,application/json" className={field} onChange={e=>{invalidate();setFile(e.target.files?.[0]??null);}}/>
  </label>
  <label className="block space-y-1 text-xs text-slate-300">Independently retained envelope SHA-256
   <input className={field} value={pin} maxLength={64} autoComplete="off" spellCheck={false} onChange={e=>{invalidate();setPin(e.target.value);}}/>
  </label>
  <label className="block space-y-1 text-xs text-slate-300">Independently retained declared engine revision
   <input className={field} value={revision} maxLength={40} autoComplete="off" spellCheck={false} onChange={e=>{invalidate();setRevision(e.target.value);}}/>
  </label>
  <div className="flex flex-wrap gap-2">
   <button type="button" className="rounded-lg bg-cyan-800 px-3 py-2 text-xs text-white disabled:opacity-50" disabled={busy||!file||!/^[0-9a-f]{64}$/.test(pin.trim())||!/^[0-9a-f]{40}$/.test(revision.trim())} onClick={verify}>{busy?'Checking integrity…':'Verify aggregate evidence'}</button>
   <button type="button" className="rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-200" onClick={()=>{invalidate();setFile(null);setPin('');setRevision('');if(input.current)input.current.value='';}}>Clear local evidence</button>
   {result&&<button type="button" className="rounded-lg border border-cyan-700 px-3 py-2 text-xs text-cyan-200" onClick={download}>Download checked original JSON</button>}
  </div>
  {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
  {result&&<div className="space-y-3" aria-live="polite">
   <p className="text-xs text-cyan-200">Envelope integrity matched. Historical replay and source identity NOT verified.</p>
   <p className="break-all text-xs text-slate-400">Revision: {result.revision} · {result.datasetKind} · {result.reportStatus}</p>
   <div className="grid grid-cols-3 gap-2 text-xs text-slate-200">
    {[['Listed pairs',result.originalPairs],['Claimed entries',result.entryPairs],['Missing entry asks',result.missingAskPairs]].map(([name,value])=><div key={name} className="rounded border border-slate-800 p-2"><div className="text-slate-400">{name}</div><strong>{value}</strong></div>)}
   </div>
   {result.rows.length===0?<p className="text-xs text-slate-400">No consolidated calibration report in this export.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-xs text-slate-200">
    <caption className="mb-2 text-left text-slate-400">Descriptive calibration minima by horizon and side; not trading readiness.</caption>
    <thead className="text-slate-400"><tr>{['Horizon','Side','Training candidate','Joint folds','Inner minima','Outer minima','Research minima'].map(t=><th scope="col" key={t} className="p-2">{t}</th>)}</tr></thead>
    <tbody>{result.rows.map(r=><tr key={r.horizon+r.side} className="border-t border-slate-800"><td className="p-2">{r.horizon}</td><td>{r.side}</td><td>{r.candidateId??'None'}</td><td>{r.jointInnerFolds}/{r.configuredFolds}</td><td>{r.innerStatus==='DESCRIPTIVE_INNER_MINIMA_MET'?'Met':'Not met'}</td><td>{r.outerStatus==='DESCRIPTIVE_OUTER_MINIMA_MET'?'Met':'Not met'}</td><td>{r.status==='DESCRIPTIVE_RESEARCH_MINIMA_MET'?'Met':'Not met'}</td></tr>)}</tbody>
   </table></div>}
  </div>}
 </section>;
}
