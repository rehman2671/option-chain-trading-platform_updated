import type Database from 'better-sqlite3';
import type {VerifiedPrincipal} from '../../release/serverBrokerOwnerBinding.js';
import {readPositionalPaperScenario} from './durablePositionalPaperScenario.js';
import {readNativePaperObservations} from './nativePaperObservationArchive.js';
import {reviewPhase76NrmlPaperRisk,type Phase76PaperPolicy,type Phase76PaperQuote} from './adaptivePhase76NrmlPaperRiskMonitor.js';
import {validateBar} from '../historicalCandleArchive.js';

const authority={mode:'NATIVE_PAPER_RISK_REVIEW_ONLY' as const,orderAuthorized:false as const,liveExecutionAuthorized:false as const,
 brokerFillVerified:false as const,exchangeSourceIndependentlyAuthenticated:false as const,listingVerified:false as const,
 journalMutated:false as const,feesVerified:false as const,calendarAuthenticated:false as const};
const fail=(status:'INVALID'|'DENIED'|'UNAVAILABLE',reason:string)=>({...authority,status,reason});
const exact=(v:unknown,keys:string[]):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
const ts=(v:unknown)=>{const b=validateBar([v,1,1,1,1,0]);return b?Date.parse(b.timestamp):NaN;};
const day=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
const policyKeys=['source','armGainPremiumPoints','givebackAlertPremiumPoints','targetAlertPremiumPoints','minimumConfirmGapSeconds',
 'minimumBidDepthLotsForIndicativeMark','maximumQuoteAgeSeconds','maximumPaidDebitPlusFeesINR','maximumIndicativeLossINR','expiryReviewCalendarDays'];
/** A paper scenario may be based on an assumed entry even when its subsequent
 * observations are native adapter-reported books. No simulated quote or
 * synthetic broker snapshot is used in this separate review. No native
 * order, journal event, position change, or actual fill is produced. */
export function reviewNativePaperRisk(db:Database.Database,p:VerifiedPrincipal,scenarioId:string,input:unknown,now=Date.now()){
 if(!id(scenarioId)||!Number.isSafeInteger(now)||now<946684800000||now>=4102444800000||
  !exact(input,['asOf','policy','assumedExitFeePaise'])||!Number.isFinite(ts(input.asOf))||ts(input.asOf)>now||
  !exact(input.policy,policyKeys)||!Number.isSafeInteger(input.assumedExitFeePaise)||input.assumedExitFeePaise<0||input.assumedExitFeePaise>10000000)
  return fail('INVALID','INVALID_NATIVE_RISK_REVIEW_INPUT');
 try{return db.transaction(()=>{
  const s=readPositionalPaperScenario(db,p,scenarioId,input.asOf,now);
  if(s.status!=='OK')return fail(s.status==='DENIED'?'DENIED':s.status==='INVALID'?'INVALID':'UNAVAILABLE','SCENARIO_UNAVAILABLE_AT_REVIEW_CLOCK');
  const opening=s.journal.entries[0]?.event,remaining=s.report.paperRemainingQuantity,at=ts(input.asOf);
  if(opening?.kind!=='OPEN_PAPER_NRML'||!Number.isSafeInteger(remaining)||remaining<=0||remaining%opening.lotSize!==0)
   return fail('INVALID','NO_OPEN_WHOLE_LOT_RESIDUAL');
  const archive=readNativePaperObservations(db,p,scenarioId,now,2000);
  if(archive.status!=='OK')return fail('UNAVAILABLE','NATIVE_ARCHIVE_UNAVAILABLE');
  // Ignore records received after the review clock. Reset after a simulated
  // partial exit or recovery, and never combine different broker generations.
  let reset=ts(opening.at);
  for(const row of s.journal.entries)if(row.event.kind==='RECOVERY_STARTED'||row.event.kind==='SIMULATED_EXIT_FILL')reset=ts(row.event.at);
  const eligible=archive.observations.filter(x=>ts(x.observation.receivedAt)<=at&&ts(x.observation.snapshotAt)>=reset&&ts(x.observation.receivedAt)>=reset);
  const meta=db.prepare('SELECT snapshot_at,account_scope,auth_epoch FROM native_paper_observation_v1 WHERE owner_id=? AND scenario_id=?').all(p.userId,scenarioId) as {snapshot_at:string;account_scope:string;auth_epoch:number}[];
  const byTime=new Map(meta.map(x=>[x.snapshot_at,x]));
  const selected:typeof eligible=[];
  let previousReceived=Infinity;
  const latest=eligible[0];
  const identity=latest?byTime.get(latest.observation.snapshotAt):null;
  if(latest&&(!identity||!id(identity.account_scope)||!Number.isSafeInteger(identity.auth_epoch)||identity.auth_epoch<=0))return fail('UNAVAILABLE','ARCHIVE_IDENTITY_INVALID');
  for(const row of eligible){
   const m=byTime.get(row.observation.snapshotAt);
   if(!m||!id(m.account_scope)||!Number.isSafeInteger(m.auth_epoch)||m.auth_epoch<=0)return fail('UNAVAILABLE','ARCHIVE_IDENTITY_INVALID');
   if(m.account_scope!==identity?.account_scope||m.auth_epoch!==identity?.auth_epoch)break;
   const received=ts(row.observation.receivedAt);
   if(received>=previousReceived)return fail('UNAVAILABLE','ARCHIVE_RECEIPT_CLOCK_NONMONOTONIC');
   selected.push(row);previousReceived=received;
  }
  const quotes:Phase76PaperQuote[]=selected.slice().reverse().map(({observation:q})=>({
   // Phase76 deliberately refuses source authentication. Native provenance
   // remains in this wrapper and is never relabeled as a verified exchange mark.
   source:'MANUAL_OR_SYNTHETIC_PAPER_MARK_NOT_VERIFIED_L1',
   observedAt:q.snapshotAt,receivedAt:q.receivedAt,bestBidPremiumPoints:q.bid,
   displayedBestBidDepthLots:Math.floor(q.bidQty/opening.lotSize)
  }));
  const review=reviewPhase76NrmlPaperRisk({mode:'OFFLINE_NRML_PAPER_RISK_REVIEW_V1',evaluationAt:new Date(at).toISOString(),
   position:{source:'HYPOTHETICAL_LONG_OPTION_NOT_BROKER_POSITION',instrumentKey:opening.instrumentKey,horizon:s.horizon,optionType:s.optionType,
    enteredAt:opening.at,assumedExchangeExpiryDateIST:opening.expiry,lotSize:opening.lotSize,lots:remaining/opening.lotSize,
    assumedEntryAskPremiumPoints:opening.entryAsk,assumedNonRecoverableFeesINR:0},
   policy:input.policy as unknown as Phase76PaperPolicy,quotes});
  if(review.status==='INVALID_INPUT')return fail('INVALID','NATIVE_RISK_POLICY_INVALID');
  const currentSession=s.declaredSessions.find(x=>x.sessionDate===day(at)&&ts(x.openAt)<=at&&at<ts(x.closeAt));
  const q=selected[0]?.observation;
  // A historical bid cannot support a current exit preview. Require fresh
  // exchange snapshot, full residual depth, same declared session and
  // same journal revision. This is only a hypothetical liquidation scenario.
  const markCurrent=!!q&&!!currentSession&&day(at)<=opening.expiry&&day(ts(q.snapshotAt))===day(at)&&at-ts(q.snapshotAt)<=10000&&at-ts(q.receivedAt)<=10000&&at-ts(q.lastTradeAt)<=30000&&selected[0].revision===s.revision;
  let preview=null;
  if(q&&currentSession&&day(at)<=opening.expiry&&day(ts(q.snapshotAt))===day(at)&&at-ts(q.snapshotAt)<=10000&&
    at-ts(q.receivedAt)<=10000&&at-ts(q.lastTradeAt)<=30000&&q.bidQty>=remaining&&selected[0].revision===s.revision&&
    review.latestIndicativeBidMarkINR!==null){
   const cost=BigInt(Math.ceil(opening.entryAsk*100))*BigInt(remaining),proceeds=BigInt(Math.floor(q.bid*100))*BigInt(remaining);
   const fee=BigInt(input.assumedExitFeePaise),net=proceeds-cost-fee;
   if([cost,proceeds,net].every(x=>x>=-BigInt(Number.MAX_SAFE_INTEGER)&&x<=BigInt(Number.MAX_SAFE_INTEGER)))
    preview={quantity:remaining,snapshotAt:q.snapshotAt,assumedEntryDebitPaise:Number(cost),indicativeBidProceedsPaise:Number(proceeds),
     assumedExitFeePaise:input.assumedExitFeePaise,illustrativeNetPnlPaise:Number(net),actualRealizedPnlPaise:null};
  }
  return {...authority,status:'OK' as const,scenarioId,revision:s.revision,tailHash:s.tailHash,asOf:new Date(at).toISOString(),
   source:'ARCHIVED_ADAPTER_REPORTED_D5_ONLY' as const,observationCount:selected.length,excludedObservationCount:archive.observations.length-selected.length,
   latestSnapshotAt:q?.snapshotAt??null,lifecycleStatus:s.report.status,assumedEntryFeesExcluded:true,
   risk:{...review,latestIndicativeBidMarkINR:markCurrent?review.latestIndicativeBidMarkINR:null,latestIndicativePnLAfterFeesINR:markCurrent?review.latestIndicativePnLAfterFeesINR:null},currentMarkAvailable:markCurrent&&review.latestIndicativeBidMarkINR!==null,exitPreview:preview,exitPreviewStatus:preview?'HYPOTHETICAL_FULL_DEPTH_BID_ONLY':'UNAVAILABLE'};
 })();}catch{return fail('UNAVAILABLE','NATIVE_RISK_REVIEW_UNAVAILABLE');}
}
