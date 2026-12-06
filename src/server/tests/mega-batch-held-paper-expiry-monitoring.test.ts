import {test} from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {readHeldPaperExpiries,selectHeldPaperExpiries,paperExpiryKey} from '../engine/heldPaperExpiryMonitoring.js';
const now=Date.parse('2026-12-07T10:00:00+05:30');
const views=['2026-12-10','2026-12-17','2026-12-24','2027-01-07'].map(expiry=>({symbol:'NIFTY',expiry}));
test('held expiry discovery deduplicates open contracts across owners without returning owner IDs',()=>{
 const db=new Database(':memory:');try{
 db.exec('CREATE TABLE paper_positions(symbol TEXT,expiry TEXT,status TEXT,strike_price REAL,user_id TEXT)');
 const insert=db.prepare('INSERT INTO paper_positions VALUES(?,?,?,?,?)');
 for(const [expiry,status,strike,owner] of [['2026-12-10','OPEN',25000,'a'],['2026-12-10','OPEN',25100,'b'],['2026-12-24','OPEN',25000,'a'],['2026-12-17','CLOSED',25000,'a'],['CURRENT','OPEN',25000,'a'],['2026-12-31','OPEN',0,'a'],['2027-01-07','OPEN',25000,'GLOBAL']])insert.run('NIFTY',expiry,status,strike,owner);
 assert.deepEqual(readHeldPaperExpiries(db),[views[0],views[2]]);
 }finally{db.close();}
});
test('held expiry selector excludes active keys and rotates fairly through other exact expiries',()=>{
 const attempts=new Map<string,number>(),supported=()=>true;
 assert.deepEqual(selectHeldPaperExpiries(views,[views[0]],supported,attempts,now),views.slice(1,3));
 assert.deepEqual(selectHeldPaperExpiries(views,[views[0]],supported,attempts,now+3000),[views[3]]);
 assert.deepEqual(selectHeldPaperExpiries(views,[views[0]],supported,attempts,now+6000),[]);
 assert.deepEqual(selectHeldPaperExpiries(views,[views[0]],supported,attempts,now+15000),views.slice(1,3));
});
test('held expiry selector never substitutes expired, unsupported or invalid identity and prunes removed keys',()=>{
 const attempts=new Map<string,number>([[paperExpiryKey(views[0]),now-20000],[paperExpiryKey(views[1]),now-20000]]);
 const rows=[views[2],{symbol:'NIFTY',expiry:'CURRENT'},{symbol:'NIFTY',expiry:'2026-12-01'},{symbol:'NIFTY',expiry:'2026-02-30'},views[3]];
 assert.deepEqual(selectHeldPaperExpiries(rows,[],(_,expiry)=>expiry===views[2].expiry,attempts,now),[views[2]]);
 assert.deepEqual([...attempts.keys()],[paperExpiryKey(views[2])]);
 assert.deepEqual(selectHeldPaperExpiries(null,[],()=>true,attempts,now),[]);assert.equal(attempts.size,0);
});
test('oversized held expiry universe is unavailable rather than silently truncated',()=>{
 const db=new Database(':memory:');try{
 db.exec('CREATE TABLE paper_positions(symbol TEXT,expiry TEXT,status TEXT,strike_price REAL,user_id TEXT)');
 const insert=db.prepare("INSERT INTO paper_positions VALUES(?,'2026-12-24','OPEN',25000,'a')");
 for(let i=0;i<101;i++)insert.run('SYM'+i);
 assert.equal(readHeldPaperExpiries(db),null);
 assert.deepEqual(selectHeldPaperExpiries(Array.from({length:101},(_,i)=>({symbol:'SYM'+i,expiry:'2026-12-24'})),[],()=>true,new Map(),now),[]);
 }finally{db.close();}
});
