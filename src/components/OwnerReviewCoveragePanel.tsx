import React,{useEffect,useState} from 'react';
import {apiFetch} from '../lib/api.js';
import {parseOwnerReviewCoverage,type OwnerReviewCoverage} from '../lib/ownerReviewCoverage.js';

/** On-demand owner-only evidence; no mutation, polling or trading authority. */
export function OwnerReviewCoveragePanel(){
 const [revision,setRevision]=useState(0);
 const [result,setResult]=useState<{revision:number;coverage:OwnerReviewCoverage|null}|null>(null);
 useEffect(()=>{
  const controller=new AbortController();
  void (async()=>{
   let coverage:OwnerReviewCoverage|null=null;
   try{
    const response=await apiFetch('/api/paper-trading/owner-review-coverage',{signal:controller.signal});
    if(response.status===200||response.status===409)
     coverage=parseOwnerReviewCoverage(await response.json(),response.status);
   }catch{/* Do not retain previously successful counts after failure. */}
   if(!controller.signal.aborted)setResult({revision,coverage});
  })();
  return ()=>controller.abort();
 },[revision]);
 const current=result?.revision===revision?result:null;
 const coverage=current?.coverage;
 return <section aria-label="Owner modeled review coverage" className="space-y-2 border-t border-slate-800 pt-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h4 className="font-semibold text-slate-100">Owner modeled review coverage</h4>
   <button type="button" className="text-cyan-300 underline" onClick={()=>setRevision(n=>n+1)}>Refresh coverage</button>
  </div>
  <p className="text-slate-400">Read-only snapshot of local receipt backfill. This is not ownership verification of legacy quant reviews, broker settlement, actual fees, or authorization to trade or release capital.</p>
  {!current?<p role="status">Loading review coverage…</p>:!coverage?<p role="status" className="text-amber-300">Coverage unavailable. Refresh to retry.</p>:<>
   <p role="status" className={coverage.status==='CONFLICT'?'text-rose-300':coverage.status==='INCOMPLETE'?'text-amber-300':'text-slate-300'}>
    {coverage.status==='CONFLICT'?'Review evidence conflict or orphan detected. No automatic repair.':coverage.status==='INCOMPLETE'?'Backfill incomplete. Refresh for a new snapshot.':coverage.receiptCount===0?'No local receipts or projections.':'All currently recorded local receipts match their projections.'}
   </p>
   <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
    <div><dt>Receipts</dt><dd>{coverage.receiptCount}</dd></div>
    <div><dt>Matching</dt><dd>{coverage.matchingCount}</dd></div>
    <div><dt>Missing</dt><dd>{coverage.missingCount}</dd></div>
    <div><dt>Conflicting</dt><dd>{coverage.conflictCount}</dd></div>
    <div><dt>Orphan projections</dt><dd>{coverage.orphanCount}</dd></div>
   </dl>
  </>}
 </section>;
}
