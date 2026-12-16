import React,{useState} from 'react';
import {reviewPaperRiskBudget,type PaperRiskBudgetInput} from '../lib/paperRiskBudgetReview.js';
const fields=[
 ['capitalPaise','Hypothetical capital (paise)'],['reservedDebitPaise','Existing total debit (paise)'],
 ['horizonReservedDebitPaise','Existing same-horizon debit (paise)'],['maximumTotalDebitPaise','Total debit ceiling (paise)'],
 ['maximumHorizonDebitPaise','Horizon debit ceiling (paise)'],['maximumStressLossPaise','Aggregate stress-loss ceiling (paise)'],
 ['reservedStressLossPaise','Existing stress loss (paise; unknown = blank)'],['referenceBidPaise','Hypothetical reference bid (paise)'],
 ['entryDepthUnits','Hypothetical ask depth (units)'],['exitDepthUnits','Hypothetical bid depth (units)']
] as const;
type Field=typeof fields[number][0];
type Fixed=Pick<PaperRiskBudgetInput,'entryAskPaise'|'maximumPositionDebitPaise'|'lotSize'|'requestedLots'|'gapHaircutBps'|'calendarGapDays'>;
const parse=(s:string)=>/^\d{1,13}$/.test(s)?Number(s):NaN;
type OwnerExposure=Pick<PaperRiskBudgetInput,'reservedDebitPaise'|'horizonReservedDebitPaise'|'reservedStressLossPaise'>;
const exposureFields=['reservedDebitPaise','horizonReservedDebitPaise','reservedStressLossPaise'];
export function PaperRiskBudgetPreview({fixed,busy,ownerExposure}:{fixed:Fixed;busy:boolean;ownerExposure?:OwnerExposure|null}){
 const [draft,setDraft]=useState<Record<Field,string>>(()=>Object.fromEntries(fields.map(([k])=>[k,''])) as Record<Field,string>);
 const input={...fixed,...Object.fromEntries(fields.map(([k])=>[k,parse(draft[k])])),reservedStressLossPaise:draft.reservedStressLossPaise===''?null:parse(draft.reservedStressLossPaise)} as PaperRiskBudgetInput;
 const result=ownerExposure===null?null:reviewPaperRiskBudget(ownerExposure===undefined?input:{...input,...ownerExposure});
 return <section className="space-y-2 rounded border border-slate-700 p-3">
  <h3 className="font-semibold">Hypothetical whole-lot risk budget review</h3>
  <p className="text-xs text-amber-300">Optional sizing diagnostic only. Inputs are not verified account balances or executable quotes. This preview does not change the opening request, authorize paper orders, or establish historical strategy eligibility. Fees excluded; full premium debit remains at risk.</p>
  <p className="text-xs text-slate-400">Opening inputs: {fixed.entryAskPaise} paise ask · {fixed.lotSize} units per lot · {fixed.requestedLots} requested lots · {fixed.calendarGapDays} declared calendar days · {fixed.gapHaircutBps} bps daily stress.</p>
  {ownerExposure!==undefined&&<p className="text-xs text-slate-300">{ownerExposure?'Owner journal reservations: '+ownerExposure.reservedDebitPaise+' paise total · '+ownerExposure.horizonReservedDebitPaise+' paise horizon · '+(ownerExposure.reservedStressLossPaise===null?'unknown stress':ownerExposure.reservedStressLossPaise+' paise stress'):'Owner reservation snapshot unavailable. Refresh to review sizing.'}</p>}
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{fields.filter(([k])=>ownerExposure===undefined||!exposureFields.includes(k)).map(([k,label])=><label key={k} className="text-xs">{label}<input className="block w-full rounded border border-slate-700 bg-slate-950 p-2" inputMode="numeric" disabled={busy} maxLength={13} value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}</div>
  <button type="button" disabled={busy} className="underline" onClick={()=>setDraft(Object.fromEntries(fields.map(([k])=>[k,''])) as Record<Field,string>)}>Clear hypothetical inputs</button>
  {result?.sizing?<div role="status" className="space-y-1 text-xs">
   <p>{result.status==='DESCRIPTIVE_RISK_BUDGET_WITHIN_LIMITS'?'Requested lots within declared limits (review only).':'Requested lots exceed declared limits.'}</p>
   <p>Arithmetic maximum: {result.sizing.maximumLots} lots · {result.sizing.maximumQuantity} units</p>
   <p>Requested debit: {result.sizing.requestedDebitPaise} paise · stressed loss: {result.sizing.requestedStressPaise} paise</p>
   <p>Limiting factors: {result.sizing.limitingFactors.join(', ')}</p>
   {result.reasons.length>0&&<p className="text-amber-300">{result.reasons.join(', ')}</p>}
  </div>:<p role="status" className="text-xs text-amber-300">Complete valid hypothetical risk inputs; unknown exposure blocks sizing. {result?.reasons.join(', ')??'OWNER_RESERVATION_UNAVAILABLE'}</p>}
 </section>;
}
