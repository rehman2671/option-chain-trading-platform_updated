/**
 * Docker/hosted-container paper RC1 validation, not a real broker test.
 * Container must already be running with a writable separate data volume.
 * A first invocation writes a random synthetic paper position ID to a
 * runner-local result file; the second verifies it survived container restart.
 */
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const base=process.env.PAPER_RC_CONTAINER_URL||'http://127.0.0.1:43138';
const email=process.env.PAPER_RC_ADMIN_EMAIL||'';
const password=process.env.PAPER_RC_ADMIN_PASSWORD||'';
const resultPath=process.env.PAPER_RC_RESULT_PATH||'';
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)||!email||!password||!resultPath)
  throw Error('PAPER_RC_CONTAINER_SMOKE_CONFIG_INVALID');
const call=async(route,method='GET',payload,token)=>{
  const r=await fetch(base+route,{
    method,
    headers:{
      ...(payload?{'Content-Type':'application/json'}:{}),
      ...(token?{'Authorization':'Bearer '+token}:{})
    },
    body:payload?JSON.stringify(payload):undefined,
    signal:AbortSignal.timeout(5000)
  });
  return {status:r.status,body:await r.text()};
};
const release=await call('/api/release/status');
if(release.status!==200)throw Error('PAPER_CONTAINER_RELEASE_STATUS_UNAVAILABLE');
const info=JSON.parse(release.body);
if(info.paperOnly!==true||info.nrmlTradingAuthorized!==false||
   info.liveBrokerOrdersAuthorized!==false)
  throw Error('PAPER_CONTAINER_NONPAPER_RELEASE_STATUS');
const health=await call('/api/system/health');
if(health.status!==200||JSON.parse(health.body).mode!=='PRACTICE')
  throw Error('PAPER_CONTAINER_PROVIDER_NOT_PRACTICE');
const guest=await call('/api/paper-trading/portfolio');
if(guest.status!==401)throw Error('PAPER_CONTAINER_GUEST_LEDGER_NOT_DENIED');
for(const route of ['/api/paper-trading/review-ledger','/api/paper-trading/owner-review-coverage']){
  if((await call(route)).status!==401)throw Error('PAPER_CONTAINER_GUEST_REVIEW_NOT_DENIED');
}
const login=await call('/api/auth/login','POST',{email,password});
if(login.status!==200)throw Error('PAPER_CONTAINER_ADMIN_LOGIN_REJECTED');
const auth=JSON.parse(login.body);
if(auth.success!==true||auth.user?.role!=='SUPERADMIN'||!auth.token)
  throw Error('PAPER_CONTAINER_ADMIN_NOT_AUTHENTICATED');
const token=auth.token;
// Manual paper admission now creates UUID v4 IDs; preserve the exact ledger check.
const validPositionId=id=>typeof id==='string'&&/^pos-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
const broker=await call('/api/upstox/set-token','POST',{accessToken:'FAKE'},token);
if(broker.status!==403)throw Error('PAPER_CONTAINER_BROKER_TOKEN_ROUTE_OPEN');

// Verify owner-local receipts and materialized coverage on each boot.
// The bounded background backfill may need one MTM tick after a new close.
const verifyOwnerReview=async(id)=>{
 const ledger=await call('/api/paper-trading/review-ledger?limit=20&offset=0','GET',undefined,token);
 if(ledger.status!==200)throw Error('PAPER_CONTAINER_OWNER_RECEIPT_LEDGER_UNAVAILABLE');
 const l=JSON.parse(ledger.body);
 const flags=x=>x.legacyReviewOwnerCertified===false&&x.brokerFillVerified===false&&x.feesVerified===false&&x.orderAuthorized===false&&x.capitalReleaseAuthorized===false;
 if(l.source!=='LOCAL_MODELED_SETTLEMENT_RECEIPTS'||l.status!=='LOCAL_LEDGER'||!flags(l)||
    l.totalRows!==1||!Array.isArray(l.items)||l.items.length!==1||l.items[0].positionId!==id||
    l.items[0].entryPrice!==100||l.items[0].exitPrice!==110)
  throw Error('PAPER_CONTAINER_OWNER_RECEIPT_MISMATCH');
 for(let i=0;i<8;i++){
  const response=await call('/api/paper-trading/owner-review-coverage','GET',undefined,token);
  if(response.status!==200)throw Error('PAPER_CONTAINER_OWNER_COVERAGE_UNAVAILABLE:'+response.status);
  const c=JSON.parse(response.body);
  if(c.source!=='LOCAL_MODELED_REVIEW_PROJECTION'||!flags(c)||c.receiptCount!==1||
     c.conflictCount!==0||c.orphanCount!==0)
   throw Error('PAPER_CONTAINER_OWNER_COVERAGE_MISMATCH');
  if(c.status==='LOCAL_COVERAGE_COMPLETE'&&c.matchingCount===1&&c.missingCount===0)return;
  if(c.status!=='INCOMPLETE'||c.matchingCount!==0||c.missingCount!==1)
   throw Error('PAPER_CONTAINER_OWNER_COVERAGE_INVALID_STATE');
  if(i<7)await new Promise(resolve=>setTimeout(resolve,2000));
 }
 throw Error('PAPER_CONTAINER_OWNER_BACKFILL_NOT_OBSERVED');
};

if(existsSync(resultPath)){
  const id=readFileSync(resultPath,'utf8').trim();
  if(!validPositionId(id))throw Error('PAPER_CONTAINER_INVALID_PERSISTED_TEST_ID');
  const p=await call('/api/paper-trading/portfolio','GET',undefined,token);
  if(p.status!==200||
     !JSON.parse(p.body).closedPositions.some(x=>x.id===id&&x.status==='CLOSED'))
    throw Error('PAPER_CONTAINER_RESTART_LOST_PAPER_CLOSE_LEDGER');
  await verifyOwnerReview(id);
  console.log('PAPER_CONTAINER_RESTART_PERSISTENCE_SUCCESS: original simulated closed position retained');
}else{
  const open=await call('/api/paper-trading/start','POST',{
    strategyName:'Container isolated paper-only test',symbol:'NIFTY',
    legs:[{strikePrice:25000,type:'CE',action:'BUY',
      quantity:1,lotSize:50,currentLtp:100,
      product:'NRML',expiry:'CURRENT'}]
  },token);
  if(open.status!==200)throw Error('PAPER_CONTAINER_VIRTUAL_OPEN_REJECTED:'+open.status);
  const o=JSON.parse(open.body);
  if(!o.success||o.positions?.length!==1||o.positions[0].status!=='OPEN')
    throw Error('PAPER_CONTAINER_VIRTUAL_BUY_NOT_CREATED');
  const id=o.positions[0].id;
  if(!validPositionId(id))throw Error('PAPER_CONTAINER_INVALID_CREATED_TEST_ID');
  const close=await call('/api/paper-trading/close/'+encodeURIComponent(id),
    'POST',{exitPrice:110,reason:'Container synthetic paper close'},token);
  if(close.status!==200)throw Error('PAPER_CONTAINER_VIRTUAL_CLOSE_REJECTED');
  const result=JSON.parse(close.body);
  if(!result.success||!result.portfolio.closedPositions.some(
    x=>x.id===id&&x.status==='CLOSED'))
    throw Error('PAPER_CONTAINER_CLOSE_LEDGER_NOT_RECORDED');
  await verifyOwnerReview(id);
  writeFileSync(resultPath,id,{mode:0o600,flag:'wx'});
  console.log('PAPER_CONTAINER_FIRST_BOOT_SUCCESS: anonymous deny, admin paper buy/close, broker deny');
}
