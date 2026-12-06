export type PaperReviewLedgerItem={positionId:string;openedAt:string;closedAt:string;symbol:string;strategyName:string;legLabel:string;entryPrice:number;exitPrice:number;modeledGrossPnl:number;reason:string;historicalReviewState:'PENDING'|'MATCHING_REVIEW_PRESENT'};
export type PaperReviewLedgerPage={items:PaperReviewLedgerItem[];totalRows:number;hasMore:boolean;snapshotHash:string};
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const bounded=(x:unknown):x is string=>typeof x==='string'&&x.length<=256&&!/[\u0000-\u001f\u007f]/.test(x);
const premium=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=10000000;
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(x);
const date=(x:unknown):x is string=>typeof x==='string'&&x.length<=64&&Number.isFinite(Date.parse(x));
export function parsePaperReviewLedger(raw:unknown,limit:number,offset:number,expectedSnapshot?:string):PaperReviewLedgerPage|null{
 if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>1000||
 !record(raw)||typeof raw.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(raw.snapshotHash)||
 (expectedSnapshot!==undefined&&raw.snapshotHash!==expectedSnapshot)||raw.source!=='LOCAL_MODELED_SETTLEMENT_RECEIPTS'||raw.status!=='LOCAL_LEDGER'||raw.legacyReviewOwnerCertified!==false||
 raw.brokerFillVerified!==false||raw.feesVerified!==false||raw.orderAuthorized!==false||raw.capitalReleaseAuthorized!==false||
 typeof raw.totalRows!=='number'||!Number.isSafeInteger(raw.totalRows)||raw.totalRows<0||raw.totalRows>1000||
 !Array.isArray(raw.items)||raw.items.length!==Math.min(limit,Math.max(0,raw.totalRows-offset))||
 raw.hasMore!==(offset+raw.items.length<raw.totalRows))return null;
 const items:PaperReviewLedgerItem[]=[];const identities=new Set<string>();
 for(const r of raw.items){
  if(!record(r)||!id(r.positionId)||!date(r.openedAt)||!date(r.closedAt)||Date.parse(r.openedAt)>Date.parse(r.closedAt)||
   !bounded(r.symbol)||!r.symbol||!bounded(r.strategyName)||!r.strategyName||!bounded(r.legLabel)||
   !premium(r.entryPrice)||r.entryPrice<=0||!premium(r.exitPrice)||typeof r.modeledGrossPnl!=='number'||
   !Number.isFinite(r.modeledGrossPnl)||Math.abs(r.modeledGrossPnl)>Number.MAX_SAFE_INTEGER/100||
   !bounded(r.reason)||!r.reason.trim()||(r.historicalReviewState!=='PENDING'&&r.historicalReviewState!=='MATCHING_REVIEW_PRESENT'))return null;
  const key=JSON.stringify([r.positionId,r.openedAt]);if(identities.has(key))return null;identities.add(key);
  const previous=items[items.length-1];
  if(previous&&Date.parse(previous.closedAt)<Date.parse(r.closedAt))return null;
  items.push({positionId:r.positionId,openedAt:r.openedAt,closedAt:r.closedAt,symbol:r.symbol,strategyName:r.strategyName,legLabel:r.legLabel,entryPrice:r.entryPrice,exitPrice:r.exitPrice,modeledGrossPnl:r.modeledGrossPnl,reason:r.reason,historicalReviewState:r.historicalReviewState});
 }
 return {items,totalRows:raw.totalRows,hasMore:raw.hasMore,snapshotHash:raw.snapshotHash};
}
