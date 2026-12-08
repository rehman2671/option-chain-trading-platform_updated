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
