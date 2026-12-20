import React,{useEffect,useState} from 'react';
import {apiFetch} from '../lib/api.js';
import {describePaperPortfolioBreach,type PaperPortfolioBreachReport} from '../lib/paperPortfolioBreach.js';
import {parseStoredAdmissionPolicy} from './PaperCapitalAdmissionPanel.js';
import type {PaperReservationSnapshot} from '../lib/paperPortfolioReservations.js';
export function parsePortfolioBreach(raw:unknown,snapshot:PaperReservationSnapshot|null):PaperPortfolioBreachReport|null{
 const stored=parseStoredAdmissionPolicy(raw);
 if(stored===undefined||!snapshot||!raw||typeof raw!=='object')return null;
 const expected=describePaperPortfolioBreach(snapshot,stored);
 return JSON.stringify(expected)===JSON.stringify((raw as {portfolioBreach?:unknown}).portfolioBreach)?expected:null;
}
export function PaperPortfolioBreachPanel({ownerId,parse,busy,onReview}:{key?:string;ownerId:string;parse:(raw:unknown)=>PaperPortfolioBreachReport|null;busy:boolean;onReview:(id:string)=>void}){
 const [report,setReport]=useState<PaperPortfolioBreachReport|null>(null);
 const [enabled,setEnabled]=useState(true);
 useEffect(()=>{
  setReport(null);if(!enabled||busy)return;
  let active=true;let pending:AbortController|null=null;
  const refresh=async()=>{
   if(pending)return;
   setReport(null);
   const c=new AbortController();pending=c;
   const timeout=setTimeout(()=>c.abort(),10000);
   try{
    const res=await apiFetch('/api/auth/positional-paper',{signal:c.signal});
    if(!res.ok)throw Error('unavailable');
    const raw=await res.json();if(active&&!c.signal.aborted)setReport(parse(raw));
   }catch{if(active)setReport(null);}
   finally{clearTimeout(timeout);pending=null;}
  };
  void refresh();const timer=setInterval(()=>void refresh(),30000);
  return ()=>{active=false;clearInterval(timer);pending?.abort();};
 },[ownerId,enabled,busy,parse]);
 return <section className="border border-slate-700 rounded p-3 text-xs space-y-2">
  <h3 className="font-semibold">Portfolio budget monitoring</h3>
  <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Refresh every 30 seconds while panel is open</label>
  <p>Read-only monitoring; no automatic exits, capital release or live execution. Opening checks remain server-side.</p>
  {!report?<p role="status">Monitoring paused, refreshing or evidence unavailable.</p>:<p role="status">{report.status.replaceAll('_',' ')}</p>}
  {report&&'limits' in report&&<>
   <p>Evaluated: {report.asOf} · Unknown modeled stress: {report.unknownStressCount}</p>
   <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Limit</th><th>Used (paise)</th><th>Headroom</th><th>Excess</th></tr></thead><tbody>{report.limits.map(r=><tr key={r.kind+':'+r.id}><td>{r.kind} {r.id}</td><td>{r.usedPaise}</td><td>{r.headroomPaise}</td><td>{r.excessPaise}</td></tr>)}</tbody></table></div>
   <h4>Controlled recovery review</h4>
   {report.recovery.map(r=><div key={r.scenarioId}><button type="button" disabled={busy} className="underline" onClick={()=>onReview(r.scenarioId)}>{r.scenarioId} — refresh journal</button> · revision {r.revision} · {r.reviewReasons.join(', ')}</div>)}
  </>}
 </section>;
}
