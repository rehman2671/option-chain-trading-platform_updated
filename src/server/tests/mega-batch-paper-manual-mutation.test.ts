import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {parsePaperRiskEdit,updateOwnedPaperRisk,paperPremium,paperReason,paperId,validManualPaperLeg} from '../engine/paperManualMutation.js';
test('manual paper mutations reject coercion, invalid prices and unexpected fields',()=>{
 for(const x of [NaN,Infinity,-1,'10',true,null])assert.equal(paperPremium(x),false);
 assert.equal(paperPremium(0),true);assert.equal(paperReason('manual review'),true);
 assert.equal(paperReason(''),false);assert.equal(paperReason('a'.repeat(257)),false);
 assert.equal(paperId('id-a'),true);assert.equal(paperId({id:'x'}),false);
 assert.deepEqual(parsePaperRiskEdit({stopLoss:null,targetPrice:110}),{stopLoss:null,targetPrice:110});
 for(const x of [{},{stopLoss:'10'},{stopLoss:0},{targetPrice:-1},{stopLoss:12,status:'CLOSED'},[]])assert.equal(parsePaperRiskEdit(x),null);
});
test('only open owned leg risk fields change, null clears, cross-owner and closed rows denied',()=>{
 const db=new Database(':memory:');
 try{
  db.exec("CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT,stop_loss REAL,target_price REAL,current_price REAL);INSERT INTO paper_positions VALUES('a','owner-a','OPEN',90,120,100),('b','owner-b','OPEN',90,120,100),('c','owner-a','CLOSED',90,120,100)");
  assert.equal(updateOwnedPaperRisk(db,'owner-a','b',{stopLoss:80}).status,'NOT_FOUND');
  assert.equal(updateOwnedPaperRisk(db,'owner-a','c',{stopLoss:80}).status,'NOT_FOUND');
  assert.equal(updateOwnedPaperRisk(db,'GLOBAL','a',{stopLoss:80}).status,'INVALID');
  assert.deepEqual(updateOwnedPaperRisk(db,'owner-a','a',{stopLoss:null}),{status:'OK',stopLoss:null,targetPrice:120});
  assert.deepEqual(db.prepare("SELECT status,current_price,stop_loss,target_price FROM paper_positions WHERE id='a'").get(),{status:'OPEN',current_price:100,stop_loss:null,target_price:120});
  db.exec("CREATE TRIGGER change_risk AFTER UPDATE ON paper_positions BEGIN UPDATE paper_positions SET target_price=999 WHERE id=NEW.id; END");
  assert.equal(updateOwnedPaperRisk(db,'owner-a','a',{targetPrice:125}).status,'UNAVAILABLE');
  assert.equal((db.prepare("SELECT target_price FROM paper_positions WHERE id='a'").get() as any).target_price,120);
 }finally{db.close();}
});

test('manual opening accepts explicit numeric form strings but denies boolean coercion, oversized quantities and invalid product',()=>{
 const good={action:'BUY',type:'CE',strikePrice:25000,quantity:2,lotSize:65,currentLtp:100,product:'NRML'};
 assert.equal(validManualPaperLeg(good),true);
 assert.equal(validManualPaperLeg({...good,currentLtp:'100.50',quantity:'2'}),true);
 for(const bad of [{...good,quantity:true},{...good,quantity:'1e2'},{...good,quantity:1001},{...good,lotSize:10001},
 {...good,currentLtp:0},{...good,product:'LIVE'},{...good,strikePrice:Infinity},{...good,legLabel:{label:'x'}},{...good,quantity:1000,lotSize:10000}])
  assert.equal(validManualPaperLeg(bad),false);
});

import {readPaperAdmissionSnapshot,modeledPaperAdmissionAvailable,standalonePaperRequirement,commitUnchangedPaperAdmission} from '../engine/paperAdmissionSnapshot.js';
function admissionDb(){
 const db=new Database(':memory:');
 db.exec('CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT,symbol TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,lot_size INTEGER,entry_price REAL,current_price REAL,pnl REAL)');
 return db;
}
function insertAdmissionRow(db:Database.Database,id:string,owner:string,status='OPEN',pnl=0){
 db.prepare('INSERT INTO paper_positions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,status,'NIFTY',25000,'CE','BUY',50,50,100,110,pnl);
}
test('paper admission includes old open exposure beyond display pagination and excludes other owners',async()=>{
 const db=admissionDb();
 try{
  insertAdmissionRow(db,'old-open','a','OPEN',500);
  for(let i=0;i<201;i++)insertAdmissionRow(db,'closed-'+i,'a','CLOSED',-1);
  insertAdmissionRow(db,'other','b','OPEN',-900000);
  const s=readPaperAdmissionSnapshot(db,'a');
  assert.equal(s.rows.length,202);
  assert.equal(await modeledPaperAdmissionAvailable(s,1000000),1000000-201-6160);
  assert.throws(()=>readPaperAdmissionSnapshot(db,'GLOBAL'),/OWNER_INVALID/);
  db.prepare("UPDATE paper_positions SET lot_size=0 WHERE id='old-open'").run();
  assert.throws(()=>readPaperAdmissionSnapshot(db,'a'),/INVALID_OPEN_LEG/);
 }finally{db.close();}
});
test('paper admission rechecks changed ledger inside write transaction, preserves owner isolation and rolls back partial writes',()=>{
 const db=admissionDb();
 try{
  insertAdmissionRow(db,'old','a');
  const original=readPaperAdmissionSnapshot(db,'a');
  insertAdmissionRow(db,'unrelated','b');
  commitUnchangedPaperAdmission(db,'a',original.digest,1,()=>insertAdmissionRow(db,'new','a'));
  assert.throws(()=>commitUnchangedPaperAdmission(db,'a',original.digest,1,()=>insertAdmissionRow(db,'stale','a')),/LEDGER_CHANGED/);
  const next=readPaperAdmissionSnapshot(db,'a');
  assert.throws(()=>commitUnchangedPaperAdmission(db,'a',next.digest,1,()=>{insertAdmissionRow(db,'rollback','a');throw Error('TEST_ROLLBACK');}),/TEST_ROLLBACK/);
  assert.equal(readPaperAdmissionSnapshot(db,'a').digest,next.digest);
  assert.equal(db.prepare("SELECT id FROM paper_positions WHERE id IN ('stale','rollback')").all().length,0);
 }finally{db.close();}
});
test('paper admission denies over-limit histories and never grants modeled hedge offsets',async()=>{
 const db=admissionDb();
 try{
  const batch=db.transaction(()=>{for(let i=0;i<1000;i++)insertAdmissionRow(db,'history-'+i,'a','CLOSED');});
  batch();
  const s=readPaperAdmissionSnapshot(db,'a');
  assert.throws(()=>commitUnchangedPaperAdmission(db,'a',s.digest,1,()=>insertAdmissionRow(db,'excess','a')),/HISTORY_LIMIT/);
  insertAdmissionRow(db,'overflow','a','CLOSED');
  assert.throws(()=>readPaperAdmissionSnapshot(db,'a'),/HISTORY_LIMIT/);
  const short={symbol:'NIFTY',strikePrice:25000,type:'CE' as const,action:'SELL' as const,quantity:1,lotSize:50,price:100};
  const long={...short,strikePrice:25100,action:'BUY' as const};
  const total=await standalonePaperRequirement([short,long]);
  assert.equal(total,await standalonePaperRequirement([short])+await standalonePaperRequirement([long]));
 }finally{db.close();}
});
