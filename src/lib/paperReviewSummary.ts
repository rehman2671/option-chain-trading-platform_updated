export type PaperReviewSummary={receiptCount:number;pendingCount:number;matchingLegacyReviewCount:number};
export function parsePaperReviewSummary(raw:unknown):PaperReviewSummary|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as Record<string,unknown>;
 if(r.source!=='LOCAL_MODELED_SETTLEMENT_RECEIPTS'||r.legacyReviewOwnerCertified!==false||r.brokerFillVerified!==false||
 r.orderAuthorized!==false||r.capitalReleaseAuthorized!==false)return null;
 const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=1000;
 if(!count(r.receiptCount)||!count(r.pendingCount)||!count(r.matchingLegacyReviewCount)||
 r.pendingCount+r.matchingLegacyReviewCount!==r.receiptCount||
 r.status!==(r.receiptCount===0?'EMPTY':'LOCAL_RECEIPTS_PRESENT'))return null;
 return {receiptCount:r.receiptCount,pendingCount:r.pendingCount,matchingLegacyReviewCount:r.matchingLegacyReviewCount};
}
