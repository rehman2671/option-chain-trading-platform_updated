import {reservationSizingInputs,type PaperReservationSnapshot} from '../lib/paperPortfolioReservations.js';
import React from 'react';
import {PaperRiskBudgetPreview} from './PaperRiskBudgetPreview.js';

const id=(s:string)=>/^[A-Za-z0-9:_-]{1,128}$/.test(s);
const civil=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
function clock(s:string){
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|([+-])(\d\d):(\d\d))$/.exec(s);
 if(!m)return NaN;
 const t=Date.parse(s),h=Number(m[5]??0),min=Number(m[6]??0);
 if(!Number.isFinite(t)||t<946684800000||t>=4102444800000||h>14||min>59||(h===14&&min!==0))return NaN;
 const offset=m[3]==='Z'?0:(m[4]==='+'?1:-1)*(h*60+min);
 return new Date(t+offset*60000).toISOString().slice(0,23)===m[1]+'.'+(m[2]??'').padEnd(3,'0')?t:NaN;
}
const day=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
const integer=(s:string,min:number,max:number)=>/^\d{1,13}$/.test(s)&&Number.isSafeInteger(Number(s))&&Number(s)>=min&&Number(s)<=max;
const decimal=(s:string,min:number,max:number,zero=false)=>/^\d{1,11}(?:\.\d{1,4})?$/.test(s)&&(zero?Number(s)>=min:Number(s)>min)&&Number(s)<=max;
const policyFields=[
 ['maxSnapshotAgeMinutes','Maximum snapshot age (minutes)'],['maxQuoteAgeMinutes','Maximum quote age (minutes)'],
 ['minDeclaredSessionsBeforeExpiry','Minimum declared sessions before expiry'],['maximumStressedLossINR','Maximum stressed loss (INR)'],
 ['overnightGapStressPercent','Overnight gap stress (%)'],['maxSimulatedFillDelaySeconds','Maximum simulated fill delay (seconds)']
] as const;
type PolicyKey=typeof policyFields[number][0];
type Session={sessionDate:string;openAt:string;closeAt:string;sourceRecordId:string};
export type OpeningDraft={horizon:string;optionType:string;at:string;instrumentKey:string;expiry:string;lotSize:string;lots:string;entryAsk:string;initialStop:string;maxPaidDebitPaise:string;policy:Record<PolicyKey,string>;sessions:Session[]};
export const blankSession=():Session=>({sessionDate:'',openAt:'',closeAt:'',sourceRecordId:''});
export const blankOpening=():OpeningDraft=>({horizon:'1W',optionType:'CE',at:'',instrumentKey:'',expiry:'',lotSize:'',lots:'',entryAsk:'',initialStop:'',maxPaidDebitPaise:'',policy:{maxSnapshotAgeMinutes:'',maxQuoteAgeMinutes:'',minDeclaredSessionsBeforeExpiry:'',maximumStressedLossINR:'',overnightGapStressPercent:'',maxSimulatedFillDelaySeconds:''},sessions:[blankSession()]});
type OpeningPayload={horizon:string;optionType:string;maxPaidDebitPaise:number;policy:Record<PolicyKey,number>;sessions:Session[];opening:{at:string;instrumentKey:string;expiry:string;lotSize:number;quantity:number;entryAsk:number;initialStop:number}};
type Validation={ok:true;payload:OpeningPayload;debitPaise:number;daysToExpiry:number}|{ok:false;reason:string};
const invalid=(reason:string):Validation=>({ok:false,reason});
/** Construct an explicit hypothetical input for the existing durable adapter. No generated calendar or prices. */
export function buildStructuredOpening(d:OpeningDraft):Validation{
 if(!['1W','2W','4W','8W'].includes(d.horizon)||!['CE','PE'].includes(d.optionType)||!/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(d.instrumentKey))return invalid('Select horizon, option type and exact fixture instrument key.');
 const t=clock(d.at);
 if(!Number.isFinite(t)||!civil(d.expiry))return invalid('Enter an explicit valid opening timestamp and expiry date.');
 const entryDay=day(t),daysToExpiry=(Date.parse(d.expiry+'T00:00:00Z')-Date.parse(entryDay+'T00:00:00Z'))/86400000;
 const horizon=daysToExpiry>=1&&daysToExpiry<8?'1W':daysToExpiry>=8&&daysToExpiry<18?'2W':daysToExpiry>=18&&daysToExpiry<36?'4W':daysToExpiry>=36&&daysToExpiry<=80?'8W':null;
 if(horizon!==d.horizon)return invalid('Expiry is outside the selected horizon.');
 if(!integer(d.lotSize,1,10000)||!integer(d.lots,1,1000000)||Number(d.lotSize)*Number(d.lots)>1000000)return invalid('Enter positive whole lots and a valid lot size (up to 1,000,000 total units).');
 const lotSize=Number(d.lotSize),quantity=lotSize*Number(d.lots);
 if(!decimal(d.entryAsk,0,100000)||!decimal(d.initialStop,0,100000)||Number(d.initialStop)>=Number(d.entryAsk))return invalid('Enter positive hypothetical premiums with the initial stop below entry ask.');
 const entryAsk=Number(d.entryAsk),initialStop=Number(d.initialStop),debitPaise=Math.ceil(entryAsk*100)*quantity;
 if(!integer(d.maxPaidDebitPaise,1,1e12)||!Number.isSafeInteger(debitPaise)||debitPaise>Number(d.maxPaidDebitPaise))return invalid('Maximum debit in paise must cover the conservative simulated opening debit.');
 const p=d.policy;
 if(!decimal(p.maxSnapshotAgeMinutes,0,60)||!decimal(p.maxQuoteAgeMinutes,0,60)||!integer(p.minDeclaredSessionsBeforeExpiry,1,20)||!decimal(p.maximumStressedLossINR,0,1e10)||!decimal(p.overnightGapStressPercent,0,100,true)||!decimal(p.maxSimulatedFillDelaySeconds,0,60))return invalid('Complete all bounded risk-policy fields.');
 if(!Array.isArray(d.sessions)||d.sessions.length<1||d.sessions.length>120)return invalid('Supply 1–120 explicit declared session rows.');
 let prior='',entryCovered=false,expiryCovered=false;
 const sessions:Session[]=[];
 for(const s of d.sessions){
  const a=clock(s.openAt),b=clock(s.closeAt);
  if(!civil(s.sessionDate)||!id(s.sourceRecordId)||!Number.isFinite(a)||!Number.isFinite(b)||a>=b||day(a)!==s.sessionDate||day(b)!==s.sessionDate||s.sessionDate<=prior)return invalid('Session rows must be valid, chronological, unique IST dates with explicit open/close clocks and fixture source IDs.');
  if(s.sessionDate===entryDay&&t>=a&&t<b)entryCovered=true;
  if(s.sessionDate===d.expiry)expiryCovered=true;
  prior=s.sessionDate;
  sessions.push({sessionDate:s.sessionDate,openAt:s.openAt,closeAt:s.closeAt,sourceRecordId:s.sourceRecordId});
 }
 if(!entryCovered||!expiryCovered)return invalid('Declared calendar must cover the opening instant and expiry date.');
 const policy=Object.fromEntries(policyFields.map(([k])=>[k,Number(p[k])])) as Record<PolicyKey,number>;
 return {ok:true,debitPaise,daysToExpiry,payload:{horizon:d.horizon,optionType:d.optionType,maxPaidDebitPaise:Number(d.maxPaidDebitPaise),policy,sessions,opening:{at:d.at,instrumentKey:d.instrumentKey,expiry:d.expiry,lotSize,quantity,entryAsk,initialStop}}};
}
const css='w-full bg-slate-950 border rounded p-2';
const fields=[['at','Opening timestamp'],['instrumentKey','Fixture instrument key'],['expiry','Expiry date (YYYY-MM-DD)'],['lotSize','Units per lot'],['lots','Number of lots'],['entryAsk','Hypothetical entry ask (INR)'],['initialStop','Hypothetical initial stop (INR)'],['maxPaidDebitPaise','Maximum paid debit (paise)']] as const;
const sessionFields=[['sessionDate','IST session date'],['openAt','Open timestamp'],['closeAt','Close timestamp'],['sourceRecordId','Fixture source ID']] as const;
export function StructuredPositionalOpening({draft,onChange,busy,reservation}:{draft:OpeningDraft;onChange:(d:OpeningDraft)=>void;busy:boolean;reservation?:PaperReservationSnapshot|null}){
 const validation=buildStructuredOpening(draft);
 const riskInputs=validation.ok?(()=>{
  const p=validation.payload,entryDay=day(clock(p.opening.at)),next=p.sessions.find(s=>s.sessionDate>entryDay&&s.sessionDate<=p.opening.expiry);
  return next?{entryAskPaise:Math.ceil(p.opening.entryAsk*100),maximumPositionDebitPaise:p.maxPaidDebitPaise,lotSize:p.opening.lotSize,requestedLots:p.opening.quantity/p.opening.lotSize,
   gapHaircutBps:Math.ceil(p.policy.overnightGapStressPercent*100),calendarGapDays:(Date.parse(next.sessionDate+'T00:00:00Z')-Date.parse(entryDay+'T00:00:00Z'))/86400000}:null;
 })():null;
 return <div className="space-y-3">
  <p>Explicit hypothetical opening. No contract, price, risk policy or session calendar is supplied automatically. All timestamps require a timezone; dates are IST.</p>
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
   <label>Horizon<select aria-label="Opening horizon" className={css} disabled={busy} value={draft.horizon} onChange={e=>onChange({...draft,horizon:e.target.value})}>{['1W','2W','4W','8W'].map(h=><option key={h}>{h}</option>)}</select></label>
   <label>Option type<select aria-label="Opening option type" className={css} disabled={busy} value={draft.optionType} onChange={e=>onChange({...draft,optionType:e.target.value})}><option>CE</option><option>PE</option></select></label>
   {fields.map(([k,label])=><label key={k}>{label}<input aria-label={label} className={css} maxLength={k==='at'?40:32} disabled={busy} value={draft[k]} onChange={e=>onChange({...draft,[k]:e.target.value})}/></label>)}
  </div>
  <h3 className="font-semibold">Explicit risk policy</h3>
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{policyFields.map(([k,label])=><label key={k}>{label}<input aria-label={label} className={css} disabled={busy} maxLength={16} value={draft.policy[k]} onChange={e=>onChange({...draft,policy:{...draft.policy,[k]:e.target.value}})}/></label>)}</div>
  <h3 className="font-semibold">Declared fixture calendar ({draft.sessions.length}/120)</h3>
  <p>Enter ordered session rows including the opening and expiry sessions. This is not an authenticated exchange calendar.</p>
  {draft.sessions.map((s,i)=><div key={i} className="border border-slate-700 rounded p-2 space-y-1"><div className="flex justify-between"><span>Session {i+1}</span><button type="button" disabled={busy||draft.sessions.length===1} onClick={()=>onChange({...draft,sessions:draft.sessions.filter((_,j)=>i!==j)})} className="underline disabled:opacity-50">Remove</button></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{sessionFields.map(([k,label])=><label key={k}>{label}<input aria-label={label+' '+(i+1)} className={css} disabled={busy} maxLength={k==='sourceRecordId'?128:40} value={s[k]} onChange={e=>onChange({...draft,sessions:draft.sessions.map((r,j)=>i===j?{...r,[k]:e.target.value}:r)})}/></label>)}</div></div>)}
  <button type="button" disabled={busy||draft.sessions.length>=120} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>onChange({...draft,sessions:[...draft.sessions,blankSession()]})}>Add declared session</button>
  {riskInputs&&<PaperRiskBudgetPreview fixed={riskInputs} busy={busy} ownerExposure={reservation===undefined?undefined:reservationSizingInputs(reservation,draft.horizon)}/>}
  {validation.ok?<p role="status" className="text-slate-300">Simulated opening: {validation.payload.opening.quantity} units · {validation.daysToExpiry} calendar days · conservative debit ₹{(validation.debitPaise/100).toLocaleString('en-IN')} (fees excluded).</p>:<p role="status" className="text-amber-300">{'reason' in validation?validation.reason:'Opening validation unavailable.'}</p>}
 </div>;
}
