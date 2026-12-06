export type OwnerReviewCoverage={
 status:'LOCAL_COVERAGE_COMPLETE'|'INCOMPLETE'|'CONFLICT';
 receiptCount:number;matchingCount:number;missingCount:number;conflictCount:number;orphanCount:number;
};
const boundedCount=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=1000;
/** Verify HTTP semantics and all authority flags before showing counts. */
export function parseOwnerReviewCoverage(raw:unknown,httpStatus:number):OwnerReviewCoverage|null{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const r=raw as Record<string,unknown>;
 if(r.source!=='LOCAL_MODELED_REVIEW_PROJECTION'||r.legacyReviewOwnerCertified!==false||
 r.brokerFillVerified!==false||r.feesVerified!==false||r.orderAuthorized!==false||r.capitalReleaseAuthorized!==false)return null;
 const {receiptCount,matchingCount,missingCount,conflictCount,orphanCount}=r;
 if(!boundedCount(receiptCount)||!boundedCount(matchingCount)||!boundedCount(missingCount)||
 !boundedCount(conflictCount)||!boundedCount(orphanCount)||
 matchingCount+missingCount+conflictCount!==receiptCount||matchingCount+conflictCount+orphanCount>1000)return null;
 const status=conflictCount||orphanCount?'CONFLICT':missingCount?'INCOMPLETE':'LOCAL_COVERAGE_COMPLETE';
 if(r.status!==status||httpStatus!==(status==='CONFLICT'?409:200))return null;
 return {status,receiptCount,matchingCount,missingCount,conflictCount,orphanCount};
}
