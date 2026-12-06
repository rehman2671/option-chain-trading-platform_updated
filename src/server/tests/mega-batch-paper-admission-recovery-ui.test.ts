import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadPendingPaperAdmission,storePendingPaperAdmission,clearPendingPaperAdmission,parseHistoricalPaperReceipt} from '../../lib/paperAdmissionRecovery.js';
const key='request-1234567890',next='request-0987654321';
function storage(){
 const map=new Map<string,string>();
 return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);},removeItem:(k:string)=>{map.delete(k);}};
}
test('pending key survives remount, separates owners and refuses accidental overwrite',()=>{
 const s=storage();
 storePendingPaperAdmission(s,'owner-a',key);
 assert.deepEqual(loadPendingPaperAdmission(s,'owner-a'),{owner:'owner-a',key});
 assert.equal(loadPendingPaperAdmission(s,'owner-b'),null);
 assert.throws(()=>storePendingPaperAdmission(s,'owner-a',next));
 assert.throws(()=>clearPendingPaperAdmission(s,'owner-a',next));
 storePendingPaperAdmission(s,'owner-b',next);
 clearPendingPaperAdmission(s,'owner-a',key);
 assert.equal(loadPendingPaperAdmission(s,'owner-a'),null);
 assert.equal(loadPendingPaperAdmission(s,'owner-b')?.key,next);
});
test('malformed and unconfirmed storage fails closed',()=>{
 const s=storage();
 s.setItem('paper-admission-pending-v1:owner-a','{');
 assert.throws(()=>loadPendingPaperAdmission(s,'owner-a'));
 assert.throws(()=>loadPendingPaperAdmission(s,'GLOBAL'));
 const broken={...storage(),setItem:()=>{}};
 assert.throws(()=>storePendingPaperAdmission(broken,'owner-a',key),/UNCONFIRMED/);
});
test('historical receipt parser rejects mismatched identity and invalid evidence',()=>{
 const receipt={requestKey:key,status:'HISTORICAL_PAPER_ADMISSION',requestHash:'a'.repeat(64),strategyGroupId:'g',positionIds:['p1','p2'],acceptedAt:'2026-12-06T00:00:00Z'};
 assert.deepEqual(parseHistoricalPaperReceipt(receipt,key,'g'),{strategyGroupId:'g',positionIds:['p1','p2']});
 assert.equal(parseHistoricalPaperReceipt(receipt,next),null);
 assert.equal(parseHistoricalPaperReceipt(receipt,key,'other'),null);
 assert.equal(parseHistoricalPaperReceipt({...receipt,positionIds:['p1','p1']},key),null);
 assert.equal(parseHistoricalPaperReceipt({...receipt,status:'OPEN'},key),null);
 assert.equal(parseHistoricalPaperReceipt({...receipt,acceptedAt:'invalid'},key),null);
});
