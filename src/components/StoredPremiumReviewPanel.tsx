import {parsePartialProfitPolicy,validPartialProfitPolicy,partialProfitStatuses,type PartialProfitPolicy} from '../lib/partialProfitPolicy.js';
import {validPaperPremiumPolicy,parsePaperPremiumPolicyFields,premiumPolicyFields,volatilityPolicyFields,type VolatilityPolicyKey,type PremiumPolicyKey} from '../lib/paperPremiumPolicy.js';
import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';

const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const amount=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e11;
const alerts=['PAID_DEBIT_EXCEEDS_BUDGET','FULL_DEBIT_AT_RISK_EXCEEDS_BUDGET','STALE_OR_MISSING_QUOTE_REVIEW','BID_DEPTH_UNAVAILABLE_REVIEW','UNCONFIRMED_PREMIUM_SPIKE_IGNORED','PRE_TARGET_GIVEBACK_REVIEW','OVERNIGHT_GAP_THROUGH_TRAIL_REVIEW','TRAIL_BREACH_REVIEW','OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW','OBSERVED_OVERNIGHT_GAP_IN_WINDOW_REVIEW','TARGET_MARK_REVIEW_NOT_EXIT','INDICATIVE_LOSS_BUDGET_REVIEW','EXPIRY_APPROACHING_REVIEW','EXPIRY_DAY_REVIEW','EXPIRY_PASSED_REVIEW','VOLATILITY_EVIDENCE_INSUFFICIENT_REVIEW'];
const reasonCodes=['PAPER_MARKS_NOT_ACTUAL_HISTORICAL_QUOTES_OR_BROKER_FILLS','FULL_LONG_PREMIUM_DEBIT_REMAINS_AT_RISK','ALL_ALERTS_REQUIRE_OPERATOR_REVIEW_NO_ORDER_WRITES','CURRENT_MARK_OUTSIDE_DECLARED_SESSION_OR_UNAVAILABLE'];
const lifecycleStatuses=['WAITING_FOR_RECONCILIATION','BLOCKED_PROTECTION','EXIT_REVIEW','RECONCILED_PAPER_HOLD','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'];
export function matchesStoredPremiumPolicy(actual:unknown,expected:unknown){
 return validPaperPremiumPolicy(actual)&&validPaperPremiumPolicy(expected)&&premiumPolicyFields.every(f=>actual[f.key]===expected[f.key])&&
  (!!actual.volatility===!!expected.volatility)&&(!actual.volatility||volatilityPolicyFields.every(f=>actual.volatility![f.key]===expected.volatility![f.key]));
}
export function parseStoredPremiumReview(raw:unknown,scenarioId:string,revision:number,tailHash:string,asOf:string,expectedPolicy:unknown,expectedPartial:PartialProfitPolicy|null=null,expectedRegime:{indexKey:string;maximumAgeMinutes:number;candles:unknown[]}|null=null){
 if(!object(raw)||raw.status!=='OK'||raw.mode!=='OFFLINE_PAPER_ONLY'||raw.orderAuthorized!==false||raw.liveExecutionAuthorized!==false||raw.brokerAuthenticated!==false||
 raw.scenarioId!==scenarioId||raw.revision!==revision||raw.tailHash!==tailHash||raw.asOf!==asOf||!matchesStoredPremiumPolicy(raw.evaluatedPolicy,expectedPolicy)||raw.feesExcluded!==true||raw.calendarAuthenticated!==false||
 raw.confirmationWindowResetAfterPartialOrRecovery!==true||typeof raw.markInDeclaredSession!=='boolean'||!lifecycleStatuses.includes(raw.lifecycleStatus)||!object(raw.review))return null;
 const r=raw.review;
 const expiry=raw.expiryReview;
 if(!object(expiry)||!['CALENDAR_UNAVAILABLE','RESIDUAL_SETTLEMENT_REVIEW','EXPIRY_SESSION_REVIEW','EXPIRY_NEAR_REVIEW','BEFORE_EXPIRY_REVIEW'].includes(expiry.status)||
  expiry.calendarAuthenticated!==false||expiry.settlementVerified!==false||expiry.automaticRoll!==false||expiry.automaticExit!==false||expiry.orderAuthorized!==false||expiry.realizedPnLINR!==null||
  typeof expiry.expiry!=='string'||!/^\d{4}-\d\d-\d\d$/.test(expiry.expiry)||!Number.isSafeInteger(expiry.remainingUnits)||expiry.remainingUnits<=0||
  !Number.isSafeInteger(expiry.pendingExitUnits)||expiry.pendingExitUnits<0||expiry.pendingExitUnits>expiry.remainingUnits||!amount(expiry.residualDebitINR)||expiry.residualDebitINR<=0||
  typeof expiry.activeSession!=='boolean'||expiry.requiresSettlementEvidence!==(expiry.status==='RESIDUAL_SETTLEMENT_REVIEW')||
  (expiry.remainingDeclaredSessions!==null&&(!Number.isSafeInteger(expiry.remainingDeclaredSessions)||expiry.remainingDeclaredSessions<0||expiry.remainingDeclaredSessions>120))||
  (expiry.remainingDeclaredMinutes!==null&&(!Number.isSafeInteger(expiry.remainingDeclaredMinutes)||expiry.remainingDeclaredMinutes<0||expiry.remainingDeclaredMinutes>172800))||
  (expiry.expiryOpenAt!==null&&(!Number.isFinite(Date.parse(expiry.expiryOpenAt))||!Number.isFinite(Date.parse(expiry.expiryCloseAt))||Date.parse(expiry.expiryOpenAt)>=Date.parse(expiry.expiryCloseAt)))||
  (expiry.status==='RESIDUAL_SETTLEMENT_REVIEW'&&(expiry.remainingDeclaredSessions!==0||expiry.remainingDeclaredMinutes!==0||expiry.activeSession||Date.parse(expiry.expiryCloseAt)>Date.parse(asOf)))||
  (expiry.nextAvailableSessionAt!==null&&(!Number.isFinite(Date.parse(expiry.nextAvailableSessionAt))||Date.parse(expiry.nextAvailableSessionAt)<=Date.parse(asOf))))return null;
 const overnight=raw.overnightStress;
 if(!object(overnight)||!['REFERENCE_UNAVAILABLE','NO_NEXT_DECLARED_SESSION','PROTECTION_OR_EXIT_REVIEW','STRESS_LIMIT_EXCEEDED','STRESS_WITHIN_LIMIT_REVIEW_ONLY'].includes(overnight.status)||overnight.referenceIsExecutable!==false||overnight.calendarAuthenticated!==false||overnight.orderAuthorized!==false||overnight.automaticExit!==false||typeof overnight.protectionEvidenceCurrent!=='boolean'||!amount(overnight.fullResidualDebitINR)||overnight.fullResidualDebitINR<=0||!amount(overnight.maximumStressedLossINR)||overnight.maximumStressedLossINR<=0||!amount(overnight.baseGapPercent)||overnight.baseGapPercent<0||overnight.baseGapPercent>100||
  (overnight.compoundedGapPercent!==null&&(!amount(overnight.compoundedGapPercent)||overnight.compoundedGapPercent<0||overnight.compoundedGapPercent>100))||
  (overnight.calendarGapDays!==null&&(!Number.isSafeInteger(overnight.calendarGapDays)||overnight.calendarGapDays<1||overnight.calendarGapDays>80))||
  ![overnight.referenceBid,overnight.stressedBid,overnight.stressedLossINR].every(n=>n===null||amount(n)&&n>=0)||
  (overnight.referenceBid===null)!==(overnight.stressedBid===null)||(overnight.referenceBid===null)!==(overnight.stressedLossINR===null)||(overnight.referenceAt===null)!==(overnight.referenceBid===null)||
  (overnight.referenceAt!==null&&(!Number.isFinite(Date.parse(overnight.referenceAt))||Date.parse(overnight.referenceAt)>Date.parse(asOf)))||
  (overnight.nextSessionAt!==null&&(!Number.isFinite(Date.parse(overnight.nextSessionAt))||Date.parse(overnight.nextSessionAt)<=Date.parse(asOf)))||
  (overnight.stressedBid!==null&&overnight.stressedBid>overnight.referenceBid)||(overnight.stressedLossINR!==null&&overnight.stressedLossINR>overnight.fullResidualDebitINR))return null;
 const context=raw.regimeContext;
 if(expectedRegime===null){if(context!==null)return null;}
 else if(!object(context)||context.indexKey!==expectedRegime.indexKey||context.maximumAgeMinutes!==expectedRegime.maximumAgeMinutes||context.suppliedCandles!==expectedRegime.candles.length||context.marketAuthenticated!==false||context.contractMappingVerified!==false||context.orderAuthorized!==false||context.automaticExit!==false||!['CE','PE'].includes(context.optionType)||!['EVIDENCE_UNAVAILABLE','ALIGNED_TREND_REVIEW','OPPOSITE_TREND_REVIEW','SIDEWAYS_REVIEW','VOLATILITY_SHOCK_REVIEW','TRANSITION_REVIEW'].includes(context.status)||typeof context.reason!=='string'||(context.latestClosedAt!==null&&(typeof context.latestClosedAt!=='string'||!Number.isFinite(Date.parse(context.latestClosedAt))||Date.parse(context.latestClosedAt)>Date.parse(asOf))))return null;
 const partial=raw.partialProfit;
 if(expectedPartial===null){if(partial!==null||raw.evaluatedPartialProfitPolicy!==null)return null;}
 else{
  const ep=raw.evaluatedPartialProfitPolicy;
  if(!validPartialProfitPolicy(ep)||ep.armCumulativePercent!==expectedPartial.armCumulativePercent||ep.targetCumulativePercent!==expectedPartial.targetCumulativePercent||!object(partial)||!partialProfitStatuses.some(s=>s===partial.status)||partial.orderAuthorized!==false||partial.fillAssumed!==false||
   ![partial.openingLots,partial.remainingLots,partial.alreadyExitedLots,partial.lotSize,partial.reviewLots,partial.reviewUnits,partial.residualLotsAfterReview].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000)||
   partial.lotSize<1||partial.remainingLots<1||partial.openingLots!==partial.remainingLots+partial.alreadyExitedLots||partial.reviewUnits!==partial.reviewLots*partial.lotSize||partial.residualLotsAfterReview!==partial.remainingLots-partial.reviewLots||partial.residualLotsAfterReview<1||
   (partial.status==='READY_FOR_OPERATOR_REVIEW')!==(partial.reviewLots>0)||![null,'ARM','TARGET'].includes(partial.tier)||
   (partial.reviewLots>0&&(partial.tier===null||raw.lifecycleStatus!=='RECONCILED_PAPER_HOLD'||raw.markInDeclaredSession!==true||!amount(partial.indicativeGrossProfitINR)||partial.indicativeGrossProfitINR<=0||partial.reviewLots+partial.alreadyExitedLots>Math.floor(partial.openingLots*(partial.tier==='TARGET'?ep.targetCumulativePercent:ep.armCumulativePercent)/100)))||
   (partial.reviewLots===0&&partial.indicativeGrossProfitINR!==null))return null;
 }
 const v=raw.evaluatedPolicy.volatility;
 if(r.trailingDistanceMode!==(v?'VOLATILITY_AWARE':'FIXED')||!Number.isSafeInteger(r.volatilitySampleCount)||r.volatilitySampleCount<0||r.volatilitySampleCount>(v?.sampleChanges??0)||
  (r.meanAbsoluteBidChangePoints!==null&&(!amount(r.meanAbsoluteBidChangePoints)||r.meanAbsoluteBidChangePoints<0||r.meanAbsoluteBidChangePoints>100000))||
  (r.meanAbsoluteBidChangePoints!==null)!==!!(v&&r.volatilitySampleCount===v.sampleChanges)||
  (r.lastConfirmedGivebackPoints!==null&&(!amount(r.lastConfirmedGivebackPoints)||r.lastConfirmedGivebackPoints<0||r.lastConfirmedGivebackPoints>100000))||
  (r.lastConfirmedGivebackPoints===null)!==(r.hypotheticalTrailAlertPremiumPoints===null)||
  (!raw.markInDeclaredSession&&r.volatilitySampleCount!==0))return null;
 if(r.mode!=='OFFLINE_NRML_PAPER_RISK_REVIEW_V1'||!['PAPER_REVIEW_REQUIRED','PAPER_MONITOR_ONLY'].includes(r.status)||
 r.marketSourceAuthenticated!==false||r.genuineBrokerPositionOrFillVerified!==false||r.realBrokerStopOrGttAcknowledged!==false||r.trailingAlertIsNotGuaranteedExit!==true||
 r.existingMisIntradaySquareOffUnchanged!==true||r.forced1515NrmlExit!==false||r.automaticExpiryRoll!==false||r.recommendedHorizonOrContract!==null||r.realizedPnLINR!==null||r.brokerOrderInstruction!==null||r.liveExecutionAuthorized!==false||r.productionSafe!==false||
 !Array.isArray(r.alerts)||r.alerts.length>alerts.length||new Set(r.alerts).size!==r.alerts.length||r.alerts.some((x:unknown)=>typeof x!=='string'||!alerts.includes(x))||
 !Array.isArray(r.reasonCodes)||r.reasonCodes.length<3||r.reasonCodes.length>reasonCodes.length||new Set(r.reasonCodes).size!==r.reasonCodes.length||r.reasonCodes.some((x:unknown)=>typeof x!=='string'||!reasonCodes.includes(x))||!reasonCodes.slice(0,3).every(x=>r.reasonCodes.includes(x))||
 (r.reasonCodes.includes(reasonCodes[3])===raw.markInDeclaredSession)||
 !Number.isSafeInteger(r.paperConfirmationCount)||r.paperConfirmationCount<0||r.paperConfirmationCount>10000||r.paperConfirmationCount%2!==0||
 !Number.isSafeInteger(r.daysUntilClaimedExpiryIST)||r.daysUntilClaimedExpiryIST>80||
 (r.status==='PAPER_MONITOR_ONLY')!==(r.alerts.length===0)||
 (r.alerts.includes('OBSERVED_OVERNIGHT_GAP_IN_WINDOW_REVIEW')&&!r.alerts.includes('OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW'))||
 (r.alerts.includes('OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW')&&r.hypotheticalTrailAlertPremiumPoints===null)||
 !amount(r.maximumLongOptionCashAtRiskINR)||r.maximumLongOptionCashAtRiskINR<=0||r.assumedPaidDebitPlusFeesINR!==r.maximumLongOptionCashAtRiskINR||
 ![r.latestIndicativeBidMarkINR,r.latestIndicativePnLAfterFeesINR,r.confirmedPeakPremiumGainPoints,r.hypotheticalTrailAlertPremiumPoints].every(x=>x===null||amount(x))||
 (r.latestIndicativeBidMarkINR===null)!==(r.latestIndicativePnLAfterFeesINR===null)||
 (r.latestIndicativeBidMarkINR!==null&&r.latestIndicativeBidMarkINR<0)||
 (r.confirmedPeakPremiumGainPoints===null)!==(r.hypotheticalTrailAlertPremiumPoints===null)||
 (r.paperConfirmationCount===0)!==(r.confirmedPeakPremiumGainPoints===null)||
 (!raw.markInDeclaredSession&&(r.latestIndicativeBidMarkINR!==null||!r.alerts.includes('STALE_OR_MISSING_QUOTE_REVIEW'))))return null;
 return {expiry:expiry as import('../server/engine/ema15m/positionalExpiryReview.js').ExpiryReview,overnight:overnight as import('../server/engine/ema15m/positionalOvernightStress.js').OvernightStressReview,regimeContext:context as null|{status:string;regime:string|null;reason:string;indexKey:string;latestClosedAt:string|null},partial:partial as null|import('../lib/partialProfitPolicy.js').PartialProfitPreview,distanceMode:r.trailingDistanceMode as string,sampleCount:r.volatilitySampleCount as number,meanChange:r.meanAbsoluteBidChangePoints as number|null,confirmedDistance:r.lastConfirmedGivebackPoints as number|null,status:r.status as string,reasonCodes:[...r.reasonCodes] as string[],markInDeclaredSession:raw.markInDeclaredSession as boolean,lifecycleStatus:raw.lifecycleStatus as string,confirmationCount:r.paperConfirmationCount as number,daysUntilExpiry:r.daysUntilClaimedExpiryIST as number,alerts:[...r.alerts] as string[],cashAtRisk:r.maximumLongOptionCashAtRiskINR as number,mark:r.latestIndicativeBidMarkINR as number|null,pnl:r.latestIndicativePnLAfterFeesINR as number|null,peak:r.confirmedPeakPremiumGainPoints as number|null,trail:r.hypotheticalTrailAlertPremiumPoints as number|null};
}
type Props={scenarioId:string;revision:number;tailHash:string;onPartialReview?:(units:number)=>void};
export const StoredPremiumReviewPanel:React.FC<Props>=(props)=>{
 const [asOf,setAsOf]=useState(''),[policy,setPolicy]=useState<Partial<Record<PremiumPolicyKey,string>>>({}),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [result,setResult]=useState<ReturnType<typeof parseStoredPremiumReview>>(null);
 const [adaptive,setAdaptive]=useState(false),[volatility,setVolatility]=useState<Partial<Record<VolatilityPolicyKey,string>>>({});
 const [partialEnabled,setPartialEnabled]=useState(false),[armPercent,setArmPercent]=useState(''),[targetPercent,setTargetPercent]=useState('');
 const partialPolicy=partialEnabled?parsePartialProfitPolicy(armPercent,targetPercent):null;
 const [regimeEnabled,setRegimeEnabled]=useState(false),[regimeIndex,setRegimeIndex]=useState(''),[regimeAge,setRegimeAge]=useState(''),[regimeCandles,setRegimeCandles]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
 const run=async()=>{
  if(request.current)return;
  setError('');setResult(null);
  const parsed=parsePaperPremiumPolicyFields(policy,adaptive?volatility:undefined);
  if(!parsed||!asOf.trim()||(partialEnabled&&!partialPolicy)){setError('Supply every policy field within its bounds, with giveback < arm gain < target, and an evaluation timestamp.');return;}
  let regimeContext:{source:string;indexKey:string;maximumAgeMinutes:number;candles:unknown[]}|null=null;
  if(regimeEnabled){try{const candles=JSON.parse(regimeCandles);if(!Array.isArray(candles)||candles.length>450||!/^\d{1,3}$/.test(regimeAge)||Number(regimeAge)<1||Number(regimeAge)>120||!regimeIndex.trim())throw Error('invalid');regimeContext={source:'HYPOTHETICAL_UNDERLYING_CANDLES',indexKey:regimeIndex.trim(),maximumAgeMinutes:Number(regimeAge),candles};}catch{setError('Supply explicit index key, age bound and up to 450 closed 15-minute candle rows.');return;}}
  const c=new AbortController();request.current=c;setBusy(true);
  try{
   const at=asOf.trim();
   const res=await apiFetch('/api/auth/positional-paper/'+encodeURIComponent(props.scenarioId)+'/premium-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asOf:at,policy:parsed,...(partialPolicy?{partialProfit:partialPolicy}:{}),...(regimeContext?{regimeContext}:{})}),signal:c.signal});
   if(!res.ok)throw Error('unavailable');
   const value=parseStoredPremiumReview(await res.json(),props.scenarioId,props.revision,props.tailHash,at,parsed,partialPolicy,regimeContext);
   if(!value)throw Error('revision or evidence changed');
   if(!c.signal.aborted)setResult(value);
  }catch{if(!c.signal.aborted)setError('Paper risk review unavailable or scenario revision/policy changed. Refresh before evaluating again.');}
  finally{if(request.current===c){request.current=null;setBusy(false);}}
 };
 const display=(n:number|null)=>n===null?'Unavailable':n.toLocaleString('en-IN');
 return <details className="border border-slate-700 rounded p-3 space-y-2 text-xs"><summary>Stored premium risk review</summary>
 <p className="text-amber-300">Hypothetical alerts only, not executable stops. Fees excluded. Supply your own research policy; no market data or policy is generated.</p>
 <label className="block">Evaluation timestamp<input className="w-full bg-slate-950 border rounded p-2" value={asOf} disabled={busy} maxLength={40} onChange={e=>{setAsOf(e.target.value);setResult(null);}} placeholder="ISO timestamp with timezone"/></label>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
 {premiumPolicyFields.map(f=><label key={f.key} className="block">{f.label}
 <input type="text" inputMode={f.integer?'numeric':'decimal'} className="w-full bg-slate-950 border rounded p-2" value={policy[f.key]??''} disabled={busy} maxLength={24} onChange={e=>{setPolicy(old=>({...old,[f.key]:e.target.value}));setResult(null);}}/>
 <span className="text-slate-500">Allowed {f.min}–{f.max}{f.integer?' (whole number)':''}</span></label>)}
 </div>
 <label className="block"><input type="checkbox" checked={adaptive} disabled={busy} onChange={e=>{setAdaptive(e.target.checked);setResult(null);}}/> Enable experimental volatility-aware paper trail</label>
 {adaptive&&<div className="space-y-2"><p>Uses contiguous eligible same-session bid changes. The fixed giveback is the floor; maximum adaptive giveback must be below arm gain. No new trail confirmation until the full sample is available. Existing trail never loosens.</p>{volatilityPolicyFields.map(f=><label key={f.key} className="block">{f.label}<input className="w-full bg-slate-950 border rounded p-2" disabled={busy} maxLength={24} value={volatility[f.key]??''} onChange={e=>{setVolatility(old=>({...old,[f.key]:e.target.value}));setResult(null);}}/><span>Allowed {f.min}–{f.max}</span></label>)}</div>}
 <label className="block"><input type="checkbox" checked={partialEnabled} disabled={busy} onChange={e=>{setPartialEnabled(e.target.checked);setResult(null);}}/> Enable cumulative partial profit review</label>
 {partialEnabled&&<div className="space-y-2"><p>Explicit cumulative percentages of original lots; prior exits count toward each tier. Keep at least one lot. No automatic booking.</p><label>Arm tier cumulative %<input aria-label="Arm tier cumulative percent" value={armPercent} disabled={busy} maxLength={2} onChange={e=>{setArmPercent(e.target.value);setResult(null);}} className="w-full bg-slate-950 border rounded p-2"/></label><label>Target tier cumulative %<input aria-label="Target tier cumulative percent" value={targetPercent} disabled={busy} maxLength={2} onChange={e=>{setTargetPercent(e.target.value);setResult(null);}} className="w-full bg-slate-950 border rounded p-2"/></label></div>}
 <label className="block"><input type="checkbox" checked={regimeEnabled} disabled={busy} onChange={e=>{setRegimeEnabled(e.target.checked);setResult(null);}}/> Include hypothetical underlying regime context</label>
 {regimeEnabled&&<div className="space-y-2"><p>Supply 100–450 closed 15-minute candles with timestamp (bar start), availableAt, open, high, low, close and isClosed:true. No verified option/index mapping or authenticated historical calendar.</p><label>Index key<input value={regimeIndex} maxLength={100} disabled={busy} onChange={e=>{setRegimeIndex(e.target.value);setResult(null);}} className="w-full bg-slate-950 border rounded p-2"/></label><label>Maximum closed-bar age (minutes)<input value={regimeAge} maxLength={3} disabled={busy} onChange={e=>{setRegimeAge(e.target.value);setResult(null);}} className="w-full bg-slate-950 border rounded p-2"/></label><textarea aria-label="Hypothetical underlying candles JSON" value={regimeCandles} maxLength={180000} disabled={busy} onChange={e=>{setRegimeCandles(e.target.value);setResult(null);}} rows={4} className="w-full bg-slate-950 border rounded p-2 font-mono"/></div>}
 <p>All fields required. Giveback must be below arm gain, and arm gain below target. Confirmation uses the lowest eligible bid across the observed window, with distinct observation and receipt-time separation; a thin or below-threshold observation resets an unfinished confirmation. No suggested values or automatic calibration.</p>
 <button type="button" disabled={busy||!asOf.trim()||(partialEnabled&&!partialPolicy)||!parsePaperPremiumPolicyFields(policy,adaptive?volatility:undefined)} onClick={()=>void run()} className="border rounded p-2 disabled:opacity-50">Evaluate stored paper risk</button>
 {error&&<p role="status" className="text-amber-300">{error}</p>}
 {result&&<div className="space-y-1"><p>{result.status} · revision {props.revision} · {asOf}</p><p>Lifecycle: {result.lifecycleStatus.replaceAll('_',' ')} · claimed expiry in {result.daysUntilExpiry} calendar days · confirmed observations: {result.confirmationCount}</p><p>{result.markInDeclaredSession?'Latest observation belongs to the declared session; freshness and depth still required.':'No current-session mark; previous peak and trail are historical only.'}</p><p>Residual cash at risk (INR): {display(result.cashAtRisk)}</p><p>Indicative bid mark (INR): {display(result.mark)} · indicative P&amp;L (INR): {display(result.pnl)}</p><p>Confirmed peak gain (points): {display(result.peak)} · hypothetical trailing alert (points): {display(result.trail)}</p><p>Trail mode: {result.distanceMode} · current eligible change count: {result.sampleCount} · mean absolute bid change: {display(result.meanChange)} · last confirmation giveback: {display(result.confirmedDistance)} points (not necessarily actual trail distance due to monotonic floor).</p><div className="border border-slate-700 rounded p-2 space-y-1"><p>Expiry review: {result.expiry.status.replaceAll('_',' ')}</p><p>Declared expiry: {result.expiry.expiry} · cutoff {result.expiry.expiryCloseAt??'Unavailable'}</p><p>Remaining declared sessions {display(result.expiry.remainingDeclaredSessions)} · trading minutes {display(result.expiry.remainingDeclaredMinutes)} · residual units {result.expiry.remainingUnits} · pending exit units {result.expiry.pendingExitUnits}</p><p>Next session opening: {result.expiry.nextAvailableSessionAt??'None declared'}. Residual debit ₹{display(result.expiry.residualDebitINR)}.</p>{result.expiry.requiresSettlementEvidence&&<p className="text-amber-300">Expiry cutoff passed with residual exposure. Independent contract settlement, final quantity and outstanding order reconciliation required; no automatic closure or realized P&amp;L.</p>}<p>Overnight stress: {result.overnight.status.replaceAll('_',' ')}</p><p>Next declared session: {result.overnight.nextSessionAt??'Unavailable'} · calendar gap {display(result.overnight.calendarGapDays)} days</p><p>Historical reference bid: {display(result.overnight.referenceBid)} · {result.overnight.referenceAt??'Unavailable'}</p><p>Configured one-day haircut {result.overnight.baseGapPercent}% · compounded sensitivity {display(result.overnight.compoundedGapPercent)}% · stressed bid {display(result.overnight.stressedBid)}</p><p>Stressed loss ₹{display(result.overnight.stressedLossINR)} · limit ₹{display(result.overnight.maximumStressedLossINR)} · full residual debit ₹{display(result.overnight.fullResidualDebitINR)}</p><p>Current simulated protection evidence: {result.overnight.protectionEvidenceCurrent?'Present':'Missing or stale'}. Historical reference and compounded haircut are not executable marks or forecasts. No automatic square-off.</p></div>{result.regimeContext&&<div className="border border-slate-700 rounded p-2"><p>Underlying context: {result.regimeContext.indexKey} · {result.regimeContext.status.replaceAll('_',' ')}</p><p>{result.regimeContext.reason.replaceAll('_',' ')} · latest closed bar {result.regimeContext.latestClosedAt??'Unavailable'}</p><p>Hypothetical context only. No automatic exit, reversal or change to protection.</p></div>}{result.partial&&<div className="border border-slate-700 rounded p-2 space-y-1"><p>Partial profit review: {result.partial.status.replaceAll('_',' ')}</p><p>Original lots {result.partial.openingLots} · already exited {result.partial.alreadyExitedLots} · proposed review {result.partial.reviewLots} · residual after hypothetical review {result.partial.residualLotsAfterReview}</p>{result.partial.reviewUnits>0&&<><p>Indicative gross profit if filled at this bid: ₹{display(result.partial.indicativeGrossProfitINR)} (fees excluded, no fill assumed).</p><button type="button" disabled={busy||!props.onPartialReview} onClick={()=>props.onPartialReview?.(result.partial!.reviewUnits)} className="border rounded p-2">Prefill manual paper exit review</button></>}</div>}{result.reasonCodes.map(reason=><p key={reason} className="text-slate-400">{reason.replaceAll('_',' ')}</p>)}{result.alerts.map(a=><p key={a} className="text-amber-300">{a==='OBSERVED_TRAIL_BREACH_IN_WINDOW_REVIEW'?'Historical eligible trail breach in the current replay window; may have recovered. Not a fill.':a==='OBSERVED_OVERNIGHT_GAP_IN_WINDOW_REVIEW'?'Historical overnight crossing of the hypothetical trail in this replay window; not necessarily a current breach.':a}</p>)}</div>}
 </details>;
}
