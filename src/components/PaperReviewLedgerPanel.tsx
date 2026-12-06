import React,{useEffect,useState} from 'react';
import {apiFetch} from '../lib/api.js';
import {parsePaperReviewLedger,type PaperReviewLedgerPage} from '../lib/paperReviewLedger.js';

const PAGE_SIZE=20;
const money=(n:number)=>n.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const localDate=(s:string)=>new Date(s).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
/** Read-only historical receipts; no live order or risk control in this view. */
export function PaperReviewLedgerPanel(){
 const [offset,setOffset]=useState(0);
 const [snapshot,setSnapshot]=useState<string|undefined>(undefined);
 const [refresh,setRefresh]=useState(0);
 const [result,setResult]=useState<{offset:number;refresh:number;page:PaperReviewLedgerPage|null;changed:boolean}|null>(null);
 useEffect(()=>{
  const controller=new AbortController();
  void (async()=>{
   let page:PaperReviewLedgerPage|null=null;let changed=false;
   try{
    const response=await apiFetch('/api/paper-trading/review-ledger?limit='+PAGE_SIZE+'&offset='+offset+(snapshot?'&snapshot='+snapshot:''),{signal:controller.signal});
    if(response.ok)page=parsePaperReviewLedger(await response.json(),PAGE_SIZE,offset,snapshot);
    else if(response.status===409)changed=true;
   }catch{/* Never display old page as current after a failed read. */}
   if(!controller.signal.aborted)setResult({offset,refresh,page,changed});
  })();
  return ()=>controller.abort();
 },[offset,refresh,snapshot]);
 const current=result?.offset===offset&&result.refresh===refresh?result:null;
 const page=current?.page;
 return <section aria-label="Historical modeled settlement ledger" className="space-y-2 border-t border-slate-800 pt-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h4 className="font-semibold text-slate-100">Detailed historical settlement receipts</h4>
   <button type="button" className="underline text-cyan-300" onClick={()=>{setSnapshot(undefined);setOffset(0);setRefresh(n=>n+1);}}>Refresh from first page</button>
  </div>
  <p className="text-slate-400">Gross modeled P&amp;L, before unverified fees. Historical review state is not proof of current review ownership or broker settlement. Receipts can survive portfolio reset. Navigation checks the same receipt snapshot. If history changes, refresh from the first page.</p>
  {!current?<p role="status">Loading settlement receipts…</p>:!page?<p role="status" className="text-amber-300">{current.changed?'Settlement history changed. Refresh from first page to continue.':'Settlement ledger unavailable. Refresh to retry.'}</p>:<>
   {page.items.length===0?<p role="status">{page.totalRows===0?'No durable settlement receipts recorded.':'No receipts in this page.'}</p>:
    <div className="overflow-x-auto"><table className="w-full text-left text-xs">
     <thead><tr className="text-slate-400 border-b border-slate-800"><th scope="col">Position / strategy</th><th scope="col">Opened / closed (IST)</th><th scope="col">Entry / exit</th><th scope="col">Modeled gross P&amp;L</th><th scope="col">Reason / historical review</th></tr></thead>
     <tbody>{page.items.map(r=><tr key={JSON.stringify([r.positionId,r.openedAt])} className="border-b border-slate-800">
      <td className="p-2 break-words">{r.symbol} · {r.strategyName}{r.legLabel?' · '+r.legLabel:''}<div className="text-slate-500">{r.positionId}</div></td>
      <td className="p-2 whitespace-nowrap">{localDate(r.openedAt)}<div>{localDate(r.closedAt)}</div></td>
      <td className="p-2 whitespace-nowrap">₹{money(r.entryPrice)}<div>₹{money(r.exitPrice)}</div></td>
      <td className={'p-2 whitespace-nowrap '+(r.modeledGrossPnl<0?'text-rose-300':'text-emerald-300')}>₹{money(r.modeledGrossPnl)}</td>
      <td className="p-2 break-words">{r.reason}<div className={r.historicalReviewState==='PENDING'?'text-amber-300':'text-slate-400'}>{r.historicalReviewState==='PENDING'?'Pending':'Historical match recorded'}</div></td>
     </tr>)}</tbody>
    </table></div>}
   <div className="flex items-center justify-between gap-2">
    <button type="button" disabled={offset===0} onClick={()=>{setSnapshot(page.snapshotHash);setOffset(n=>Math.max(0,n-PAGE_SIZE));}} className="underline disabled:opacity-40">Previous</button>
    <span>{page.items.length?offset+1:0}–{page.items.length?offset+page.items.length:0} of {page.totalRows} receipts</span>
    <button type="button" disabled={!page.hasMore} onClick={()=>{setSnapshot(page.snapshotHash);setOffset(n=>n+PAGE_SIZE);}} className="underline disabled:opacity-40">Next</button>
   </div>
  </>}
 </section>;
}
