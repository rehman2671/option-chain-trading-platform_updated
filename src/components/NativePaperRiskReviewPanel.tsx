import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';
type Preview={quantity:number;indicativeBidProceedsPaise:number;assumedEntryDebitPaise:number;assumedExitFeePaise:number;illustrativeNetPnlPaise:number};
type Review={observationCount:number;currentMarkAvailable:boolean;latestSnapshotAt:string|null;peak:number|null;trail:number|null;alerts:string[];exitPreview:Preview|null};
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const nonnegative=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const numberOrNull=(x:unknown):x is number|null=>x===null||typeof x==='number'&&Number.isFinite(x)&&x>=0;
const iso=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x;
export function parseNativePaperRiskReview(raw:unknown,scenarioId:string):Review|null{
 if(!object(raw)||raw.status!=='OK'||raw.mode!=='NATIVE_PAPER_RISK_REVIEW_ONLY'||raw.scenarioId!==scenarioId||raw.source!=='ARCHIVED_ADAPTER_REPORTED_D5_ONLY'||
  raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||raw.brokerFillVerified!==false||raw.exchangeSourceIndependentlyAuthenticated!==false||raw.listingVerified!==false||
  raw.journalMutated!==false||raw.feesVerified!==false||raw.calendarAuthenticated!==false||raw.assumedEntryFeesExcluded!==true||
  !nonnegative(raw.observationCount)||raw.observationCount>2000||typeof raw.currentMarkAvailable!=='boolean'||!(raw.latestSnapshotAt===null||iso(raw.latestSnapshotAt))||
  !object(raw.risk)||raw.risk.liveExecutionAuthorized!==false||raw.risk.productionSafe!==false||raw.risk.marketSourceAuthenticated!==false||
  raw.risk.genuineBrokerPositionOrFillVerified!==false||raw.risk.realBrokerStopOrGttAcknowledged!==false||raw.risk.realizedPnLINR!==null||raw.risk.brokerOrderInstruction!==null||
  !numberOrNull(raw.risk.confirmedPeakPremiumGainPoints)||!numberOrNull(raw.risk.hypotheticalTrailAlertPremiumPoints)||!Array.isArray(raw.risk.alerts)||
  raw.risk.alerts.length>30||raw.risk.alerts.some((x:unknown)=>typeof x!=='string'||!/^[A-Z_]{1,100}$/.test(x)))return null;
 let exitPreview:Preview|null=null;
 if(raw.exitPreview!==null){
  const p=raw.exitPreview;
  if(!raw.currentMarkAvailable||!object(p)||!nonnegative(p.quantity)||p.quantity===0||!nonnegative(p.indicativeBidProceedsPaise)||!nonnegative(p.assumedEntryDebitPaise)||
   !nonnegative(p.assumedExitFeePaise)||!Number.isSafeInteger(p.illustrativeNetPnlPaise)||p.actualRealizedPnlPaise!==null||
   p.illustrativeNetPnlPaise!==p.indicativeBidProceedsPaise-p.assumedEntryDebitPaise-p.assumedExitFeePaise)return null;
  exitPreview={quantity:p.quantity,indicativeBidProceedsPaise:p.indicativeBidProceedsPaise,assumedEntryDebitPaise:p.assumedEntryDebitPaise,assumedExitFeePaise:p.assumedExitFeePaise,illustrativeNetPnlPaise:p.illustrativeNetPnlPaise};
 }
 return {observationCount:raw.observationCount,currentMarkAvailable:raw.currentMarkAvailable,latestSnapshotAt:raw.latestSnapshotAt,
  peak:raw.risk.confirmedPeakPremiumGainPoints,trail:raw.risk.hypotheticalTrailAlertPremiumPoints,alerts:raw.risk.alerts,exitPreview};
}
export const NativePaperRiskReviewPanel:React.FC<{ownerId:string;scenarioId:string}>=({ownerId,scenarioId})=>{
 const [policy,setPolicy]=useState(''),[fee,setFee]=useState(''),[result,setResult]=useState<Review|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const req=useRef<AbortController|null>(null);
 useEffect(()=>{setPolicy('');setFee('');setResult(null);setError('');setBusy(false);return ()=>{req.current?.abort();req.current=null;};},[ownerId,scenarioId]);
 const evaluate=async()=>{
  if(req.current)return;
  let parsed:unknown;const feePaise=Number(fee);
  try{parsed=JSON.parse(policy);if(!object(parsed)||!fee.trim()||!nonnegative(feePaise)||feePaise>10000000)throw Error('invalid');}
  catch{setError('Supply an explicit hypothetical policy JSON and nonnegative assumed exit fee in paise.');setResult(null);return;}
  const c=new AbortController();req.current=c;setBusy(true);setError('');setResult(null);
  try{
   const res=await apiFetch('/api/auth/positional-paper/'+encodeURIComponent(scenarioId)+'/native-risk-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asOf:new Date().toISOString(),policy:parsed,assumedExitFeePaise:feePaise}),signal:c.signal});
   if(!res.ok)throw Error('unavailable');const r=parseNativePaperRiskReview(await res.json(),scenarioId);if(!r)throw Error('invalid');
   if(!c.signal.aborted)setResult(r);
  }catch{if(!c.signal.aborted)setError('Native risk review unavailable. No current mark or fill confirmed.');}
  finally{if(req.current===c){req.current=null;setBusy(false);}}
 };
 const rupees=(p:number)=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 return <details className="border border-slate-700 rounded p-3 space-y-2">
  <summary>Native archive premium risk review (advanced)</summary>
  <p>Uses only stored adapter-reported native observations. Explicit hypothetical alert policy; no automatically generated thresholds, guaranteed exit or real fees. A fresh quote and full residual depth are required for the exit estimate.</p>
  <p>Policy fields: source (PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP), armGainPremiumPoints, givebackAlertPremiumPoints, targetAlertPremiumPoints, minimumConfirmGapSeconds, minimumBidDepthLotsForIndicativeMark, maximumQuoteAgeSeconds, maximumPaidDebitPlusFeesINR, maximumIndicativeLossINR, expiryReviewCalendarDays.</p>
  <textarea aria-label="Hypothetical native risk policy JSON" disabled={busy} value={policy} maxLength={4096} rows={4} onChange={e=>{setPolicy(e.target.value);setResult(null);}} className="w-full bg-slate-950 border rounded p-2 font-mono"/>
  <input aria-label="Assumed exit fee in paise" disabled={busy} value={fee} maxLength={8} onChange={e=>{setFee(e.target.value);setResult(null);}} placeholder="Assumed exit fee (paise)" className="w-full bg-slate-950 border rounded p-2"/>
  <button type="button" disabled={busy||!policy||!fee} onClick={()=>void evaluate()} className="border rounded px-2 py-1 disabled:opacity-50">Review stored native observations</button>
  {error&&<p role="status" className="text-amber-300">{error}</p>}
  {result&&<div className="space-y-1"><p>As-of review only, not streaming · {result.observationCount} observations · last snapshot {result.latestSnapshotAt??'unavailable'}</p>
   <p>Confirmed gain {result.peak??'unavailable'} points · hypothetical trail {result.trail??'unavailable'}</p>
   {result.alerts.map(a=><p key={a} className="text-amber-300">{a}</p>)}
   {result.exitPreview?<p>Hypothetical proceeds {rupees(result.exitPreview.indicativeBidProceedsPaise)} · assumed exit fee {rupees(result.exitPreview.assumedExitFeePaise)} · illustrative P&amp;L {rupees(result.exitPreview.illustrativeNetPnlPaise)} (entry fees excluded; not a fill)</p>:<p>Full-depth fresh exit estimate unavailable.</p>}
  </div>}
 </details>;
};
