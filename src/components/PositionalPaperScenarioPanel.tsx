import {PaperIncidentHistoryPanel} from './PaperIncidentHistoryPanel.js';
import {PaperPortfolioBreachPanel,parsePortfolioBreach} from './PaperPortfolioBreachPanel.js';
import {PaperCapitalAdmissionPanel,parseStoredAdmissionPolicy,type StoredAdmissionPolicy} from './PaperCapitalAdmissionPanel.js';
import {summarizePaperReservations,type PaperReservationSnapshot,type PaperReservationRowInput} from '../lib/paperPortfolioReservations.js';
import {summarizeHorizonRisk,type HorizonRiskRow,type HorizonRiskInput} from '../lib/positionalHorizonRisk.js';
import React,{useEffect,useRef,useState} from 'react';
import {apiFetch} from '../lib/api.js';
import {NativePaperObservationPanel} from './NativePaperObservationPanel.js';
import {StoredPremiumReviewPanel} from './StoredPremiumReviewPanel.js';
import {StructuredPositionalOpening,blankOpening,buildStructuredOpening} from './StructuredPositionalOpening.js';
type Item={scenarioId:string;revision?:number;horizon?:string;optionType?:string;status:string};
type Report={latestSnapshotAt:string|null;instrumentKey:string;openedAt:string;latestQuoteAt:string|null;observationBoundaryAt:string|null;lotSize:number;latestEventAt:string;pendingExitReviewId:string|null;horizon:string;optionType:string;revision:number;tailHash:string;simulatedScope:string;cashFlow:{gross:number;proceeds:number;remainingCost:number}|null;status:string;paperRemainingQuantity:number;openExitRequestQuantity:number;simulatedStressedLossINR:number|null;reasons:string[]};
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const safe=(x:unknown)=>object(x)&&x.mode==='OFFLINE_PAPER_ONLY'&&x.orderAuthorized===false&&x.liveExecutionAuthorized===false&&x.brokerAuthenticated===false&&x.status==='OK';
const identifier=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const qty=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
// Match the durable adapter's explicit, round-tripped civil timestamp checks.
function eventClock(v:unknown):number{
 if(typeof v!=='string'||v.length>40)return NaN;
 const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?(Z|([+-])(\d\d):(\d\d))$/.exec(v);
 if(!m)return NaN;
 const t=Date.parse(v),h=Number(m[5]??0),min=Number(m[6]??0);
 if(!Number.isFinite(t)||t<946684800000||t>=4102444800000||h>14||min>59||(h===14&&min!==0))return NaN;
 const offset=m[3]==='Z'?0:(m[4]==='+'?1:-1)*(h*60+min);
 return new Date(t+offset*60000).toISOString().slice(0,23)===m[1]+'.'+(m[2]??'').padEnd(3,'0')?t:NaN;
}
export function parsePositionalPaperList(raw:unknown):Item[]|null{
 if(!safe(raw)||!object(raw)||!Array.isArray(raw.items)||raw.items.length>100)return null;
 const items:Item[]=[],seen=new Set<string>();
 for(const row of raw.items){
  if(!object(row)||!identifier(row.scenarioId)||seen.has(row.scenarioId)||!['STORED_SIMULATION','UNAVAILABLE'].includes(row.status))return null;
  seen.add(row.scenarioId);
  if(row.status==='STORED_SIMULATION'&&(!qty(row.revision)||row.revision<1||row.revision>256||!['1W','2W','4W','8W'].includes(row.horizon)||!['CE','PE'].includes(row.optionType)))return null;
  items.push(row.status==='UNAVAILABLE'?{scenarioId:row.scenarioId,status:'UNAVAILABLE'}:{scenarioId:row.scenarioId,status:row.status,revision:row.revision,horizon:row.horizon,optionType:row.optionType});
 }
 return items;
}
type ExposureRow={scenarioCount:number;openScenarios:number;closedScenarios:number;assumedOpeningDebitPaise:number;simulatedExitProceedsPaise:number;simulatedGrossClosedPnlPaise:number;remainingPremiumCostPaise:number};
type Exposure={totals:ExposureRow;byHorizon:(ExposureRow&{horizon:string})[]};
const exposureFields=['scenarioCount','openScenarios','closedScenarios','assumedOpeningDebitPaise','simulatedExitProceedsPaise','simulatedGrossClosedPnlPaise','remainingPremiumCostPaise'] as const;
function parseExposureRow(r:unknown):ExposureRow|null{
 if(!object(r)||exposureFields.some(k=>k==='simulatedGrossClosedPnlPaise'?!Number.isSafeInteger(r[k]):!qty(r[k])))return null;
 if(r.scenarioCount>100||r.openScenarios+r.closedScenarios!==r.scenarioCount||
 BigInt(r.simulatedExitProceedsPaise)-BigInt(r.assumedOpeningDebitPaise)+BigInt(r.remainingPremiumCostPaise)!==BigInt(r.simulatedGrossClosedPnlPaise))return null;
 return Object.fromEntries(exposureFields.map(k=>[k,r[k]])) as ExposureRow;
}
export function parsePositionalExposure(raw:unknown):Exposure|null{
 const items=parsePositionalPaperList(raw);
 if(!items||items.some(i=>i.status!=='STORED_SIMULATION')||!object(raw)||!object(raw.exposure))return null;
 const e=raw.exposure;
 if(e.status!=='HYPOTHETICAL_COMPLETE'||e.source!=='VALIDATED_HYPOTHETICAL_SCENARIO_JOURNALS'||e.invalidCount!==0||
 e.sharedCapitalLedger!==false||e.feesVerified!==false||e.calendarAuthenticated!==false||e.actualRealizedPnlPaise!==null||
 e.brokerMarginPaise!==null||e.capitalReleaseAuthorized!==false||e.orderAuthorized!==false||!Array.isArray(e.byHorizon)||e.byHorizon.length!==4)return null;
 const totals=parseExposureRow(e.totals);
 if(!totals||totals.scenarioCount!==items.length)return null;
 const byHorizon:Exposure['byHorizon']=[];
 for(const [i,horizon] of ['1W','2W','4W','8W'].entries()){
  const r=e.byHorizon[i],parsed=parseExposureRow(r);
  if(!parsed||r.horizon!==horizon||parsed.scenarioCount!==items.filter(x=>x.horizon===horizon).length)return null;
  byHorizon.push({...parsed,horizon});
 }
 if(exposureFields.some(k=>byHorizon.reduce((a,r)=>a+BigInt(r[k]),0n)!==BigInt(totals[k])))return null;
 return {totals,byHorizon};
}
const reviewPriorities=['EXPIRED_RESIDUAL','EXPIRY_NEAR','RECONCILIATION','PROTECTION','EXIT_REVIEW','CLOSED_REVIEW','HOLD','CLOSED'] as const;
type ReviewPriority=typeof reviewPriorities[number];
type ReviewItem={scenarioId:string;horizon:string;expiry:string;remainingQuantity:number;lifecycleStatus:string;declaredSessionsRemaining:number|null;expirySessionEnded:boolean;priority:ReviewPriority;reasons:string[]};
type ReviewQueue={asOf:string;items:ReviewItem[]};
const reviewStatuses=['WAITING_FOR_RECONCILIATION','BLOCKED_PROTECTION','EXIT_REVIEW','RECONCILED_PAPER_HOLD','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT','PAPER_CLOSED_PENDING_RECONCILIATION','PAPER_CLOSED_RECONCILED'];
export function parsePositionalReviewQueue(raw:unknown):ReviewQueue|null{
 const list=parsePositionalPaperList(raw);
 if(!list||list.some(i=>i.status!=='STORED_SIMULATION')||!object(raw)||!object(raw.reviewQueue))return null;
 const q=raw.reviewQueue;
 if(q.status!=='HYPOTHETICAL_COMPLETE'||q.source!=='DECLARED_OFFLINE_SCENARIO_REPLAY'||q.calendarAuthenticated!==false||q.orderAuthorized!==false||
 q.capitalReleaseAuthorized!==false||q.automaticSquareOff!==false||typeof q.asOf!=='string'||!Number.isFinite(Date.parse(q.asOf))||
 !Array.isArray(q.items)||q.items.length!==list.length)return null;
 const items:ReviewItem[]=[],seen=new Set<string>();
 for(const r of q.items){
  if(!object(r)||!identifier(r.scenarioId)||seen.has(r.scenarioId)||!list.some(i=>i.scenarioId===r.scenarioId&&i.horizon===r.horizon)||
  typeof r.expiry!=='string'||!/^\d{4}-\d\d-\d\d$/.test(r.expiry)||!Number.isFinite(Date.parse(r.expiry+'T00:00:00Z'))||
  !qty(r.remainingQuantity)||r.remainingQuantity>1000000||!reviewStatuses.includes(r.lifecycleStatus)||
  !(r.declaredSessionsRemaining===null||qty(r.declaredSessionsRemaining)&&r.declaredSessionsRemaining<=120)||
  typeof r.expirySessionEnded!=='boolean'||!reviewPriorities.includes(r.priority)||!Array.isArray(r.reasons)||r.reasons.length>30||r.reasons.some((x:unknown)=>!identifier(x)))return null;
  const closed=r.lifecycleStatus.startsWith('PAPER_CLOSED_');
  if(closed!==(r.remainingQuantity===0)||closed&&(r.priority!==(r.lifecycleStatus==='PAPER_CLOSED_RECONCILED'?'CLOSED':'CLOSED_REVIEW'))||
   !closed&&(r.expirySessionEnded!==(r.priority==='EXPIRED_RESIDUAL')||['CLOSED','CLOSED_REVIEW'].includes(r.priority)))return null;
  if(items.length&&reviewPriorities.indexOf(r.priority)<reviewPriorities.indexOf(items[items.length-1].priority))return null;
  seen.add(r.scenarioId);
  items.push({scenarioId:r.scenarioId,horizon:r.horizon,expiry:r.expiry,remainingQuantity:r.remainingQuantity,lifecycleStatus:r.lifecycleStatus,
   declaredSessionsRemaining:r.declaredSessionsRemaining,expirySessionEnded:r.expirySessionEnded,priority:r.priority,reasons:r.reasons});
 }
 return {asOf:q.asOf,items};
}
export function parsePositionalHorizonRisk(raw:unknown):HorizonRiskRow[]|null{
 const exposure=parsePositionalExposure(raw),queue=parsePositionalReviewQueue(raw);
 if(!exposure||!queue||!object(raw)||!object(raw.horizonRisk)||!Array.isArray(raw.items))return null;
 const h=raw.horizonRisk;
 if(h.source!=='DECLARED_OFFLINE_SCENARIO_REPLAY'||h.status!=='HYPOTHETICAL_COMPLETE'||h.asOf!==queue.asOf||h.sharedCapitalLedger!==false||
  h.calendarAuthenticated!==false||h.orderAuthorized!==false||h.optimalHorizon!==null||h.empiricalProfitabilityProven!==false||!Array.isArray(h.rows)||h.rows.length!==4)return null;
 const inputs:HorizonRiskInput[]=[];
 for(const item of raw.items){
  const q=queue.items.find(x=>x.scenarioId===item.scenarioId),r=item.horizonRiskInput,f=item.simulatedCashFlow;
  if(!q||!object(r)||!object(f)||r.horizon!==q.horizon||r.remainingQuantity!==q.remainingQuantity||r.priority!==q.priority||
   r.declaredSessionsRemaining!==q.declaredSessionsRemaining||r.remainingPremiumCostPaise!==f.remainingPremiumCostPaise)return null;
  inputs.push(r as HorizonRiskInput);
 }
 const expected=summarizeHorizonRisk(inputs);
 if(!expected||expected.some((r,i)=>!object(h.rows[i])||Object.keys(h.rows[i]).length!==Object.keys(r).length||
  Object.entries(r).some(([k,v])=>h.rows[i][k]!==v)||r.remainingPremiumCostPaise!==exposure.byHorizon[i].remainingPremiumCostPaise||
  r.openScenarios!==exposure.byHorizon[i].openScenarios))return null;
 return expected;
}
export function parsePositionalReservationSnapshot(raw:unknown):PaperReservationSnapshot|null{
 const horizons=parsePositionalHorizonRisk(raw),queue=parsePositionalReviewQueue(raw);
 if(!horizons||!queue||!object(raw)||!Array.isArray(raw.items)||!object(raw.reservationSnapshot))return null;
 for(const item of raw.items){
  const q=queue.items.find(x=>x.scenarioId===item.scenarioId);
  if(!q||q.lifecycleStatus!==item.lifecycleStatus||q.remainingQuantity!==item.remainingQuantity)return null;
 }
 const expected=summarizePaperReservations(raw.items as PaperReservationRowInput[],queue.asOf);
 if(!expected||JSON.stringify(expected)!==JSON.stringify(raw.reservationSnapshot))return null;
 return expected;
}
export function parsePositionalPaperReport(raw:unknown,id:string):Report|null{
 if(!safe(raw)||!object(raw)||raw.scenarioId!==id||!['1W','2W','4W','8W'].includes(raw.horizon)||!['CE','PE'].includes(raw.optionType)||!object(raw.report)||!qty(raw.revision)||raw.revision<1||raw.revision>256||typeof raw.tailHash!=='string'||!/^[a-f0-9]{64}$/.test(raw.tailHash)||typeof raw.simulatedScope!=='string'||!/^SIMULATED_[a-f0-9]{64}$/.test(raw.simulatedScope))return null;
 const cash=raw.simulatedCashFlow;
 if(cash!=null&&(!object(cash)||!Number.isSafeInteger(cash.simulatedGrossClosedPnlPaise)||!qty(cash.simulatedExitProceedsPaise)||!qty(cash.remainingPremiumCostPaise)||cash.actualRealizedPnlPaise!==null||cash.feesVerified!==false||cash.brokerFillVerified!==false))return null;
 const r=raw.report;
 if(r.mode!=='OFFLINE_PAPER_ONLY'||r.executionAuthorized!==false||r.productionSafe!==false||r.brokerAuthenticated!==false||r.brokerStopInstalled!==false||r.orderInstruction!==null||
  !['WAITING_FOR_RECONCILIATION','BLOCKED_PROTECTION','EXIT_REVIEW','RECONCILED_PAPER_HOLD','PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT','PAPER_CLOSED_PENDING_RECONCILIATION','PAPER_CLOSED_RECONCILED'].includes(r.status)||
  !qty(r.paperRemainingQuantity)||!qty(r.openExitRequestQuantity)||
  !(r.simulatedStressedLossINR===null||typeof r.simulatedStressedLossINR==='number'&&Number.isFinite(r.simulatedStressedLossINR)&&r.simulatedStressedLossINR>=0)||
  !Array.isArray(r.reasons)||r.reasons.length>30||r.reasons.some((v:unknown)=>!identifier(v)))return null;
 // Bind actionable lot quantities and timestamps to the displayed journal revision.
 const journal=raw.journal;
 if(!object(journal)||journal.schemaVersion!=='ADAPTIVE_POSITIONAL_PAPER_JOURNAL_V1'||journal.mode!=='OFFLINE_PAPER_ONLY'||
  !Array.isArray(journal.entries)||journal.entries.length!==raw.revision)return null;
 const first=journal.entries[0],last=journal.entries[journal.entries.length-1];
 if(!object(first)||!object(first.event)||first.sequence!==1||first.event.kind!=='OPEN_PAPER_NRML'||
  first.event.positionId!==id||first.event.accountScopeId!==raw.simulatedScope||!qty(first.event.lotSize)||first.event.lotSize<1||first.event.lotSize>10000||
  !qty(first.event.quantity)||first.event.quantity<1||first.event.quantity>1000000||first.event.quantity%first.event.lotSize!==0||
  !object(last)||!object(last.event)||last.sequence!==raw.revision||last.hash!==raw.tailHash||r.journalTailHash!==raw.tailHash||
  !Number.isFinite(eventClock(first.event.at))||!Number.isFinite(eventClock(last.event.at))||eventClock(last.event.at)<eventClock(first.event.at))return null;
 const lotSize=first.event.lotSize,latestEventAt=last.event.at,openedAt=first.event.at,instrumentKey=first.event.instrumentKey;
 if(typeof instrumentKey!=='string'||!/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(instrumentKey))return null;
 let latestSnapshotAt:string|null=null,latestQuoteAt:string|null=null,observationBoundaryAt:string|null=null,previousClock=eventClock(openedAt);
 for(const [i,row] of journal.entries.entries()){
  if(!object(row)||row.sequence!==i+1||!object(row.event))return null;
  const e=row.event,t=eventClock(e.at);
  if(!Number.isFinite(t)||t<previousClock)return null;
  previousClock=t;
  if(e.kind==='RECOVERY_STARTED'){observationBoundaryAt=e.at;latestQuoteAt=null;latestSnapshotAt=null;}
  if(e.kind==='SIMULATED_EXIT_FILL')observationBoundaryAt=e.at;
  if(e.kind==='MOCK_BROKER_SNAPSHOT'){
   const snap=e.snapshot;
   if(!object(snap)||snap.source!=='SIMULATED_BROKER_FIXTURE'||snap.accountScopeId!==raw.simulatedScope||
    snap.instrumentKey!==instrumentKey||snap.productType!=='NRML'||snap.accountView!=='COMPLETE'||
    !Number.isFinite(eventClock(snap.checkedAt))||eventClock(snap.checkedAt)>t||eventClock(snap.checkedAt)<eventClock(openedAt)||
    latestSnapshotAt!==null&&eventClock(snap.checkedAt)<=eventClock(latestSnapshotAt))return null;
   latestSnapshotAt=snap.checkedAt;
  }
  if(e.kind==='OPTION_L1_OBSERVED'){
   if(!object(e.quote)||e.quote.instrumentKey!==instrumentKey||!Number.isFinite(eventClock(e.quote.observedAt))||
    eventClock(e.quote.observedAt)>t||eventClock(e.quote.observedAt)<eventClock(openedAt)||
    latestQuoteAt!==null&&eventClock(e.quote.observedAt)<=eventClock(latestQuoteAt))return null;
   latestQuoteAt=e.quote.observedAt;
  }
 }
 if(r.openExitRequestQuantity>r.paperRemainingQuantity||r.paperRemainingQuantity>first.event.quantity||
  r.paperRemainingQuantity%lotSize!==0||r.openExitRequestQuantity%lotSize!==0||
  r.status.startsWith('PAPER_CLOSED_')!==(r.paperRemainingQuantity===0)||
  (['PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'].includes(r.status)&&r.openExitRequestQuantity===0))return null;
 const pendingExitReviewId=raw.pendingExitReviewId===undefined?null:raw.pendingExitReviewId;
 if(pendingExitReviewId!==null&&(!identifier(pendingExitReviewId)||r.openExitRequestQuantity===0))return null;
 if(raw.pendingExitReviewId===null&&r.openExitRequestQuantity>0)return null;
 return {latestSnapshotAt,instrumentKey,openedAt,latestQuoteAt,observationBoundaryAt,lotSize,latestEventAt,pendingExitReviewId,horizon:raw.horizon,optionType:raw.optionType,revision:raw.revision,tailHash:raw.tailHash,simulatedScope:raw.simulatedScope,cashFlow:cash?{gross:cash.simulatedGrossClosedPnlPaise,proceeds:cash.simulatedExitProceedsPaise,remainingCost:cash.remainingPremiumCostPaise}:null,status:r.status,paperRemainingQuantity:r.paperRemainingQuantity,openExitRequestQuantity:r.openExitRequestQuantity,simulatedStressedLossINR:r.simulatedStressedLossINR,reasons:r.reasons};
}
export function paperExitQuoteBlocked(report:Report){
 return report.reasons.some(reason=>reason.startsWith('EXIT_REVIEW_FIRST_QUOTE_')||reason==='EXIT_REVIEW_AWAITING_FIRST_ELIGIBLE_QUOTE');
}
const paperReviewReasons=['MANUAL_REVIEW','STOP_REVIEW','TARGET_REVIEW','GIVEBACK_REVIEW','EXPIRY_REVIEW','OVERNIGHT_GAP_REVIEW'] as const;
/** Creates only an operator intent; no price, fill or broker instruction. */
export function buildPaperExitReview(report:Report,eventId:string,requestId:string,at:string,quantityText:string,reason:string){
 if(report.pendingExitReviewId!==null||report.openExitRequestQuantity!==0||!qty(report.paperRemainingQuantity)||report.paperRemainingQuantity===0||
  !qty(report.lotSize)||report.lotSize<1||!identifier(eventId)||!identifier(requestId)||
  !paperReviewReasons.some(r=>r===reason)||!/^\d{1,7}$/.test(quantityText)||
  !Number.isFinite(eventClock(at))||!Number.isFinite(eventClock(report.latestEventAt))||eventClock(at)<eventClock(report.latestEventAt))return null;
 const quantity=Number(quantityText);
 if(!qty(quantity)||quantity===0||quantity>report.paperRemainingQuantity||quantity%report.lotSize!==0)return null;
 return {expectedRevision:report.revision,expectedTailHash:report.tailHash,events:[{eventId,event:{kind:'OPERATOR_EXIT_REVIEW_REQUESTED',at,requestId,quantity,reason}}]};
}
const premiumText=(v:string)=>/^\d{1,6}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0&&Number(v)<=100000;
const depthText=(v:string)=>/^\d{1,8}$/.test(v)&&qty(Number(v))&&Number(v)>0&&Number(v)<=10000000;
/** Explicit hypothetical marks only. Never fetch, infer or substitute a price. */
export function buildPaperQuoteObservation(report:Report,input:{eventId:string;at:string;observedAt:string;bid:string;ask:string;bidQty:string;askQty:string}){
 const {eventId,at,observedAt,bid,ask,bidQty,askQty}=input;
 const receipt=eventClock(at),observed=eventClock(observedAt),last=eventClock(report.latestEventAt),opened=eventClock(report.openedAt);
 if(report.paperRemainingQuantity===0||!identifier(eventId)||!/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(report.instrumentKey)||
  ![receipt,observed,last,opened].every(Number.isFinite)||receipt<last||observed>receipt||observed<opened||
  (report.latestQuoteAt!==null&&(!Number.isFinite(eventClock(report.latestQuoteAt))||observed<=eventClock(report.latestQuoteAt)))||
  (report.observationBoundaryAt!==null&&(!Number.isFinite(eventClock(report.observationBoundaryAt))||observed<=eventClock(report.observationBoundaryAt)))||
  !premiumText(bid)||!premiumText(ask)||Number(ask)<=Number(bid)||!depthText(bidQty)||!depthText(askQty))return null;
 return {expectedRevision:report.revision,expectedTailHash:report.tailHash,events:[{eventId,event:{kind:'OPTION_L1_OBSERVED',at,quote:{observedAt,instrumentKey:report.instrumentKey,bid:Number(bid),ask:Number(ask),bidQty:Number(bidQty),askQty:Number(askQty)}}}]};
}
const fixtureProtectionStatuses=['ACTIVE_NATIVE_SELL','ABSENT','UNKNOWN','CANCEL_PENDING','CANCELLED','FILLED','REJECTED'] as const;
const snapshotCount=(v:string)=>/^\d{1,7}$/.test(v)&&qty(Number(v))&&Number(v)<=1000000;
const blankSnapshot=()=>({eventId:'',at:'',checkedAt:'',netLongQuantity:'',netShortQuantity:'',protectedQuantity:'',unresolvedOtherSellOrders:'',protectionStatus:'',protectionOrderId:'',stopTrigger:''});
type SnapshotDraft=ReturnType<typeof blankSnapshot>;
/** Record explicit simulated account evidence including mismatches. Never synthesize protection from the position. */
export function buildPaperReconciliation(report:Report,d:SnapshotDraft){
 const receipt=eventClock(d.at),checked=eventClock(d.checkedAt),last=eventClock(report.latestEventAt),opened=eventClock(report.openedAt);
 if(!identifier(d.eventId)||!/^SIMULATED_[a-f0-9]{64}$/.test(report.simulatedScope)||!/^(NSE_FO|BSE_FO)\|[0-9]{1,20}$/.test(report.instrumentKey)||
  ![receipt,checked,last,opened].every(Number.isFinite)||receipt<last||checked>receipt||checked<opened||
  (report.latestSnapshotAt!==null&&(!Number.isFinite(eventClock(report.latestSnapshotAt))||checked<=eventClock(report.latestSnapshotAt)))||
  (report.observationBoundaryAt!==null&&(!Number.isFinite(eventClock(report.observationBoundaryAt))||checked<=eventClock(report.observationBoundaryAt)))||
  ![d.netLongQuantity,d.netShortQuantity,d.protectedQuantity,d.unresolvedOtherSellOrders].every(snapshotCount)||
  !fixtureProtectionStatuses.some(s=>s===d.protectionStatus)||
  (d.protectionOrderId!==''&&!identifier(d.protectionOrderId))||(d.stopTrigger!==''&&!premiumText(d.stopTrigger)))return null;
 return {expectedRevision:report.revision,expectedTailHash:report.tailHash,events:[{eventId:d.eventId,event:{kind:'MOCK_BROKER_SNAPSHOT',at:d.at,
  snapshot:{source:'SIMULATED_BROKER_FIXTURE',checkedAt:d.checkedAt,accountScopeId:report.simulatedScope,instrumentKey:report.instrumentKey,productType:'NRML',accountView:'COMPLETE',
   netLongQuantity:Number(d.netLongQuantity),netShortQuantity:Number(d.netShortQuantity),protectedQuantity:Number(d.protectedQuantity),unresolvedOtherSellOrders:Number(d.unresolvedOtherSellOrders),
   protectionStatus:d.protectionStatus,protectionOrderId:d.protectionOrderId||null,stopTrigger:d.stopTrigger===''?null:Number(d.stopTrigger)}}}]};
}
/** Recovery invalidates previous fixture evidence; does not change holdings or cancel an exit review. */
export function buildPaperRecovery(report:Report,eventId:string,at:string){
 if(!identifier(eventId)||!Number.isFinite(eventClock(at))||!Number.isFinite(eventClock(report.latestEventAt))||eventClock(at)<eventClock(report.latestEventAt))return null;
 return {expectedRevision:report.revision,expectedTailHash:report.tailHash,events:[{eventId,event:{kind:'RECOVERY_STARTED',at}}]};
}
/** Build one explicit paper withdrawal against the displayed revision, never a broker cancellation. */
export function buildPaperWithdrawal(report:Report,eventId:string,at:string,reason:'OPERATOR_WITHDRAWN'|'STALE_REVIEW'){
 if(!report.pendingExitReviewId||!identifier(report.pendingExitReviewId)||!qty(report.openExitRequestQuantity)||report.openExitRequestQuantity===0||
   report.openExitRequestQuantity>report.paperRemainingQuantity||!identifier(eventId)||!['OPERATOR_WITHDRAWN','STALE_REVIEW'].includes(reason)||
   typeof at!=='string'||at.length>40||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(at)||!Number.isFinite(Date.parse(at)))return null;
 return {expectedRevision:report.revision,expectedTailHash:report.tailHash,events:[{eventId,event:{kind:'OPERATOR_EXIT_REVIEW_WITHDRAWN',at,requestId:report.pendingExitReviewId,reason}}]};
}
export const PositionalPaperScenarioPanel:React.FC<{ownerId:string}>=({ownerId})=><OwnerPositionalPaperScenarioPanel key={ownerId} ownerId={ownerId}/>;
const OwnerPositionalPaperScenarioPanel:React.FC<{ownerId:string}>=({ownerId})=>{
 const [items,setItems]=useState<Item[]|null>(null),[detail,setDetail]=useState<Report|null>(null),[error,setError]=useState(''),[selected,setSelected]=useState('');
 const [exposure,setExposure]=useState<Exposure|null>(null);
 const [reviewQueue,setReviewQueue]=useState<ReviewQueue|null>(null);
 const [horizonRisk,setHorizonRisk]=useState<HorizonRiskRow[]|null>(null);
 const [reservation,setReservation]=useState<PaperReservationSnapshot|null>(null);
 const [admission,setAdmission]=useState<StoredAdmissionPolicy|null|undefined>(undefined);
 useEffect(()=>{if(!reservation)return;const timer=setTimeout(()=>setReservation(null),60000);return ()=>clearTimeout(timer);},[reservation]);
 const pending=useRef<AbortController|null>(null);
 const mutation=useRef<AbortController|null>(null);
 const [busy,setBusy]=useState(false),[newId,setNewId]=useState(''),[createJson,setCreateJson]=useState(''),[eventJson,setEventJson]=useState(''),[fillAt,setFillAt]=useState(''),[fillId,setFillId]=useState('');
 const [withdrawId,setWithdrawId]=useState(''),[withdrawAt,setWithdrawAt]=useState(''),[withdrawReason,setWithdrawReason]=useState<'OPERATOR_WITHDRAWN'|'STALE_REVIEW'>('OPERATOR_WITHDRAWN');
 const [reviewEventId,setReviewEventId]=useState(''),[reviewId,setReviewId]=useState(''),[reviewAt,setReviewAt]=useState(''),[reviewQty,setReviewQty]=useState(''),[reviewReason,setReviewReason]=useState('MANUAL_REVIEW');
 const resetReview=()=>{setReviewEventId('');setReviewId('');setReviewAt('');setReviewQty('');setReviewReason('MANUAL_REVIEW');};
 const blankQuote={eventId:'',at:'',observedAt:'',bid:'',ask:'',bidQty:'',askQty:''};
 const [quoteInput,setQuoteInput]=useState(blankQuote),[recoveryId,setRecoveryId]=useState(''),[recoveryAt,setRecoveryAt]=useState('');
 const [snapshotDraft,setSnapshotDraft]=useState(blankSnapshot);
 const resetEvidence=()=>{setQuoteInput(blankQuote);setRecoveryId('');setRecoveryAt('');setSnapshotDraft(blankSnapshot());};
 const [notice,setNotice]=useState('');
 const [entryMode,setEntryMode]=useState<'structured'|'manual'|'adaptive'>('structured');
 const [openingDraft,setOpeningDraft]=useState(blankOpening);
 const request=async(id?:string)=>{
  if(mutation.current)return;
  resetReview();resetEvidence();setEventJson('');setFillAt('');setFillId('');setWithdrawId('');setWithdrawAt('');setWithdrawReason('OPERATOR_WITHDRAWN');
  pending.current?.abort();const controller=new AbortController();pending.current=controller;setError('');setDetail(null);setReservation(null);setAdmission(undefined);
  if(!id){setItems(null);setSelected('');setExposure(null);setReviewQueue(null);setHorizonRisk(null);}else setSelected(id);
  try{
   const res=await apiFetch('/api/auth/positional-paper'+(id?'/'+encodeURIComponent(id):''),{signal:controller.signal});
   if(!res.ok)throw Error('unavailable');
   const raw:unknown=await res.json();
   if(controller.signal.aborted)return;
   if(id){const value=parsePositionalPaperReport(raw,id);if(!value)throw Error('invalid');setDetail(value);}
   else{const value=parsePositionalPaperList(raw);if(!value)throw Error('invalid');setItems(value);setExposure(parsePositionalExposure(raw));setReviewQueue(parsePositionalReviewQueue(raw));setHorizonRisk(parsePositionalHorizonRisk(raw));setReservation(parsePositionalReservationSnapshot(raw));setAdmission(parseStoredAdmissionPolicy(raw));}
  }catch{if(!controller.signal.aborted)setError('Hypothetical scenario evidence unavailable. No execution authority.');}
 };
 const mutate=async(action:'create'|'batch'|'simulate'|'withdraw'|'review'|'quote'|'recovery'|'reconcile')=>{
  if(mutation.current)return;
  const id=action==='create'?newId.trim():selected;
  if(!identifier(id)||action!=='create'&&!detail){setError('Choose a valid scenario and refresh its revision.');return;}
  let payload:unknown;
  try{
   if(action==='create'){
    if(entryMode==='structured'){
     const built=buildStructuredOpening(openingDraft);if(!built.ok)throw Error('invalid structured opening');
     payload=built.payload;
    }else{
     if(createJson.length>(entryMode==='adaptive'?524288:262144))throw Error('too large');
     payload=JSON.parse(createJson);if(!object(payload))throw Error('invalid object');
    }
   }else if(action==='batch'){
    if(eventJson.length>131072)throw Error('too large');
    const events=JSON.parse(eventJson);
    if(!Array.isArray(events)||events.length<1||events.length>16)throw Error('invalid events');
    payload={expectedRevision:detail!.revision,expectedTailHash:detail!.tailHash,events};
   }else if(action==='quote'){
    payload=buildPaperQuoteObservation(detail!,quoteInput);
    if(!payload)throw Error('invalid observation');
   }else if(action==='reconcile'){
    payload=buildPaperReconciliation(detail!,snapshotDraft);
    if(!payload)throw Error('invalid reconciliation fixture');
   }else if(action==='recovery'){
    payload=buildPaperRecovery(detail!,recoveryId.trim(),recoveryAt.trim());
    if(!payload)throw Error('invalid recovery');
   }else if(action==='review'){
    payload=buildPaperExitReview(detail!,reviewEventId.trim(),reviewId.trim(),reviewAt.trim(),reviewQty.trim(),reviewReason);
    if(!payload)throw Error('invalid review');
   }else if(action==='withdraw'){
    payload=buildPaperWithdrawal(detail!,withdrawId.trim(),withdrawAt.trim(),withdrawReason);
    if(!payload)throw Error('invalid withdrawal');
   }else{
    if(!identifier(fillId.trim())||!fillAt.trim())throw Error('invalid fill');
    payload={expectedRevision:detail!.revision,expectedTailHash:detail!.tailHash,eventId:fillId.trim(),at:fillAt.trim()};
   }
  }catch{setError('Invalid paper-only input. Use the documented JSON schema and explicit event timestamps.');return;}
  pending.current?.abort();setExposure(null);setReviewQueue(null);setHorizonRisk(null);setReservation(null);setAdmission(undefined);
  const controller=new AbortController();mutation.current=controller;setBusy(true);setError('');setNotice('');
  try{
   const suffix=action==='batch'||action==='withdraw'||action==='review'||action==='quote'||action==='recovery'||action==='reconcile'?'/event-batch':action==='simulate'?'/simulate-exit':entryMode==='adaptive'?'/from-signal':'';
   const res=await apiFetch('/api/auth/positional-paper/'+encodeURIComponent(id)+suffix,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal});
   if(!res.ok)throw Error(res.status===409?'Conflict':'Unconfirmed');
   const parsed=parsePositionalPaperReport(await res.json(),id);
   if(!parsed)throw Error('Unconfirmed');
   if(!controller.signal.aborted){
    setSelected(id);setDetail(parsed);setNotice('Simulated journal updated. No broker order or actual fill.');
    setItems(old=>{const item={scenarioId:id,revision:parsed.revision,horizon:parsed.horizon,optionType:parsed.optionType,status:'STORED_SIMULATION'};return [...(old??[]).filter(x=>x.scenarioId!==id),item].sort((a,b)=>a.scenarioId.localeCompare(b.scenarioId));});
    resetReview();resetEvidence();if(action==='create'){setOpeningDraft(blankOpening());setCreateJson('');}setEventJson('');setFillAt('');setFillId('');setWithdrawId('');setWithdrawAt('');setWithdrawReason('OPERATOR_WITHDRAWN');
   }
  }catch{if(!controller.signal.aborted){setDetail(null);setError('Update rejected or outcome unconfirmed. Refresh before retrying; never assume a fill.');}}
  finally{if(mutation.current===controller){mutation.current=null;setBusy(false);}}
 };
 useEffect(()=>{setBusy(false);setNotice('');setNewId('');setCreateJson('');setEntryMode('structured');setOpeningDraft(blankOpening());void request();return ()=>{pending.current?.abort();mutation.current?.abort();mutation.current=null;};},[ownerId]);
 return <section className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
  <div className="flex items-center justify-between"><h2 className="font-semibold text-slate-100">Positional NRML paper scenarios</h2><button type="button" disabled={busy} onClick={()=>void request()} className="border rounded px-3 py-1 text-xs">Refresh</button></div>
  <p className="text-xs text-amber-300">Owner-operated hypothetical 1/2/4/8-week research only. Not broker positions, verified exchange calendar, actual fills, or live stops. Existing MIS trading is separate.</p>
  {notice&&<p role="status" className="text-xs text-emerald-300">{notice}</p>}
  {error&&<p role="status" className="text-xs text-amber-300">{error}</p>}
  {items===null&&!error&&<p className="text-xs text-slate-400">Loading scenario evidence…</p>}
  {items!==null&&<div className="border border-slate-700 rounded p-3 space-y-2 text-xs">
   <h3 className="font-semibold text-slate-100">Hypothetical scenario capital exposure</h3>
   <p className="text-amber-300">Independent scenarios may overlap. Not shared account capital, broker margin, or verified returns. Fees excluded.</p>
   {exposure?<><p>Remaining premium cost: ₹{(exposure.totals.remainingPremiumCostPaise/100).toLocaleString('en-IN')} · simulated gross closed P&amp;L: ₹{(exposure.totals.simulatedGrossClosedPnlPaise/100).toLocaleString('en-IN')}</p>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Horizon</th><th>Open / closed</th><th>Remaining premium</th><th>Gross closed P&amp;L</th></tr></thead><tbody>
    {exposure.byHorizon.map(r=><tr key={r.horizon}><td>{r.horizon}</td><td>{r.openScenarios} / {r.closedScenarios}</td><td>₹{(r.remainingPremiumCostPaise/100).toLocaleString('en-IN')}</td><td>₹{(r.simulatedGrossClosedPnlPaise/100).toLocaleString('en-IN')}</td></tr>)}
    </tbody></table></div></>:<p role="status" className="text-amber-300">Complete exposure unavailable or stale. Refresh to obtain a new owner snapshot.</p>}
  </div>}
  {items!==null&&<div className="border border-slate-700 rounded p-3 space-y-2 text-xs">
   <h3 className="font-semibold text-slate-100">Four-horizon risk comparison</h3>
   <p className="text-amber-300">Independent hypothetical scenarios; concentration is share of modeled residual debit, not shared capital. Unknown stress is never treated as zero. No optimal horizon inferred.</p>
   {horizonRisk?<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Horizon</th><th>Debit share</th><th>Review / open</th><th>Expiry risk</th><th>Stress loss</th><th>Minimum sessions / minutes</th></tr></thead><tbody>
   {horizonRisk.map(r=><tr key={r.horizon}><td>{r.horizon}</td><td>{r.residualDebitShareBps===null?'—':(r.residualDebitShareBps/100).toFixed(2)+'%'}</td><td>{r.reviewRequiredCount} / {r.openScenarios}</td><td>{r.expiryRiskCount} ({r.expiredResidualCount} expired)</td><td>{r.completeStressedLossPaise===null?'Incomplete: known ₹'+(r.knownStressedLossPaise/100).toLocaleString('en-IN')+'; '+r.unknownStressCount+' unknown':'₹'+(r.completeStressedLossPaise/100).toLocaleString('en-IN')}</td><td>{r.minimumDeclaredSessions??'—'} / {r.minimumDeclaredMinutes??'—'}{r.unknownCalendarCount>0?' (incomplete)':''}</td></tr>)}
   </tbody></table></div>:<p role="status" className="text-amber-300">Complete horizon comparison unavailable or stale.</p>}
   <h3 className="font-semibold text-slate-100">Positional lifecycle review queue</h3>
   <p className="text-amber-300">Declared offline sessions only. No automatic expiry settlement, 15:15 square-off, broker exit or capital release.</p>
   {reviewQueue?<><p>Snapshot: {reviewQueue.asOf} · review-required: {reviewQueue.items.filter(r=>!['HOLD','CLOSED'].includes(r.priority)).length}</p>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Scenario</th><th>Horizon / expiry</th><th>Remaining units</th><th>Review priority</th><th>Declared sessions left</th></tr></thead><tbody>
    {reviewQueue.items.map(r=><tr key={r.scenarioId}><td><button type="button" disabled={busy} onClick={()=>void request(r.scenarioId)} className="underline">{r.scenarioId}</button></td><td>{r.horizon} / {r.expiry}</td><td>{r.remainingQuantity}</td><td className={['HOLD','CLOSED'].includes(r.priority)?'text-slate-300':'text-amber-300'}>{r.priority.replaceAll('_',' ')}<div className="text-slate-400">{r.lifecycleStatus.replaceAll('_',' ')}</div></td><td>{r.declaredSessionsRemaining??'Unknown'}</td></tr>)}
    </tbody></table></div></>:<p role="status" className="text-amber-300">Complete review queue unavailable or stale. Refresh to obtain a new snapshot.</p>}
  </div>}
  {items!==null&&<section className="border border-slate-700 rounded p-3 space-y-2 text-xs">
   <h3 className="font-semibold text-slate-100">Conservative hypothetical capital reservations</h3>
   <p className="text-amber-300">Read-only owner journal calculation. Pending reconciliation retains original debit; no simulated proceeds credited. No real capital reserved or released.</p>
   {reservation?<><p>Snapshot: {reservation.asOf} · reserved debit ₹{(reservation.reservedDebitPaise/100).toLocaleString('en-IN')} · unreconciled debit ₹{(reservation.unreconciledDebitPaise/100).toLocaleString('en-IN')}</p>
    <p>{reservation.reservedStressLossPaise===null?'Stress incomplete ('+reservation.unknownStressCount+' unknown scenarios); sizing blocked':'Known journal stress ₹'+(reservation.reservedStressLossPaise/100).toLocaleString('en-IN')}</p>
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Horizon</th><th>Reserved debit</th><th>Unreconciled debit</th><th>Stress</th></tr></thead><tbody>{reservation.byHorizon.map(r=><tr key={r.horizon}><td>{r.horizon}</td><td>₹{(r.reservedDebitPaise/100).toLocaleString('en-IN')}</td><td>₹{(r.unreconciledDebitPaise/100).toLocaleString('en-IN')}</td><td>{r.reservedStressLossPaise===null?'Unknown':'₹'+(r.reservedStressLossPaise/100).toLocaleString('en-IN')}</td></tr>)}</tbody></table></div></>:<p role="status" className="text-amber-300">Reservation snapshot unavailable or older than 60 seconds since refresh. Refresh before reviewing sizing.</p>}
  </section>}
  <PaperCapitalAdmissionPanel stored={admission} busy={busy} onRefresh={()=>void request()}/>
  <PaperPortfolioBreachPanel key={ownerId} ownerId={ownerId} busy={busy} parse={parseOwnerPortfolioBreach} onReview={id=>void request(id)}/>
  <PaperIncidentHistoryPanel key={ownerId} ownerId={ownerId}/>
  {items?.length===0&&<p className="text-xs text-slate-400">No stored scenarios. Create a hypothetical scenario below.</p>}
  {items?.map(x=><div key={x.scenarioId} className="flex items-center justify-between gap-2 border-b border-slate-800 py-2 text-xs"><span>{x.scenarioId} · {x.horizon||'Unknown'} {x.optionType||''} · revision {x.revision??'—'}</span><button type="button" disabled={busy||x.status!=='STORED_SIMULATION'} className="border rounded px-2 py-1 disabled:opacity-50" onClick={()=>void request(x.scenarioId)}>Review</button></div>)}
  <details className="border border-slate-700 rounded p-3 text-xs space-y-2"><summary>Create hypothetical scenario</summary>
   <label className="block">Scenario source <select value={entryMode} disabled={busy} onChange={e=>{setEntryMode(e.target.value==='adaptive'?'adaptive':e.target.value==='manual'?'manual':'structured');setCreateJson('');setOpeningDraft(blankOpening());}} className="bg-slate-950 border rounded p-2"><option value="structured">Structured hypothetical opening</option><option value="manual">Manual opening (advanced JSON)</option><option value="adaptive">Adaptive replay fixture (derive opening)</option></select></label>
   {entryMode==='structured'?null:entryMode==='manual'?<p>Supply horizon, optionType, maxPaidDebitPaise, policy, sessions and opening (at, instrumentKey, expiry, lotSize, quantity, entryAsk, initialStop).</p>:<p>Supply SIMULATED_ADAPTIVE_REPLAY source, instrument, horizon, decisionAt, candles, chainObservedAt, chainAvailableAt, brokerContracts, chainByExpiry, nextQuote, lots, maxPaidDebitPaise, initialStopPercent, policy and sessions. Entry is derived only from the supplied causal fixture. No live market source authenticated.</p>}
   <p>No calendar or quotes are generated automatically.</p>
   <input aria-label="Scenario ID" value={newId} maxLength={128} disabled={busy} onChange={e=>setNewId(e.target.value)} placeholder="Scenario ID" className="w-full bg-slate-950 border rounded p-2"/>
   {entryMode==='structured'?<StructuredPositionalOpening draft={openingDraft} onChange={setOpeningDraft} busy={busy} reservation={reservation}/>:<textarea aria-label="Scenario JSON" value={createJson} maxLength={entryMode==='adaptive'?524288:262144} disabled={busy} onChange={e=>setCreateJson(e.target.value)} rows={5} placeholder="Paste explicit hypothetical scenario JSON" className="w-full bg-slate-950 border rounded p-2 font-mono"/>}
   <button type="button" disabled={busy||!identifier(newId.trim())||(entryMode==='structured'?!buildStructuredOpening(openingDraft).ok:!createJson)} onClick={()=>void mutate('create')} className="border rounded p-2 disabled:opacity-50">Create simulated scenario</button>
  </details>
  {detail&&<div className="border border-slate-700 rounded p-3 text-xs space-y-2"><p className="font-semibold">{selected}: {detail.status}</p><p>Remaining simulated units: {detail.paperRemainingQuantity} · pending review units: {detail.openExitRequestQuantity}</p><p>Stressed scenario loss: {detail.simulatedStressedLossINR===null?'Unavailable':'₹'+detail.simulatedStressedLossINR.toLocaleString('en-IN')}</p>{detail.reasons.map(reason=><p key={reason} className="text-amber-300">{reason}</p>)}
   {!busy&&detail.paperRemainingQuantity>0&&<StoredPremiumReviewPanel key={ownerId+':'+selected+':'+detail.revision+':'+detail.tailHash} scenarioId={selected} revision={detail.revision} tailHash={detail.tailHash} onPartialReview={units=>{if(!busy&&detail.openExitRequestQuantity===0&&units>0&&units<detail.paperRemainingQuantity&&units%detail.lotSize===0){resetReview();setReviewQty(String(units));setReviewReason('TARGET_REVIEW');}}}/>}
   <NativePaperObservationPanel key={ownerId+':'+selected} scenarioId={selected} ownerId={ownerId} captureAllowed={!busy&&detail.paperRemainingQuantity>0}/>
   <p>Revision {detail.revision} · simulated scope <span className="break-all">{detail.simulatedScope}</span></p>
   {detail.cashFlow&&<p>Simulated gross closed P&amp;L: ₹{(detail.cashFlow.gross/100).toLocaleString('en-IN')} · remaining premium cost ₹{(detail.cashFlow.remainingCost/100).toLocaleString('en-IN')} (fees excluded)</p>}
   <details className="space-y-2"><summary>Append explicit simulated events (up to 16)</summary><p>JSON array of eventId/event objects. All accepted or all rolled back.</p><textarea aria-label="Paper events JSON" disabled={busy} rows={4} maxLength={131072} value={eventJson} onChange={e=>setEventJson(e.target.value)} className="w-full bg-slate-950 border rounded p-2 font-mono"/><button type="button" disabled={busy||!eventJson} onClick={()=>void mutate('batch')} className="border rounded p-2 disabled:opacity-50">Append simulated event batch</button></details>
   {detail.paperRemainingQuantity>0&&<details className="border border-slate-700 rounded p-2 space-y-2">
    <summary>Record hypothetical bid / ask observation</summary>
    <p>Manual simulated evidence for {detail.instrumentKey}. Not a broker quote. Enter the actual fixture observation and receipt clocks separately; no quote is generated or authenticated here.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
     {([['eventId','Quote event ID'],['observedAt','Observed timestamp'],['at','Receipt timestamp'],['bid','Bid premium'],['ask','Ask premium'],['bidQty','Displayed bid units'],['askQty','Displayed ask units']] as const).map(([key,label])=><label key={key}>{label}<input aria-label={label} value={quoteInput[key]} disabled={busy} maxLength={key==='eventId'?128:key==='at'||key==='observedAt'?40:12} onChange={e=>setQuoteInput(old=>({...old,[key]:e.target.value}))} className="w-full bg-slate-950 border rounded p-2"/></label>)}
    </div>
    <p className="text-slate-400">Latest observed quote: {detail.latestQuoteAt??'None'} · fill/recovery cutoff: {detail.observationBoundaryAt??'None'}. Thin depth is valid evidence but does not establish a fill.</p>
    <button type="button" disabled={busy||!buildPaperQuoteObservation(detail,quoteInput)} onClick={()=>void mutate('quote')} className="border rounded p-2 disabled:opacity-50">Record hypothetical observation</button>
   </details>}
   <details className="border border-slate-700 rounded p-2 space-y-2">
    <summary>Record simulated account reconciliation</summary>
    <p>Explicit complete hypothetical NRML account fixture for {detail.instrumentKey}. Expected remaining units: {detail.paperRemainingQuantity}. Record actual fixture values even when they disagree; no auto-fill of quantities, broker access or stop installation.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
     {([['eventId','Reconciliation event ID'],['checkedAt','Snapshot capture timestamp'],['at','Snapshot receipt timestamp'],['netLongQuantity','Fixture net long units'],['netShortQuantity','Fixture net short units'],['protectedQuantity','Fixture protected units'],['unresolvedOtherSellOrders','Other unresolved SELL count'],['protectionOrderId','Fixture protection ID (optional)'],['stopTrigger','Fixture stop premium (optional)']] as const).map(([k,label])=><label key={k}>{label}<input aria-label={label} value={snapshotDraft[k]} disabled={busy} maxLength={k==='eventId'||k==='protectionOrderId'?128:k==='at'||k==='checkedAt'?40:12} onChange={e=>setSnapshotDraft(old=>({...old,[k]:e.target.value}))} className="w-full bg-slate-950 border rounded p-2"/></label>)}
    </div>
    <label>Fixture protection status <select aria-label="Fixture protection status" disabled={busy} value={snapshotDraft.protectionStatus} onChange={e=>setSnapshotDraft(old=>({...old,protectionStatus:e.target.value}))} className="bg-slate-950 border rounded p-1"><option value="">Choose explicit status</option>{fixtureProtectionStatuses.map(status=><option key={status} value={status}>{status.replaceAll('_',' ')}</option>)}</select></label>
    <p className="text-slate-400">Latest capture: {detail.latestSnapshotAt??'None'} · last fill/recovery cutoff: {detail.observationBoundaryAt??'None'}. Mismatched or unprotected fixtures remain blocked by the durable replay.</p>
    <button type="button" disabled={busy||!buildPaperReconciliation(detail,snapshotDraft)} onClick={()=>void mutate('reconcile')} className="border rounded p-2 disabled:opacity-50">Record hypothetical reconciliation</button>
   </details>
   <details className="border border-slate-700 rounded p-2 space-y-2">
    <summary>Record simulated recovery boundary</summary>
    <p>Explicitly reset prior fixture reconciliation and quote readiness, retaining simulated holdings and any pending exit review. No broker connection or actual restart is performed.</p>
    <label>Recovery event ID<input aria-label="Recovery event ID" disabled={busy} value={recoveryId} onChange={e=>setRecoveryId(e.target.value)} maxLength={128} className="w-full bg-slate-950 border rounded p-2"/></label>
    <label>Recovery timestamp<input aria-label="Recovery timestamp" disabled={busy} value={recoveryAt} onChange={e=>setRecoveryAt(e.target.value)} maxLength={40} placeholder="ISO timestamp with timezone" className="w-full bg-slate-950 border rounded p-2"/></label>
    <button type="button" disabled={busy||!buildPaperRecovery(detail,recoveryId.trim(),recoveryAt.trim())} onClick={()=>void mutate('recovery')} className="border rounded p-2 disabled:opacity-50">Record simulated recovery</button>
   </details>
   {detail.paperRemainingQuantity>0&&detail.openExitRequestQuantity===0&&<div className="border border-slate-700 rounded p-2 space-y-2">
    <h3 className="font-semibold">Request simulated exit review</h3>
    <p>Choose whole lots of the hypothetical remaining position ({detail.lotSize} units per lot). This only records a review intent; no fill or broker order.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
     <label>Event ID<input aria-label="Exit review event ID" disabled={busy} value={reviewEventId} onChange={e=>setReviewEventId(e.target.value)} maxLength={128} className="w-full bg-slate-950 border rounded p-2"/></label>
     <label>Request ID<input aria-label="Exit review request ID" disabled={busy} value={reviewId} onChange={e=>setReviewId(e.target.value)} maxLength={128} className="w-full bg-slate-950 border rounded p-2"/></label>
     <label>Event timestamp<input aria-label="Exit review timestamp" disabled={busy} value={reviewAt} onChange={e=>setReviewAt(e.target.value)} maxLength={40} placeholder="ISO timestamp with timezone" className="w-full bg-slate-950 border rounded p-2"/></label>
     <label>Units to review<input aria-label="Exit review quantity" inputMode="numeric" disabled={busy} value={reviewQty} onChange={e=>setReviewQty(e.target.value)} maxLength={7} className="w-full bg-slate-950 border rounded p-2"/></label>
    </div>
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>setReviewQty(String(detail.lotSize))} className="border rounded px-2 py-1">One lot</button><button type="button" disabled={busy} onClick={()=>setReviewQty(String(detail.paperRemainingQuantity))} className="border rounded px-2 py-1">All remaining</button></div>
    <label>Review reason <select disabled={busy} value={reviewReason} onChange={e=>setReviewReason(e.target.value)} className="bg-slate-950 border rounded p-1">{paperReviewReasons.map(reason=><option key={reason} value={reason}>{reason.replaceAll('_',' ')}</option>)}</select></label>
    <p className="text-slate-400">Last journal event: {detail.latestEventAt}. A subsequent fresh eligible observation and reconciliation are required before a simulated fill.</p>
    <button type="button" disabled={busy||!buildPaperExitReview(detail,reviewEventId.trim(),reviewId.trim(),reviewAt.trim(),reviewQty.trim(),reviewReason)} onClick={()=>void mutate('review')} className="block border rounded p-2 disabled:opacity-50">Request paper exit review</button>
   </div>}
   {detail.pendingExitReviewId&&detail.openExitRequestQuantity>0&&<div className="border border-slate-700 rounded p-2 space-y-2">
    <p>Pending paper review: <span className="font-mono">{detail.pendingExitReviewId}</span>. Withdraw only its unfilled review; prior simulated fills and remaining units stay unchanged. No broker cancellation.</p>
    <input aria-label="Withdrawal event ID" disabled={busy} value={withdrawId} onChange={e=>setWithdrawId(e.target.value)} maxLength={128} placeholder="Unique event ID" className="w-full bg-slate-950 border rounded p-2"/>
    <input aria-label="Withdrawal timestamp" disabled={busy} value={withdrawAt} onChange={e=>setWithdrawAt(e.target.value)} maxLength={40} placeholder="ISO timestamp with timezone" className="w-full bg-slate-950 border rounded p-2"/>
    <label>Reason <select disabled={busy} value={withdrawReason} onChange={e=>setWithdrawReason(e.target.value==='STALE_REVIEW'?'STALE_REVIEW':'OPERATOR_WITHDRAWN')} className="bg-slate-950 border rounded p-1"><option value="OPERATOR_WITHDRAWN">Operator withdrawn</option><option value="STALE_REVIEW">Stale review</option></select></label>
    <button type="button" disabled={busy||!buildPaperWithdrawal(detail,withdrawId.trim(),withdrawAt.trim(),withdrawReason)} onClick={()=>void mutate('withdraw')} className="block border rounded p-2 disabled:opacity-50">Withdraw pending paper review</button>
   </div>}
   {detail.openExitRequestQuantity>0&&paperExitQuoteBlocked(detail)&&<p className="text-amber-300">{detail.reasons.includes('EXIT_REVIEW_AWAITING_FIRST_ELIGIBLE_QUOTE')?'Await a fresh eligible post-request paper observation.':'First eligible quote is unavailable, expired, superseded or insufficient. Review or explicitly withdraw the pending paper request before creating a replacement; no automatic repricing.'}</p>}
   {['PAPER_EXIT_REVIEW_PENDING','PAPER_PARTIAL_EXIT'].includes(detail.status)&&!paperExitQuoteBlocked(detail)&&<div className="space-y-2"><p>Derive simulated exit from the stored post-request bid (never live).</p><input aria-label="Simulated fill event ID" disabled={busy} value={fillId} onChange={e=>setFillId(e.target.value)} maxLength={128} placeholder="Unique event ID" className="w-full bg-slate-950 border rounded p-2"/><input aria-label="Simulated evaluation timestamp" disabled={busy} value={fillAt} onChange={e=>setFillAt(e.target.value)} maxLength={40} placeholder="ISO timestamp with timezone" className="w-full bg-slate-950 border rounded p-2"/><button type="button" disabled={busy||!fillId||!fillAt} onClick={()=>void mutate('simulate')} className="border rounded p-2 disabled:opacity-50">Derive simulated exit</button></div>}
  </div>}
 </section>;
}

function parseOwnerPortfolioBreach(raw:unknown){return parsePortfolioBreach(raw,parsePositionalReservationSnapshot(raw));}
