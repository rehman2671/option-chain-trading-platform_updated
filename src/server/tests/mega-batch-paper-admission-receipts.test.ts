import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initPaperAdmissionReceipts,validPaperRequestKey,paperAdmissionRequestHash,readPaperAdmissionReceipt,checkPaperAdmissionReceipt,commitPaperAdmissionWithReceipt} from '../engine/paperAdmissionReceipts.js';
import {readPaperAdmissionSnapshot} from '../engine/paperAdmissionSnapshot.js';
const key='request-1234567890',leg={action:'BUY',type:'CE',strikePrice:25000,quantity:1,lotSize:50,currentLtp:100};
const hash=paperAdmissionRequestHash('NIFTY','Single CE',[leg]);
function fixture(){
 const db=new Database(':memory:');
 db.exec('CREATE TABLE paper_positions(id TEXT PRIMARY KEY,user_id TEXT,status TEXT,symbol TEXT,strike_price REAL,option_type TEXT,action TEXT,quantity INTEGER,lot_size INTEGER,entry_price REAL,current_price REAL,pnl REAL,strategy_group_id TEXT)');
 initPaperAdmissionReceipts(db);return db;
}
function write(db:Database.Database,owner:string,id:string,group:string){
 db.prepare('INSERT INTO paper_positions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,'OPEN','NIFTY',25000,'CE','BUY',50,50,100,100,0,group);
}
test('paper receipt canonical request hash binds material parameters and validates key',()=>{
 assert.equal(validPaperRequestKey(key),true);assert.equal(validPaperRequestKey('short'),false);
 assert.equal(paperAdmissionRequestHash('NIFTY','Single CE',[{...leg,currentLtp:'100'}]),hash);
 assert.notEqual(paperAdmissionRequestHash('NIFTY','Single CE',[{...leg,currentLtp:101}]),hash);
 assert.notEqual(paperAdmissionRequestHash('NIFTY','Single CE',[{...leg,product:'MIS'}]),hash);
 assert.throws(()=>paperAdmissionRequestHash('NIFTY','Single CE',[{...leg,quantity:true}]),/INVALID/);
});
test('receipt replay never writes twice even with changed ledger or deleted historical position',()=>{
 const db=fixture();
 try{
  const s=readPaperAdmissionSnapshot(db,'a');
  const first=commitPaperAdmissionWithReceipt(db,'a',key,hash,s.digest,'g',['p'],()=>write(db,'a','p','g'));
  assert.equal(first.replayed,false);assert.deepEqual(first.receipt.positionIds,['p']);
  const repeat=commitPaperAdmissionWithReceipt(db,'a',key,hash,s.digest,'other',['other'],()=>{throw Error('must not write')});
  assert.equal(repeat.replayed,true);assert.deepEqual(repeat.receipt,first.receipt);
  db.prepare('DELETE FROM paper_positions WHERE user_id=?').run('a');
  assert.deepEqual(readPaperAdmissionReceipt(db,'a',key),first.receipt);
  assert.equal(readPaperAdmissionReceipt(db,'b',key),null);
  assert.throws(()=>checkPaperAdmissionReceipt(db,'a',key,'0'.repeat(64)),/CONFLICT/);
  assert.throws(()=>readPaperAdmissionReceipt(db,'GLOBAL',key),/IDENTITY/);
 }finally{db.close();}
});
test('receipt insertion and position mutation roll back together on corrupt readback or wrong owner',()=>{
 const db=fixture();
 try{
  const s=readPaperAdmissionSnapshot(db,'a');
  assert.throws(()=>commitPaperAdmissionWithReceipt(db,'a',key,hash,s.digest,'g',['p'],()=>write(db,'b','p','g')),/POSITION_UNCONFIRMED/);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),0);
  db.exec("CREATE TRIGGER corrupt_receipt AFTER INSERT ON paper_admission_receipts_v1 BEGIN UPDATE paper_admission_receipts_v1 SET position_ids='[]'; END");
  assert.throws(()=>commitPaperAdmissionWithReceipt(db,'a',key,hash,s.digest,'g',['p'],()=>write(db,'a','p','g')),/CORRUPT/);
  assert.equal(readPaperAdmissionReceipt(db,'a',key),null);
  assert.equal(db.prepare('SELECT COUNT(*) FROM paper_positions').pluck().get(),0);
 }finally{db.close();}
});
test('receipt commit rejects stale admission ledger and permits independent owner keys',()=>{
 const db=fixture();
 try{
  const old=readPaperAdmissionSnapshot(db,'a');
  write(db,'a','existing','existing');
  assert.throws(()=>commitPaperAdmissionWithReceipt(db,'a',key,hash,old.digest,'g',['p'],()=>write(db,'a','p','g')),/LEDGER_CHANGED/);
  for(const owner of ['a','b']){
   const s=readPaperAdmissionSnapshot(db,owner);
   assert.equal(commitPaperAdmissionWithReceipt(db,owner,key,hash,s.digest,'g-'+owner,['p-'+owner],()=>write(db,owner,'p-'+owner,'g-'+owner)).replayed,false);
  }
  assert.deepEqual(readPaperAdmissionReceipt(db,'a',key)?.positionIds,['p-a']);
  assert.deepEqual(readPaperAdmissionReceipt(db,'b',key)?.positionIds,['p-b']);
 }finally{db.close();}
});
