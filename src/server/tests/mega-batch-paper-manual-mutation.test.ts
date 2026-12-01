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
