import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';
import {NativePaperRiskReviewPanel} from './NativePaperRiskReviewPanel.js';
import {NativePaperWorkerControls} from './NativePaperWorkerControls.js';
type Quote={revision:number;instrumentKey:string;snapshotAt:string;receivedAt:string;bid:number;ask:number;bidQty:number;askQty:number;fullResidualBidDepth:boolean};
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const pos=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const integer=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const timestamp=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
export function parseNativePaperObservationHistory(raw:unknown,id:string):Quote[]|null{
 if(!object(raw)||raw.status!=='OK'||raw.mode!=='PAPER_OBSERVATION_ONLY'||raw.scenarioId!==id||raw.historicalOnly!==true||
  raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||raw.brokerFillVerified!==false||raw.exchangeSourceIndependentlyAuthenticated!==false||
  raw.listingVerified!==false||raw.journalMutated!==false||!Array.isArray(raw.observations)||raw.observations.length>100)return null;
 const result:Quote[]=[];let previous=Infinity;
 for(const row of raw.observations){
  if(!object(row)||!integer(row.revision)||row.revision>256||!object(row.observation))return null;
  const q=row.observation;
  if(q.source!=='UPSTOX_FULL_MARKET_QUOTE_V3_DEPTH_D5'||typeof q.instrumentKey!=='string'||!/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(q.instrumentKey)||
   !timestamp(q.snapshotAt)||!timestamp(q.receivedAt)||!timestamp(q.lastTradeAt)||
   Date.parse(q.snapshotAt)>=previous||Date.parse(q.snapshotAt)>Date.parse(q.receivedAt)||Date.parse(q.lastTradeAt)>Date.parse(q.snapshotAt)||
   Date.parse(q.receivedAt)-Date.parse(q.snapshotAt)>10000||Date.parse(q.receivedAt)-Date.parse(q.lastTradeAt)>30000||
   !pos(q.bid)||!pos(q.ask)||q.bid>q.ask||!integer(q.bidQty)||!integer(q.askQty)||typeof q.fullResidualBidDepth!=='boolean')return null;
  previous=Date.parse(q.snapshotAt);
  result.push({revision:row.revision,instrumentKey:q.instrumentKey,snapshotAt:q.snapshotAt,receivedAt:q.receivedAt,bid:q.bid,ask:q.ask,bidQty:q.bidQty,askQty:q.askQty,fullResidualBidDepth:q.fullResidualBidDepth});
 }
 return result;
}
export const NativePaperObservationPanel:React.FC<{scenarioId:string;ownerId:string;captureAllowed:boolean}>=({scenarioId,ownerId,captureAllowed})=>{
 const [rows,setRows]=useState<Quote[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null);
 const load=async(capture=false)=>{
  if(controller.current||capture&&!captureAllowed)return;
  const c=new AbortController();controller.current=c;setBusy(true);setError('');setRows(null);
  const url='/api/auth/positional-paper/'+encodeURIComponent(scenarioId)+'/native-observations';
  try{
   if(capture){
    const res=await apiFetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:c.signal});
    if(!res.ok)throw Error('unconfirmed');
    const raw:unknown=await res.json();
    if(!object(raw)||raw.status!=='OK'||raw.scenarioId!==scenarioId||raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||raw.brokerFillVerified!==false||raw.journalMutated!==false)throw Error('unconfirmed');
   }
   const res=await apiFetch(url,{signal:c.signal});if(!res.ok)throw Error('unavailable');
   const parsed=parseNativePaperObservationHistory(await res.json(),scenarioId);if(!parsed)throw Error('invalid');
   if(!c.signal.aborted)setRows(parsed);
  }catch{if(!c.signal.aborted)setError('Native observation unavailable or capture unconfirmed. Refresh history; no simulated or real fill is implied.');}
  finally{if(controller.current===c){controller.current=null;setBusy(false);}}
 };
 useEffect(()=>{setBusy(false);void load();return ()=>{controller.current?.abort();controller.current=null;};},[ownerId,scenarioId]);
 return <section className="border border-slate-700 rounded p-3 space-y-2 text-xs">
  <h3 className="font-semibold text-slate-100">Native quote observation history</h3>
  <p className="text-amber-300">Historical adapter-reported quotes only. Separate from the hypothetical journal. No independently authenticated listing, market source, actual position, fill or protection. Capture requires configured broker-owner binding and an open declared session.</p>
  <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||!captureAllowed} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void load(true)}>Capture native quote (read-only)</button><button type="button" disabled={busy} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void load()}>Refresh history</button></div>
  <NativePaperWorkerControls scenarioId={scenarioId} ownerId={ownerId} captureAllowed={captureAllowed}/>
  <NativePaperRiskReviewPanel scenarioId={scenarioId} ownerId={ownerId}/>
  {error&&<p role="status" className="text-amber-300">{error}</p>}
  {rows?.length===0&&<p>No stored native observations.</p>}
  {rows?.slice(0,20).map(q=><div key={q.snapshotAt} className="border-b border-slate-800 py-2 space-y-1"><p>{q.instrumentKey} · {q.snapshotAt} · revision {q.revision}</p><p>Bid {q.bid} ({q.bidQty} units) / ask {q.ask} ({q.askQty} units) · {q.fullResidualBidDepth?'Full residual depth at capture':'Insufficient residual bid depth'}</p></div>)}
  {!!rows?.length&&<p>Showing latest {Math.min(20,rows.length)} of {rows.length} retrieved records. Not a current mark.</p>}
 </section>;
};
