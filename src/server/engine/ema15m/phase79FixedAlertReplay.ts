/** Fixed predeclared policy replay: first observed alert, never a fill. */
export type FixedAlertCandidate={id:string;armPoints:number;givebackPoints:number;targetPoints:number};
export type FixedAlertQuote={event:number;available:number;bid:number;bidQty:number};
export type FixedAlertOutcome='NO_ELIGIBLE_BID'|'NO_ALERT_OBSERVED'|'TARGET_ALERT'|'GIVEBACK_ALERT';
export type FixedAlertResult={outcome:FixedAlertOutcome;observedAlertGainPoints:number|null};
export function replayFixedAlert(candidate:FixedAlertCandidate,entryAsk:number,quotes:readonly FixedAlertQuote[],minDepth:number):FixedAlertResult{
 let peak=entryAsk,seen=false;
 // Caller supplies validated non-rewinding receipt-ordered book updates.
 // Same-receipt batch cannot create an artificial high-then-low alert.
 for(let i=0;i<quotes.length;){
  let j=i+1;while(j<quotes.length&&quotes[j].available===quotes[i].available)j++;
  const q=quotes[j-1];i=j;
  if(q.bid<=0||q.bidQty<minDepth)continue;
  seen=true;
  const gain=q.bid-entryAsk;
  if(gain>=candidate.targetPoints)return {outcome:'TARGET_ALERT',observedAlertGainPoints:gain};
  if(peak-entryAsk>=candidate.armPoints&&q.bid<=peak-candidate.givebackPoints)
   return {outcome:'GIVEBACK_ALERT',observedAlertGainPoints:gain};
  peak=Math.max(peak,q.bid);
 }
 return {outcome:seen?'NO_ALERT_OBSERVED':'NO_ELIGIBLE_BID',observedAlertGainPoints:null};
}
export type AlertCounts={originalPairs:number;missingAsk:number;missingBid:number;noAlert:number;targetAlert:number;givebackAlert:number;alertGainSum:number};
export const emptyAlertCounts=():AlertCounts=>({originalPairs:0,missingAsk:0,missingBid:0,noAlert:0,targetAlert:0,givebackAlert:0,alertGainSum:0});
export function recordFixedAlert(a:AlertCounts,result:FixedAlertResult|null){
 a.originalPairs++;
 if(!result){a.missingAsk++;return;}
 switch(result.outcome){
  case 'NO_ELIGIBLE_BID':a.missingBid++;break;
  case 'NO_ALERT_OBSERVED':a.noAlert++;break;
  case 'TARGET_ALERT':a.targetAlert++;break;
  case 'GIVEBACK_ALERT':a.givebackAlert++;break;
 }
 if(result.observedAlertGainPoints!==null)a.alertGainSum+=result.observedAlertGainPoints;
}
export function summarizeFixedAlert(a:AlertCounts){
 const {alertGainSum,...counts}=a,n=a.targetAlert+a.givebackAlert;
 return {...counts,meanObservedAlertGainPoints:n?Number((alertGainSum/n).toFixed(4)):null,alertIsNotFill:true as const};
}

/** Explicit diagnostic timing bounds, independently pinned by caller. */
export type ConfirmedAlertTiming={minimumConfirmSeconds:number;maximumConfirmSeconds:number;minimumResponseSeconds:number;maximumResponseSeconds:number};
export type ConfirmedAlertResult={outcome:FixedAlertOutcome;alertGainPoints:number|null;responseStatus:'NOT_APPLICABLE'|'NO_BOUNDED_BOOK'|'FIRST_BOOK_ILLIQUID'|'FIRST_BOOK_ELIGIBLE';responseGainPoints:number|null;responseBidPoints:number|null;responseDelaySeconds:number|null};
const sessionDay=(t:number)=>new Date(t+19800000).toISOString().slice(0,10);
export function replayConfirmedAlert(candidate:FixedAlertCandidate,entryAsk:number,quotes:readonly FixedAlertQuote[],minDepth:number,timing:ConfirmedAlertTiming):ConfirmedAlertResult{
 const book:FixedAlertQuote[]=[];
 for(const q of quotes){if(book.at(-1)?.available===q.available)book[book.length-1]=q;else book.push(q);}
 let pending:FixedAlertQuote|null=null,peak=entryAsk,seen=false;
 const blank=(outcome:FixedAlertOutcome):ConfirmedAlertResult=>({outcome,alertGainPoints:null,responseStatus:'NOT_APPLICABLE',responseGainPoints:null,responseBidPoints:null,responseDelaySeconds:null});
 for(let i=0;i<book.length;i++){
  const q=book[i];
  if(q.bid<=0||q.bidQty<minDepth){pending=null;continue;}
  seen=true;
  const gain=q.bid-entryAsk;
  const outcome=gain>=candidate.targetPoints?'TARGET_ALERT':peak-entryAsk>=candidate.armPoints&&q.bid<=peak-candidate.givebackPoints?'GIVEBACK_ALERT':null;
  if(outcome){
   const base:ConfirmedAlertResult={...blank(outcome),alertGainPoints:gain,responseStatus:'NO_BOUNDED_BOOK'};
   // No cherry-picking: first new observation and receipt after the latency
   // lower bound, within the same session and upper bound; thin state counts.
   for(let j=i+1;j<book.length;j++){
    const r=book[j],delay=(r.available-q.available)/1000;
    if(sessionDay(r.event)!==sessionDay(q.event)||delay>timing.maximumResponseSeconds)break;
    if(r.event<=q.event||r.event<q.available+timing.minimumResponseSeconds*1000||delay<timing.minimumResponseSeconds)continue;
    return {...base,responseStatus:r.bid>0&&r.bidQty>=minDepth?'FIRST_BOOK_ELIGIBLE':'FIRST_BOOK_ILLIQUID',responseGainPoints:r.bid>0&&r.bidQty>=minDepth?r.bid-entryAsk:null,responseBidPoints:r.bid>0&&r.bidQty>=minDepth?r.bid:null,responseDelaySeconds:delay};
   }
   return base;
  }
  if(gain<candidate.armPoints||q.bid<=peak){pending=null;continue;}
  if(pending){
   const elapsed=(q.available-pending.available)/1000,eventGap=(q.event-pending.event)/1000;
   if(sessionDay(q.event)!==sessionDay(pending.event)||elapsed>timing.maximumConfirmSeconds||eventGap>timing.maximumConfirmSeconds||q.bid<pending.bid){pending=q;continue;}
   if(elapsed>=timing.minimumConfirmSeconds&&eventGap>=timing.minimumConfirmSeconds){peak=Math.max(peak,Math.min(pending.bid,q.bid));pending=null;}
  }else pending=q;
 }
 return blank(seen?'NO_ALERT_OBSERVED':'NO_ELIGIBLE_BID');
}
export type ConfirmedCounts={originalPairs:number;missingAsk:number;missingBid:number;noAlert:number;targetAlert:number;givebackAlert:number;noBoundedBook:number;firstBookIlliquid:number;firstBookEligible:number;matchedAlertGainSum:number;responseGainSum:number;responseDelaySum:number};
export const emptyConfirmedCounts=():ConfirmedCounts=>({originalPairs:0,missingAsk:0,missingBid:0,noAlert:0,targetAlert:0,givebackAlert:0,noBoundedBook:0,firstBookIlliquid:0,firstBookEligible:0,matchedAlertGainSum:0,responseGainSum:0,responseDelaySum:0});
export function recordConfirmed(a:ConfirmedCounts,r:ConfirmedAlertResult|null){
 a.originalPairs++;if(!r){a.missingAsk++;return;}
 if(r.outcome==='NO_ELIGIBLE_BID')a.missingBid++;else if(r.outcome==='NO_ALERT_OBSERVED')a.noAlert++;else if(r.outcome==='TARGET_ALERT')a.targetAlert++;else a.givebackAlert++;
 if(r.responseStatus==='NO_BOUNDED_BOOK')a.noBoundedBook++;
 if(r.responseStatus==='FIRST_BOOK_ILLIQUID')a.firstBookIlliquid++;
 if(r.responseStatus==='FIRST_BOOK_ELIGIBLE'){a.firstBookEligible++;a.matchedAlertGainSum+=r.alertGainPoints!;a.responseGainSum+=r.responseGainPoints!;a.responseDelaySum+=r.responseDelaySeconds!;}
}
export function summarizeConfirmed(a:ConfirmedCounts){
 const {matchedAlertGainSum,responseGainSum,responseDelaySum,...counts}=a,n=a.firstBookEligible;
 const mean=(v:number)=>n?Number((v/n).toFixed(4)):null;
 return {...counts,meanMatchedAlertGainPoints:mean(matchedAlertGainSum),meanResponseGainPoints:mean(responseGainSum),meanResponseMinusAlertPoints:mean(responseGainSum-matchedAlertGainSum),meanResponseDelaySeconds:mean(responseDelaySum),responseIsNotFill:true as const};
}
