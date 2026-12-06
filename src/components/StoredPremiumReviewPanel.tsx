import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';

const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const amount=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e11;
const alerts=['PAID_DEBIT_EXCEEDS_BUDGET','FULL_DEBIT_AT_RISK_EXCEEDS_BUDGET','STALE_OR_MISSING_QUOTE_REVIEW','BID_DEPTH_UNAVAILABLE_REVIEW','UNCONFIRMED_PREMIUM_SPIKE_IGNORED','PRE_TARGET_GIVEBACK_REVIEW','OVERNIGHT_GAP_THROUGH_TRAIL_REVIEW','TRAIL_BREACH_REVIEW','TARGET_MARK_REVIEW_NOT_EXIT','INDICATIVE_LOSS_BUDGET_REVIEW','EXPIRY_APPROACHING_REVIEW','EXPIRY_DAY_REVIEW','EXPIRY_PASSED_REVIEW'];
const policyKeys=['source','armGainPremiumPoints','givebackAlertPremiumPoints','targetAlertPremiumPoints','minimumConfirmGapSeconds','minimumBidDepthLotsForIndicativeMark','maximumQuoteAgeSeconds','maximumPaidDebitPlusFeesINR','maximumIndicativeLossINR','expiryReviewCalendarDays'];
export function matchesStoredPremiumPolicy(actual:unknown,expected:unknown){
 if(!object(actual)||!object(expected)||Object.keys(actual).length!==policyKeys.length||Object.keys(expected).length!==policyKeys.length)return false;
 return policyKeys.every(k=>Object.hasOwn(actual,k)&&Object.hasOwn(expected,k)&&actual[k]===expected[k]&&(k==='source'?actual[k]==='PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP':typeof actual[k]==='number'&&Number.isFinite(actual[k])));
}
export function parseStoredPremiumReview(raw:unknown,scenarioId:string,revision:number,tailHash:string,asOf:string,expectedPolicy:unknown){
 if(!object(raw)||raw.status!=='OK'||raw.mode!=='OFFLINE_PAPER_ONLY'||raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||raw.brokerAuthenticated!==false||
 raw.scenarioId!==scenarioId||raw.revision!==revision||raw.tailHash!==tailHash||raw.asOf!==asOf||!matchesStoredPremiumPolicy(raw.evaluatedPolicy,expectedPolicy)||raw.feesExcluded!==true||raw.calendarAuthenticated!==false||
 raw.confirmationWindowResetAfterPartialOrRecovery!==true||typeof raw.markInDeclaredSession!=='boolean'||!object(raw.review))return null;
 const r=raw.review;
 if(r.mode!=='OFFLINE_NRML_PAPER_RISK_REVIEW_V1'||!['PAPER_REVIEW_REQUIRED','PAPER_MONITOR_ONLY'].includes(r.status)||
 r.marketSourceAuthenticated!==false||r.genuineBrokerPositionOrFillVerified!==false||r.realBrokerStopOrGttAcknowledged!==false||r.trailingAlertIsNotGuaranteedExit!==true||
 r.forced1515NrmlExit!==false||r.automaticExpiryRoll!==false||r.recommendedHorizonOrContract!==null||r.realizedPnLINR!==null||r.brokerOrderInstruction!==null||r.liveExecutionAuthorized!==false||r.productionSafe!==false||
 !Array.isArray(r.alerts)||r.alerts.length>alerts.length||new Set(r.alerts).size!==r.alerts.length||r.alerts.some((x:unknown)=>typeof x!=='string'||!alerts.includes(x))||
 !amount(r.maximumLongOptionCashAtRiskINR)||r.maximumLongOptionCashAtRiskINR<=0||
 ![r.latestIndicativeBidMarkINR,r.latestIndicativePnLAfterFeesINR,r.confirmedPeakPremiumGainPoints,r.hypotheticalTrailAlertPremiumPoints].every(x=>x===null||amount(x))||
 (r.latestIndicativeBidMarkINR===null)!==(r.latestIndicativePnLAfterFeesINR===null)||
 (!raw.markInDeclaredSession&&r.latestIndicativeBidMarkINR!==null))return null;
 return {status:r.status as string,alerts:r.alerts as string[],cashAtRisk:r.maximumLongOptionCashAtRiskINR as number,mark:r.latestIndicativeBidMarkINR as number|null,pnl:r.latestIndicativePnLAfterFeesINR as number|null,peak:r.confirmedPeakPremiumGainPoints as number|null,trail:r.hypotheticalTrailAlertPremiumPoints as number|null};
}
type Props={scenarioId:string;revision:number;tailHash:string};
export const StoredPremiumReviewPanel:React.FC<Props>=(props)=>{
 const [asOf,setAsOf]=useState(''),[policy,setPolicy]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [result,setResult]=useState<ReturnType<typeof parseStoredPremiumReview>>(null);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
 const run=async()=>{
  if(request.current)return;
  setError('');setResult(null);
  let parsed:unknown;
  try{parsed=JSON.parse(policy);if(!matchesStoredPremiumPolicy(parsed,parsed)||policy.length>4096||!asOf.trim())throw Error('input');}catch{setError('Supply explicit paper policy JSON and evaluation timestamp.');return;}
  const c=new AbortController();request.current=c;setBusy(true);
  try{
   const at=asOf.trim();
   const res=await apiFetch('/api/auth/positional-paper/'+encodeURIComponent(props.scenarioId)+'/premium-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asOf:at,policy:parsed}),signal:c.signal});
   if(!res.ok)throw Error('unavailable');
   const value=parseStoredPremiumReview(await res.json(),props.scenarioId,props.revision,props.tailHash,at,parsed);
   if(!value)throw Error('revision or evidence changed');
   if(!c.signal.aborted)setResult(value);
  }catch{if(!c.signal.aborted)setError('Paper risk review unavailable or scenario revision/policy changed. Refresh before evaluating again.');}
  finally{if(request.current===c){request.current=null;setBusy(false);}}
 };
 const display=(n:number|null)=>n===null?'Unavailable':n.toLocaleString('en-IN');
 return <details className="border border-slate-700 rounded p-3 space-y-2 text-xs"><summary>Stored premium risk review</summary>
 <p className="text-amber-300">Hypothetical alerts only, not executable stops. Fees excluded. Supply your own research policy; no market data or policy is generated.</p>
 <label className="block">Evaluation timestamp<input className="w-full bg-slate-950 border rounded p-2" value={asOf} disabled={busy} maxLength={40} onChange={e=>{setAsOf(e.target.value);setResult(null);}} placeholder="ISO timestamp with timezone"/></label>
 <label className="block">Paper alert policy JSON<textarea className="w-full bg-slate-950 border rounded p-2 font-mono" value={policy} disabled={busy} maxLength={4096} rows={5} onChange={e=>{setPolicy(e.target.value);setResult(null);}}/></label>
 <p>Required: source PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP, armGainPremiumPoints, givebackAlertPremiumPoints, targetAlertPremiumPoints, minimumConfirmGapSeconds, minimumBidDepthLotsForIndicativeMark, maximumQuoteAgeSeconds, maximumPaidDebitPlusFeesINR, maximumIndicativeLossINR, expiryReviewCalendarDays.</p>
 <button type="button" disabled={busy||!asOf||!policy} onClick={()=>void run()} className="border rounded p-2 disabled:opacity-50">Evaluate stored paper risk</button>
 {error&&<p role="status" className="text-amber-300">{error}</p>}
 {result&&<div className="space-y-1"><p>{result.status} · revision {props.revision} · {asOf}</p><p>Residual cash at risk (INR): {display(result.cashAtRisk)}</p><p>Indicative bid mark (INR): {display(result.mark)} · indicative P&amp;L (INR): {display(result.pnl)}</p><p>Confirmed peak gain (points): {display(result.peak)} · hypothetical trailing alert (points): {display(result.trail)}</p>{result.alerts.map(a=><p key={a} className="text-amber-300">{a}</p>)}</div>}
 </details>;
}
