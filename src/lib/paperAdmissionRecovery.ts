/** Browser-tab recovery only: persist a receipt key, never strategy payload,
 * token or broker credentials. No automatic retry or execution authority. */
export type PendingPaperAdmission={key:string;owner:string};
const keyValid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,96}$/.test(v);
const idValid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(v);
type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const storageKey=(owner:string)=>'paper-admission-pending-v1:'+owner;
export function loadPendingPaperAdmission(storage:StorageLike,owner:string):PendingPaperAdmission|null{
 if(!idValid(owner)||owner==='GLOBAL')throw Error('PAPER_OWNER_REQUIRED');
 const raw=storage.getItem(storageKey(owner));
 if(raw===null)return null;
 const value:unknown=JSON.parse(raw);
 if(!value||typeof value!=='object'||!('key' in value)||!('owner' in value)||value.owner!==owner||!keyValid(value.key))throw Error('PENDING_PAPER_RECEIPT_INVALID');
 return {key:value.key,owner};
}
export function storePendingPaperAdmission(storage:StorageLike,owner:string,key:string){
 if(!keyValid(key)||loadPendingPaperAdmission(storage,owner))throw Error('PENDING_PAPER_RECEIPT_EXISTS');
 storage.setItem(storageKey(owner),JSON.stringify({key,owner}));
 if(loadPendingPaperAdmission(storage,owner)?.key!==key)throw Error('PENDING_PAPER_RECEIPT_UNCONFIRMED');
}
export function clearPendingPaperAdmission(storage:StorageLike,owner:string,key:string){
 if(loadPendingPaperAdmission(storage,owner)?.key!==key)throw Error('PENDING_PAPER_RECEIPT_CHANGED');
 storage.removeItem(storageKey(owner));
 if(loadPendingPaperAdmission(storage,owner)!==null)throw Error('PENDING_PAPER_RECEIPT_UNCONFIRMED');
}
export function parseHistoricalPaperReceipt(raw:unknown,key:string,expectedGroup?:string){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!keyValid(key))return null;
 const r=raw as Record<string,unknown>;
 if(r.requestKey!==key||r.status!=='HISTORICAL_PAPER_ADMISSION'||!idValid(r.strategyGroupId)||(expectedGroup!==undefined&&r.strategyGroupId!==expectedGroup)||
 typeof r.requestHash!=='string'||!/^[a-f0-9]{64}$/.test(r.requestHash)||!Array.isArray(r.positionIds)||r.positionIds.length<1||r.positionIds.length>20||
 !r.positionIds.every(idValid)||new Set(r.positionIds).size!==r.positionIds.length||
 typeof r.acceptedAt!=='string'||!Number.isFinite(Date.parse(r.acceptedAt)))return null;
 return {strategyGroupId:r.strategyGroupId,positionIds:r.positionIds as string[]};
}
