import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPhase79OriginalPremiumPathCoverage,hashPhase79Object,
  type Phase79Input,type Phase79Pins,type Phase79Report,
  type Phase79DeclaredSession
} from '../../server/engine/ema15m/adaptivePhase79OriginalPremiumPathCoverage.js';
import {createHash} from 'node:crypto';

const HEAD=['sourceRecordId','sourceSequence','instrumentKey','eventAt',
  'originalAvailableAt','bid','ask','bidQty','askQty'];
const utcDay=(s:string)=>Date.parse(s+'T00:00:00Z');
const addDay=(s:string,n:number)=>new Date(utcDay(s)+n*86400000)
  .toISOString().slice(0,10);
const ist=(date:string,hour:number,minute:number)=>
  `${date}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}:00+05:30`;
const digest=(v:Uint8Array)=>createHash('sha256').update(v).digest('hex');
const rounds=[{h:'1W',days:7},{h:'2W',days:14},
  {h:'4W',days:28},{h:'8W',days:56}] as const;

type Fixture=ReturnType<typeof fixture>;
function fixture(){
  const start='2026-11-19',end='2027-01-15';
  const sessions:Phase79DeclaredSession[]=[];
  for(let d=start;d<=end;d=addDay(d,1)){
    const dow=new Date(utcDay(d)).getUTCDay();
    if(dow!==0&&dow!==6)sessions.push({sessionDate:d,
      openAt:ist(d,9,15),closeAt:ist(d,15,30)});
  }
  const decisions=(['2026-11-19','2026-11-20'] as const).map(d=>({
    sessionDate:d,decisionAt:ist(d,9,30),
    claimedRegime:d.endsWith('19')?'RANGE' as const:'TREND' as const,
    originalEntryDisposition:d.endsWith('19')?'NO_ENTRY' as const:'ENTRY_CLAIMED' as const,
    originallyListedContracts:rounds.flatMap(({h,days})=>
      (['CE','PE'] as const).map(side=>({
        instrumentKey:`OPT_${d.replaceAll('-','')}_${h}_${side}`,
        optionType:side,expiry:addDay(d,days),strikePrice:22000,lotSize:50
      })))
  }));
  const catalog:Phase79Input['originalCatalog']={
    schemaVersion:'ADAPTIVE_PHASE66_NEW_VENDOR_ORIGINAL_OOS_CATALOG_V1',
    source:'OWNER_DECLARED_POINT_IN_TIME_CONTRACT_UNIVERSE_UNVERIFIED',
    folds:[],decisions
  };
  const rows:string[][]=[];
  let n=0;
  const append=(key:string,date:string,h:number,m:number,bid:number,ask:number,depth=100)=>{
    n++;
    const seq=rows.filter(r=>r[2]===key&&r[3].startsWith(date)).length+1;
    const event=ist(date,h,m);
    rows.push([`REC-${n}`,String(seq),key,event,event,String(bid),
      String(ask),String(depth),String(depth)]);
  };
  for(const decision of decisions){
    const isEntry=decision.originalEntryDisposition==='ENTRY_CLAIMED';
    for(const c of decision.originallyListedContracts){
      append(c.instrumentKey,decision.sessionDate,9,28,99,100);
      if(isEntry)append(c.instrumentKey,decision.sessionDate,10,0,170,171);
      for(const s of sessions){
        if(s.sessionDate<decision.sessionDate||s.sessionDate>c.expiry)continue;
        if(isEntry&&s.sessionDate==='2026-11-23')
          append(c.instrumentKey,s.sessionDate,9,16,120,121);
        append(c.instrumentKey,s.sessionDate,15,29,
          isEntry&&s.sessionDate==='2026-11-20'?160:100,
          isEntry&&s.sessionDate==='2026-11-20'?161:101);
      }
    }
  }
  const input:Phase79Input={
    schemaVersion:'PHASE79_OFFLINE_ALL_ORIGINAL_LISTED_PREMIUM_PATH_V1',
    source:'PRIVATE_OPERATOR_SUPPLIED_NATIVE_OPTION_L1_NOT_AUTHENTICATED',
    datasetKind:'SYNTHETIC_FIXTURE',
    originalNativeL1Csv:new Uint8Array(),originalCatalog:catalog,
    declaredSessions:sessions,
    policy:{source:'OWNER_PREDECLARED_QUOTE_AVAILABILITY_NOT_LIVE_TRADING',
      minBestBidAndAskDepthLots:1,maxDecisionQuoteAgeSeconds:180,
      maxClaimedEventToArrivalSeconds:180,
      closingBidWindowMinutes:3,nextOpenBidWindowMinutes:5,
      armingGainPremiumPoints:50,givebackAlertPremiumPoints:20,
      targetAlertPremiumPoints:100}
  };
  const pins:Phase79Pins={
    schemaVersion:'PHASE79_SEPARATELY_FROZEN_ORIGINAL_UNIVERSE_PINS_V1',
    expectedNativeCsvSha256:'',expectedOriginalCatalogSha256:'',
    expectedDeclaredSessionsSha256:'',expectedPolicySha256:'',
    expectedOriginalDecisionDates:2,expectedOriginalNoEntryDecisions:1,
    expectedOriginallyListedPairs:16,expectedOriginallyNoEntryPairs:8
  };
  const rebuild=()=>{input.originalNativeL1Csv=Buffer.from(
    [HEAD.join(','),...rows.map(r=>r.join(','))].join('\n')+'\n','utf8');};
  const repin=()=>{
    pins.expectedNativeCsvSha256=digest(input.originalNativeL1Csv);
    pins.expectedOriginalCatalogSha256=hashPhase79Object(input.originalCatalog);
    pins.expectedDeclaredSessionsSha256=hashPhase79Object(input.declaredSessions);
    pins.expectedPolicySha256=hashPhase79Object(input.policy);
  };
  rebuild();repin();
  return {input,pins,rows,rebuild,repin};
}
const audit=(f:Fixture)=>auditPhase79OriginalPremiumPathCoverage(f.input,f.pins);
const neverTrades=(r:Phase79Report)=>{
  assert.equal(r.sourceAndResearchLicenceIndependentlyAuthenticated,false);
  assert.equal(r.originalStrategyClientReceiveClockAuthenticated,false);
  assert.equal(r.officialExchangeExpiryAndSessionCalendarAuthenticated,false);
  assert.equal(r.actualEntryAndExitFillsVerified,false);
  assert.equal(r.quotedBidsAreNotExecutableStopFills,true);
  assert.equal(r.realOutOfSampleOptionReturnOrProfitabilityProven,false);
  assert.equal(r.noClaimedDataAutomaticallyBecomesBrokerPositions,true);
  assert.equal(r.noEntryAlternativesNeverHypotheticalPurchases,true);
  assert.equal(r.fullPaidOptionPremiumDebitMayBeLost,true);
  assert.equal(r.nativeBrokerNrmlGttStopChildAckVerified,false);
  assert.equal(r.bestContractOrHorizonAuthorized,false);
  assert.equal(r.existingMis1515Unchanged,true);
  assert.equal(r.forced1515PositionalExit,false);
  assert.equal(r.nativeOrderInstruction,null);
  assert.equal(r.executionAuthorized,false);
  assert.equal(r.productionSafe,false);
  for(const c of r.cells){
    assert.equal(c.entryClaimedPositionsActuallyExecuted,0);
    assert.equal(c.historicalMarketOriginAuthenticated,false);
    assert.equal(c.selectedBestContractOrHorizon,false);
  }
  assert.ok(!JSON.stringify(r).includes('OPT_'));
};
function rejected(f:Fixture,code:string){
  const r=audit(f);neverTrades(r);
  assert.ok(r.status==='INVALID_EVIDENCE'||r.status==='INCOMPLETE_EVIDENCE',
    JSON.stringify(r));
  assert.ok(r.reasonCodes.includes(code),JSON.stringify(r));
}

describe('Phase79 all-original 1W 2W 4W 8W CE/PE L1 marks: coverage not fills',()=>{
  it('covers full originally listed CE PE / no-entry universe across all 4 horizons; still synthetic and unauthenticated',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
    assert.equal(r.originalDecisionDates,2);
    assert.equal(r.originalNoEntryDecisions,1);
    assert.equal(r.originallyListedPairs,16);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.originalEntryClaimedPairs,8);
    assert.equal(r.claimedAsOfEntryAskPairs,8);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,0);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,8);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,0);
    assert.equal(r.syntheticDataset,true);
    assert.equal(r.cells.reduce((a,c)=>a+c.originalNoEntryPairs,0),8);
  });
  it('real-looking candidate label and new self-pins never authenticate vendor/source or profitability',()=>{
    const f=fixture();f.input.datasetKind='UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE';
    const r=audit(f);neverTrades(r);
    assert.equal(r.syntheticDataset,false);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
    assert.equal(r.realOutOfSampleOptionReturnOrProfitabilityProven,false);
  });
  it('a +70 quoted peak then +20 premium mark is a giveback, never a sold stop at trail 150',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,8);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.ok(!('realizedPnL' in r));
  });
  it('a peak above +100 premium target cannot count as under-target giveback',()=>{
    const f=fixture();
    for(const r of f.rows)if(r[3].includes('2026-11-20T10:00')){
      r[5]='210';r[6]='211';
    }
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,0);
  });
  it('an apparent first next-open BID below trail does not mean gap if first BID was high',()=>{
    const f=fixture();
    for(const r of f.rows)if(r[3].includes('2026-11-23T09:16')){
      r[5]='160';r[6]='161';
    }
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,0);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,8); // later close 100
  });
  it('a first next-open BID missing cannot be replaced by later close as a gap',()=>{
    const f=fixture();
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].includes('2026-11-23T09:16'))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,0);
  });
  it('event-time hindsight must not invent a giveback when the high quote was received after the lower quote',()=>{
    const f=fixture();
    const key='OPT_20261120_1W_CE';
    const high=f.rows.find(row=>row[2]===key&&
      row[3].includes('2026-11-20T10:00'))!;
    high[4]=ist('2026-11-20',10,3); // high arrives after 10:01 low
    const closing=f.rows.find(row=>row[2]===key&&
      row[3].includes('2026-11-20T15:29'))!;
    closing[1]='4'; // preserve source sequence with injected third event
    f.rows.push(['REC-INJECTED','3',key,ist('2026-11-20',10,1),
      ist('2026-11-20',10,1),'120','121','100','100']);
    for(const row of f.rows){
      if(row[2]===key&&row[3]>ist('2026-11-20',10,1)&&
         row!==high){row[5]='170';row[6]='171';}
    }
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    // Processing by event time would falsely count high 170 -> BID 120.
    // Claimed receive-time replay sees 120 first, then 170, never a giveback.
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,7);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });
  it('a first opening BID received after bounded next-open window is not a verified gap observation',()=>{
    const f=fixture();
    const row=f.rows.find(r=>r[2].includes('20261120_1W_PE')&&
      r[3].includes('2026-11-23T09:16'))!;
    row[4]=ist('2026-11-23',9,22);
    f.input.policy.maxClaimedEventToArrivalSeconds=600;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });
  it('arrival after original decision must not masquerade as original as-of ASK',()=>{
    const f=fixture();
    const row=f.rows.find(r=>r[2].includes('_1W_CE')&&
      r[3].includes('2026-11-20T09:28'))!;
    row[4]=ist('2026-11-20',9,31);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.claimedAsOfEntryAskPairs,7);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('one zero BID-depth closing mark censors option history, never fabricates an exit at stop',()=>{
    const f=fixture();
    const row=f.rows.find(r=>r[2].includes('20261120_2W_PE')&&
      r[3].includes('2026-11-20T15:29'))!;
    row[7]='0';row[8]='0';
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('dropping NO_ENTRY quotes still counts their original missing coverage, not executed NO_ENTRY trades',()=>{
    const f=fixture();
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][2].includes('20261119_8W_CE'))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.originalEntryClaimedPairs,8);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
  });
  it('removing last-expiry-region calendar cannot claim complete positional quote coverage',()=>{
    const f=fixture();
    f.input.declaredSessions=f.input.declaredSessions.filter(s=>
      s.sessionDate<='2026-12-04');
    // Drop now out-of-calendar quote rows (still incomplete declared expiry).
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].slice(0,10)>'2026-12-04')f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.ok(r.listedPairsWithMissingDeclaredSessionCloseBid>0);
  });
  it('any raw source content change without separate CSV SHA pin is invalid',()=>{
    const f=fixture();f.rows[0][5]='88';f.rebuild();
    rejected(f,'PHASE79_POLICY_OR_SEPARATE_RAW_SOURCE_PINS_INVALID');
  });
  it('any original listed contract catalog change without separate pin is invalid',()=>{
    const f=fixture();f.input.originalCatalog.decisions[0]
      .originallyListedContracts[0].strikePrice+=50;
    rejected(f,'PHASE79_POLICY_OR_SEPARATE_RAW_SOURCE_PINS_INVALID');
  });
  it('even after independently re-pinning, dropping one NO_ENTRY contract fails original denominator',()=>{
    const f=fixture();f.input.originalCatalog.decisions[0]
      .originallyListedContracts.pop();f.repin();
    rejected(f,'PHASE79_ORIGINAL_DECISION_OR_LISTED_UNIVERSE_INVALID');
  });
  it('each original NO_ENTRY decision must preserve every 1W/2W/4W/8W CE and PE side even when counts stay eight',()=>{
    const f=fixture();
    const d=f.input.originalCatalog.decisions[0];
    const duplicate=structuredClone(d.originallyListedContracts[1]);
    duplicate.instrumentKey='OPT_20261119_DUPLICATE_2W_CE';
    d.originallyListedContracts[0]=duplicate;
    f.repin();
    rejected(f,'PHASE79_ORIGINAL_DECISION_MISSING_HORIZON_OR_SIDE');
  });
  it('invalid ask below bid is never a legitimate quote',()=>{
    const f=fixture();f.rows[0][5]='150';f.rows[0][6]='100';
    f.rebuild();f.repin();
    rejected(f,'PHASE79_INVALID_NATIVE_BID_ASK_DEPTH_OR_SOURCE_CLOCK');
  });
  it('negative original event-to-client availableAt clock lag is invalid',()=>{
    const f=fixture();f.rows[0][4]=ist('2026-11-19',9,27);
    f.rebuild();f.repin();
    rejected(f,'PHASE79_INVALID_NATIVE_BID_ASK_DEPTH_OR_SOURCE_CLOCK');
  });
  it('duplicate original record ID is invalid, even when data points look favorable',()=>{
    const f=fixture();f.rows[1][0]=f.rows[0][0];f.rebuild();f.repin();
    rejected(f,'PHASE79_DUPLICATED_OR_MALFORMED_NATIVE_QUOTE');
  });
  it('replayed per-instrument-per-session sequence fails closed',()=>{
    const f=fixture();f.rows[1][1]=f.rows[0][1];f.rebuild();f.repin();
    rejected(f,'PHASE79_OUTSIDE_DECLARED_SESSION_OR_REPLAYED_SEQUENCE');
  });
  it('duplicated declared trading session cannot make more apparent quote coverage',()=>{
    const f=fixture();f.input.declaredSessions.push({...f.input.declaredSessions[0]});
    f.repin();rejected(f,'PHASE79_DUPLICATE_INVALID_OR_CROSS_DAY_SESSION');
  });
  it('one malformed original as-of quote cannot be promoted into an actual fill',()=>{
    const f=fixture();f.rows[0][4]='2030-01-01T09:28:00+05:30';
    f.rebuild();f.repin();
    rejected(f,'PHASE79_INVALID_NATIVE_BID_ASK_DEPTH_OR_SOURCE_CLOCK');
  });
  it('changing predeclared premium alert threshold without separate policy pin fails',()=>{
    const f=fixture();f.input.policy.targetAlertPremiumPoints=200;
    rejected(f,'PHASE79_POLICY_OR_SEPARATE_RAW_SOURCE_PINS_INVALID');
  });
  it('missing an original 1W horizon is invalid even if operator repins a smaller universe',()=>{
    const f=fixture();
    for(const d of f.input.originalCatalog.decisions)
      d.originallyListedContracts=d.originallyListedContracts.filter(c=>
        !c.instrumentKey.includes('_1W_'));
    f.pins.expectedOriginallyListedPairs=12;
    f.pins.expectedOriginallyNoEntryPairs=6;
    f.repin();
    rejected(f,'PHASE79_ORIGINAL_DECISION_OR_LISTED_UNIVERSE_INVALID');
  });

  // Phase81: quoted receive-time availability must not time-travel into
  // the closing auction or cover an overnight opening data blackout.
  it('Phase81 baseline has first next-open BID after newly armed peak; no invented missing-open censor',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase81 closing quote received AFTER session close cannot cover the close despite valid event time and depth',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-20T15:29'))!;
    row[4]=ist('2026-11-20',15,31);
    f.input.policy.maxClaimedEventToArrivalSeconds=600;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase81 zero displayed BID price with positive quoted depth cannot masquerade as a sellable closing BID',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_2W_CE'&&
      x[3].includes('2026-11-20T15:29'))!;
    row[5]='0';row[6]='1'; // nominal depth remains positive
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase81 stale post-close low BID cannot invent intraday +70 to +20 premium giveback',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE';
    const late=f.rows.find(x=>x[2]===key&&
      x[3].includes('2026-11-20T15:29'))!;
    for(const row of f.rows){
      if(row[2]===key&&row[3]>ist('2026-11-20',10,0)&&row!==late){
        row[5]='170';row[6]='171';
      }
    }
    late[5]='50';late[6]='51';
    late[4]=ist('2026-11-20',15,31);
    f.input.policy.maxClaimedEventToArrivalSeconds=600;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,7);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
  });
  it('Phase81 missing first depth-qualified bounded next-open BID after a new armed peak is censor, not no overnight gap',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE';
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][2]===key&&f.rows[i][3].includes('2026-11-23T09:16'))
        f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('MISSING_FIRST_BOUNDED_NEXT_OPEN_BID_CENSORS_OVERNIGHT_GAP_INFERENCE'));
  });
  it('Phase81 opening quote received after bounded window does not prove opening-gap absence',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-23T09:16'))!;
    row[4]=ist('2026-11-23',9,22);
    f.input.policy.maxClaimedEventToArrivalSeconds=600;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });
  it('Phase81 a newly higher armed peak in a later session requires that following session first open too',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-23T09:16'))!;
    row[5]='190';row[6]='191';
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase81 zero-depth first open is censored even though a later closing BID is available',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-23T09:16'))!;
    row[7]='0';row[8]='0';
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });

  // Phase82: frozen original contract IDs must be immutable through time.
  // Operator pins are only self-checks: re-pinning contradictions is blocked.
  it('Phase82 rejects native CSV quote instrument absent from every originally listed alternative',()=>{
    const f=fixture();
    const when=ist('2026-11-20',9,20);
    f.rows.push(['REC-UNLISTED','1','UNLISTED_OTHER_INDEX_OPTION',when,when,
      '99','100','100','100']);
    f.rebuild();f.repin();
    rejected(f,'PHASE82_NATIVE_L1_ROW_OUTSIDE_FROZEN_LISTED_CONTRACT_UNIVERSE');
  });
  it('Phase82 quote for listed option arriving on a day after declared expiry is never a valid next-contract price',()=>{
    const f=fixture(),when=ist('2026-11-27',9,20);
    f.rows.push(['REC-EXPIRED','1','OPT_20261119_1W_CE',when,when,
      '99','100','100','100']);
    f.rebuild();f.repin();
    rejected(f,'PHASE82_NATIVE_L1_QUOTE_AFTER_DECLARED_OPTION_EXPIRY');
  });
  it('Phase82 cross-decision reused token with changed expiry is an identity conflict, not a different holding horizon',()=>{
    const f=fixture();
    f.input.originalCatalog.decisions[1].originallyListedContracts[0].instrumentKey=
      f.input.originalCatalog.decisions[0].originallyListedContracts[0].instrumentKey;
    f.repin();
    rejected(f,'PHASE82_REUSED_CONTRACT_TOKEN_CONTRADICTS_EXPIRY_SIDE_STRIKE_OR_LOT');
  });
  it('Phase82 cross-decision reuse of a CE token for a PE is an identity conflict',()=>{
    const f=fixture(),a=f.input.originalCatalog.decisions[0].originallyListedContracts[0],
      b=f.input.originalCatalog.decisions[1].originallyListedContracts[1];
    b.instrumentKey=a.instrumentKey;
    b.expiry=a.expiry;
    f.repin();
    rejected(f,'PHASE82_REUSED_CONTRACT_TOKEN_CONTRADICTS_EXPIRY_SIDE_STRIKE_OR_LOT');
  });
  it('Phase82 rejects source token reusing a different strike even with same expiry, right and lot',()=>{
    const f=fixture(),a=f.input.originalCatalog.decisions[0].originallyListedContracts[0],
      b=f.input.originalCatalog.decisions[1].originallyListedContracts[0];
    b.instrumentKey=a.instrumentKey;
    b.expiry=a.expiry;
    b.strikePrice+=100;
    f.repin();
    rejected(f,'PHASE82_REUSED_CONTRACT_TOKEN_CONTRADICTS_EXPIRY_SIDE_STRIKE_OR_LOT');
  });
  it('Phase82 rejects source token reusing different lot size despite same right, strike and expiry',()=>{
    const f=fixture(),a=f.input.originalCatalog.decisions[0].originallyListedContracts[0],
      b=f.input.originalCatalog.decisions[1].originallyListedContracts[0];
    b.instrumentKey=a.instrumentKey;
    b.expiry=a.expiry;
    b.lotSize=25;
    f.repin();
    rejected(f,'PHASE82_REUSED_CONTRACT_TOKEN_CONTRADICTS_EXPIRY_SIDE_STRIKE_OR_LOT');
  });
  it('Phase82 an original decision before the declared market opens cannot be an executable option decision',()=>{
    const f=fixture();
    f.input.originalCatalog.decisions[0].decisionAt=ist('2026-11-19',9,14);
    f.repin();
    rejected(f,'PHASE79_ORIGINAL_DECISION_OR_LISTED_UNIVERSE_INVALID');
  });
  it('Phase82 a claimed original decision after the declared close cannot be replayed as daytime as-of',()=>{
    const f=fixture();
    f.input.originalCatalog.decisions[1].decisionAt=ist('2026-11-20',15,31);
    f.repin();
    rejected(f,'PHASE79_ORIGINAL_DECISION_OR_LISTED_UNIVERSE_INVALID');
  });
  it('Phase82 non-finite/zero original strike cannot silently create an ambiguous contract identity',()=>{
    for(const strike of [0,Number.NaN,Number.POSITIVE_INFINITY]){
      const f=fixture();
      f.input.originalCatalog.decisions[0].originallyListedContracts[0].strikePrice=strike;
      f.repin();
      rejected(f,'PHASE79_OPTION_CONTRACT_LOT_EXPIRY_OR_SIDE_INVALID');
    }
  });
  it('Phase82 same immutable option legitimately listed on consecutive original decisions is not rejected',()=>{
    const f=fixture(),a=f.input.originalCatalog.decisions[0].originallyListedContracts[0],
      b=f.input.originalCatalog.decisions[1].originallyListedContracts[0],
      oldToken=b.instrumentKey;
    b.instrumentKey=a.instrumentKey;
    b.expiry=a.expiry;
    // The original source already has older session observations for the
    // shared token; remove now-unlisted second token's redundant raw rows.
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][2]===oldToken)f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.equal(r.originallyListedPairs,16);
    assert.equal(r.originalNoEntryDecisions,1);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,1);
  });

  // Phase83: an as-of BID/ASK is a BOOK STATE, not the last historical row
  // that happens to have enough depth. Illiquid updates supersede it.
  it('Phase83 baseline remains complete with zero stale/illiquid quote updates',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.entryPairsWithObservedIlliquidBidUpdate,0);
    assert.equal(r.entryCandidateStaleLateQuoteObservationsIgnored,0);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase83 decision cannot use an older valid ASK after a newer zero-ASK/zero-depth book update',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',9,29);
    for(const row of f.rows)if(row[2]===key&&row[3]>event&&
      row[3].startsWith('2026-11-20'))row[1]=String(Number(row[1])+1);
    f.rows.push(['REC-83-ASKZERO','2',key,event,event,'0','0','0','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,1);
    assert.equal(r.claimedAsOfEntryAskPairs,7);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase83 decision latest ASK with sublot size supersedes an older valid ASK',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',9,29);
    for(const row of f.rows)if(row[2]===key&&row[3]>event&&
      row[3].startsWith('2026-11-20'))row[1]=String(Number(row[1])+1);
    f.rows.push(['REC-83-ASKDEPTH','2',key,event,event,'99','100','100','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,1);
  });
  it('Phase83 same-millisecond newer source sequence can supersede decision ASK liquidity',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',9,28);
    for(const row of f.rows)if(row[2]===key&&row[3]>event&&
      row[3].startsWith('2026-11-20'))row[1]=String(Number(row[1])+1);
    f.rows.push(['REC-83-ASKSEQ','2',key,event,event,'0','0','0','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,1);
  });
  it('Phase83 closing BID is censored when latest book update is no-bid despite earlier valid closing quote',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',15,30);
    f.rows.push(['REC-83-NOBID','4',key,event,event,'0','0','0','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase83 newest closing BID with sublot depth cannot borrow earlier displayed lot depth',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',15,30);
    f.rows.push(['REC-83-SUBLOT','4',key,event,event,'160','161','1','1']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
  });
  it('Phase83 out-of-order late OLD low bid is not a new +70 to +20 premium reversal',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE';
    for(const row of f.rows)if(row[2]===key){
      if(row[3]>ist('2026-11-20',10,0)){
        row[5]='170';row[6]='171';
      }
      if(row[3].includes('2026-11-20T15:29'))row[1]='5';
    }
    const eventOld=ist('2026-11-20',10,1),
      eventNew=ist('2026-11-20',10,2);
    f.rows.push(['REC-83-STALELOW','3',key,eventOld,
      ist('2026-11-20',10,3),'120','121','100','100']);
    f.rows.push(['REC-83-NEWHIGH','4',key,eventNew,
      eventNew,'170','171','100','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryCandidateStaleLateQuoteObservationsIgnored,1);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,7);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('OUT_OF_ORDER_LATE_STALE_QUOTE_EVENTS_EXCLUDED_FROM_PREMIUM_PATH'));
    assert.equal(r.cells.reduce((acc,c)=>
      acc+c.entryCandidateStaleLateQuoteObservationsIgnored,0),1);
  });
  it('Phase83 post-peak displayed BID disappears: an illiquid update must censor risk not manufacture a guaranteed stop fill',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      event=ist('2026-11-20',10,1);
    const close=f.rows.find(row=>row[2]===key&&
      row[3].includes('2026-11-20T15:29'))!;
    close[1]='4';
    f.rows.push(['REC-83-BIDBLACKOUT','3',key,event,event,'0','0','0','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithObservedIlliquidBidUpdate,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('POST_DECISION_NO_BID_OR_SUBLOT_DEPTH_CENSORS_EXIT_LIQUIDITY'));
    assert.equal(r.cells.reduce((acc,c)=>
      acc+c.entryClaimedPairsWithObservedIlliquidBidUpdate,0),1);
  });

  // Phase84: normalized impossible dates are never an exchange observation.
  // Source event sequences cannot contradict event-time ordering, even when
  // the original CSV arrives out of order or the operator freshly re-pins it.
  it('Phase84 normal valid IST source dates and sequence chronology remain descriptive only',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase84 impossible November 31 source event and receipt may not normalize into December 1 market data',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[3].includes('2026-12-01T15:29'))!;
    assert.ok(row);
    row[3]=row[3].replace('2026-12-01','2026-11-31');
    row[4]=row[4].replace('2026-12-01','2026-11-31');
    f.rebuild();f.repin();
    rejected(f,'PHASE79_INVALID_NATIVE_BID_ASK_DEPTH_OR_SOURCE_CLOCK');
  });
  it('Phase84 impossible November 31 trading-session open/close cannot masquerade as December 1',()=>{
    const f=fixture();
    const session=f.input.declaredSessions.find(x=>x.sessionDate==='2026-12-01')!;
    assert.ok(session);
    session.openAt=session.openAt.replace('2026-12-01','2026-11-31');
    session.closeAt=session.closeAt.replace('2026-12-01','2026-11-31');
    f.repin();
    rejected(f,'PHASE79_DUPLICATE_INVALID_OR_CROSS_DAY_SESSION');
  });
  it('Phase84 per-session sequence inversion rejects newer sequence stamped before older event',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE';
    const older=f.rows.find(x=>x[2]===key&&x[3].includes('2026-11-20T10:00'))!;
    assert.ok(older);
    older[1]='4'; // closing 15:29 retains sequence 3
    f.rebuild();f.repin();
    rejected(f,'PHASE84_ORIGINAL_SOURCE_SEQUENCE_EVENT_CLOCK_INVERSION');
  });
  it('Phase84 shuffling CSV row placement alone must not create a false exchange-sequence inversion',()=>{
    const f=fixture();f.rows.reverse();f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,8);
  });
  it('Phase84 valid UTC-normalized timestamps can represent same original option observations',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[3]='2026-11-20T03:58:00Z';
    row[4]='2026-11-20T03:58:00Z';
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
    assert.equal(r.claimedAsOfEntryAskPairs,8);
  });
  it('Phase84 valid offset-minus timestamps should not be mistaken for a normalized impossible date',()=>{
    const f=fixture();
    const row=f.rows.find(x=>x[2]==='OPT_20261120_1W_PE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[3]='2026-11-19T22:28:00-05:30';
    row[4]='2026-11-19T22:28:00-05:30';
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.claimedAsOfEntryAskPairs,8);
  });
  it('Phase84 source sequence is scoped to instrument AND trading session; next day may reset to 1',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.parsedNativeQuoteRows>16,true);
  });

  // Phase85: indexed all-listed session-close coverage must preserve exactly
  // the old causally correct observed counts, including NO_ENTRY and censored.
  it('Phase85 baseline index preserves original 1W-8W CE/PE close denominators and risk counts',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
    assert.equal(r.missingDeclaredSessionCloseBidObservations,0);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,0);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,8);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
  });
  it('Phase85 session manifest order does not change indexed closing coverage or risk aggregates',()=>{
    const f=fixture(),baseline=audit(f);
    f.input.declaredSessions.reverse();f.repin();
    const shuffled=audit(f);neverTrades(shuffled);
    assert.deepEqual(shuffled,baseline);
  });
  it('Phase85 1200 additional in-session option ticks cannot change already observed closing outcomes',()=>{
    const f=fixture(),baseline=audit(f),
      key='OPT_20261120_1W_CE',date='2026-11-23';
    const closing=f.rows.find(r=>r[2]===key&&
      r[3].includes(date+'T15:29'))!;
    assert.ok(closing);
    closing[1]='1202'; // 09:16 opening sequence 1; 1200 ticks 2..1201.
    const start=Date.parse(ist(date,10,0));
    for(let i=0;i<1200;i++){
      const when=new Date(start+i*1000).toISOString();
      f.rows.push(['REC85-TICK-'+i,String(i+2),key,when,when,
        '160','161','100','100']);
    }
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.status,baseline.status);
    assert.equal(r.originallyListedPairs,baseline.originallyListedPairs);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,
      baseline.missingDeclaredSessionCloseBidObservations);
    assert.equal(r.quotedUnderTargetPremiumGivebackPairs,
      baseline.quotedUnderTargetPremiumGivebackPairs);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,
      baseline.quotedNextOpenGapThroughTrailPairs);
    assert.equal(r.parsedNativeQuoteRows,baseline.parsedNativeQuoteRows+1200);
    assert.deepEqual(r.cells,baseline.cells);
  });
  it('Phase85 closing index does not borrow earlier liquid book state after later zero-BID update',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',
      when=ist('2026-11-20',15,30);
    f.rows.push(['REC85-CLOSE-ZERO','4',key,when,when,'0','0','0','0']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,1);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase85 missing closing BID in NO_ENTRY alternative remains censored without any purchased option',()=>{
    const f=fixture();
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][2]==='OPT_20261119_8W_PE'&&
         f.rows[i][3].includes('2026-12-01T15:29'))
        f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.originalNoEntryDecisions,1);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,1);
    assert.equal(r.listedPairsWithMissingDeclaredSessionCloseBid,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.equal(r.cells.reduce((sum,c)=>sum+c.originalNoEntryPairs,0),8);
  });

  // Phase86: a BUYABLE ASK is not evidence of an immediately SELLABLE BID.
  // Large same-snapshot spreads must not be hidden by the quoted +50 arming
  // threshold or turn into a hypothetical executed exit.
  it('Phase86 baseline quoted entry ASK/BID depth and small spread remain non-censored',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.entryPairsWithUnmarketableDecisionBid,0);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,0);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase86 positive ASK but zero BID and no BID depth is not sellable at the decision',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_1W_CE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[5]='0';row[7]='0';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.claimedAsOfEntryAskPairs,8);
    assert.equal(r.entryPairsMissingClaimedAsOfAsk,0);
    assert.equal(r.entryPairsWithUnmarketableDecisionBid,1);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('ENTRY_ASK_WITH_NO_SAME_SNAPSHOT_MARKETABLE_BID_EXIT_LIQUIDITY'));
    assert.equal(r.cells.reduce((n,c)=>
      n+c.entryClaimedPairsWithUnmarketableDecisionBid,0),1);
    assert.equal(r.nativeBrokerNrmlGttStopChildAckVerified,false);
  });
  it('Phase86 ASK buy depth cannot substitute for BID sell-side lot depth',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_2W_PE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[7]='1';row[8]='100';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithUnmarketableDecisionBid,1);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,0);
  });
  it('Phase86 full-depth but >= +50 quoted round-trip spread is a severe entry risk, not a fill',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_4W_CE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[5]='40';row[6]='100';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithUnmarketableDecisionBid,0);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,1);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('ENTRY_QUOTED_BID_ASK_SPREAD_AT_LEAST_FROZEN_ARMING_GAIN'));
  });
  it('Phase86 spread exactly equal to predeclared premium arming gain triggers censor',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_8W_PE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[5]='50';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,1);
  });
  it('Phase86 smaller spread than the pinned arming threshold does not use an invented risk cutoff',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_8W_PE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[5]='51';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,0);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase86 policy re-pinning changes the frozen arming comparator rather than hardcoding 50',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261120_8W_PE'&&
      x[3].includes('2026-11-20T09:28'))!;
    row[5]='40';f.input.policy.armingGainPremiumPoints=80;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,0);
  });
  it('Phase86 wide spread in an original NO_ENTRY alternative does not manufacture a hypothetical purchase',()=>{
    const f=fixture(),row=f.rows.find(x=>x[2]==='OPT_20261119_1W_CE'&&
      x[3].includes('2026-11-19T09:28'))!;
    row[5]='0';row[7]='0';f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.entryPairsWithUnmarketableDecisionBid,0);
    assert.equal(r.entryPairsWithDecisionSpreadAtLeastArmingGain,0);
    assert.equal(r.originalEntryClaimedPairs,8);
  });

  // Phase87: the owner-declared session calendar can omit a weekday WITH
  // no original quote rows for that day. This is a POSSIBLE missing trading
  // session, not proof an exchange was open rather than on official holiday.
  it('Phase87 contiguous synthetic weekday sessions have no candidate omitted weekdays',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,0);
    assert.equal(r.potentialUndeclaredWeekdayObservations,0);
    assert.equal(r.status,'DESCRIPTIVE_CLAIMED_L1_COVERAGE_NOT_AUTHENTICATED');
  });
  it('Phase87 missing an interior Tuesday is censored despite all DECLARED daily closes remaining',()=>{
    const f=fixture(),missing='2026-12-01';
    f.input.declaredSessions=f.input.declaredSessions
      .filter(s=>s.sessionDate!==missing);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].startsWith(missing))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,0);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,12);
    assert.equal(r.potentialUndeclaredWeekdayObservations,12);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('POTENTIAL_UNDECLARED_WEEKDAY_REQUIRES_OFFICIAL_HOLIDAY_CALENDAR'));
    assert.equal(r.cells.reduce((n,c)=>
      n+c.originalPairsWithPotentialUndeclaredWeekdays,0),12);
    assert.equal(r.cells.reduce((n,c)=>
      n+c.potentialUndeclaredWeekdayObservations,0),12);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.actualEntryAndExitFillsVerified,false);
  });
  it('Phase87 omission of last Friday expiry session is detected even if previous Thursday is within 4-day expiry tolerance',()=>{
    const f=fixture(),missing='2027-01-15';
    f.input.declaredSessions=f.input.declaredSessions
      .filter(s=>s.sessionDate!==missing);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].startsWith(missing))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,0);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,2);
    assert.equal(r.potentialUndeclaredWeekdayObservations,2);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase87 two missing adjacent weekdays censor each affected pair once but count both missing observations',()=>{
    const f=fixture(),gone=new Set(['2026-12-01','2026-12-02']);
    f.input.declaredSessions=f.input.declaredSessions
      .filter(s=>!gone.has(s.sessionDate));
    for(let i=f.rows.length-1;i>=0;i--)
      if(gone.has(f.rows[i][3].slice(0,10)))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,12);
    assert.equal(r.potentialUndeclaredWeekdayObservations,24);
    assert.equal(r.missingDeclaredSessionCloseBidObservations,0);
  });
  it('Phase87 does not invent missing weekend sessions and still does not authenticate official holidays',()=>{
    const f=fixture(),r=audit(f);neverTrades(r);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,0);
    assert.equal(r.officialExchangeExpiryAndSessionCalendarAuthenticated,false);
    assert.equal(r.externalEvidenceRequired.some(x=>x.includes('EXCHANGE')),true);
  });

  // Phase88: a later DECLARED session is not necessarily the next possible
  // exchange session if an unlisted weekday might have traded in between.
  it('Phase88 normal Friday to Monday opening on continuous declared weekdays preserves original quote gap evidence',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.entryPairsWithUnresolvedOvernightCalendarTransition,0);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
  });
  it('Phase88 missing Monday blocks Friday to Tuesday inferred first-open gap after all eight armed option peaks',()=>{
    const f=fixture(),gone='2026-11-23';
    f.input.declaredSessions=f.input.declaredSessions.filter(s=>s.sessionDate!==gone);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].startsWith(gone))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,0);
    assert.equal(r.entryPairsWithUnresolvedOvernightCalendarTransition,8);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,16);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('ARMED_OVERNIGHT_NEXT_OPEN_UNRESOLVED_BY_POTENTIAL_MISSING_SESSION'));
    assert.equal(r.cells.reduce((n,c)=>
      n+c.entryClaimedPairsWithUnresolvedOvernightCalendarTransition,0),8);
  });
  it('Phase88 a valid Tuesday morning low BID still cannot pretend it is the FIRST Monday open after a Friday premium peak',()=>{
    const f=fixture(),gone='2026-11-23',key='OPT_20261120_1W_CE',
      next='2026-11-24',open=ist(next,9,16);
    f.input.declaredSessions=f.input.declaredSessions.filter(s=>s.sessionDate!==gone);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].startsWith(gone))f.rows.splice(i,1);
    const close=f.rows.find(x=>x[2]===key&&
      x[3].includes(next+'T15:29'))!;
    assert.ok(close);
    close[1]='2';
    f.rows.push(['REC88-TUES-OPEN','1',key,open,open,'120','121','100','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,0);
    assert.equal(r.entryPairsWithUnresolvedOvernightCalendarTransition,8);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
  });
  it('Phase88 missing Tuesday after a real Monday bounded opening quote does not erase the earlier observed Friday to Monday gap',()=>{
    const f=fixture(),gone='2026-11-24';
    f.input.declaredSessions=f.input.declaredSessions.filter(s=>s.sessionDate!==gone);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].startsWith(gone))f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.equal(r.entryPairsWithUnresolvedOvernightCalendarTransition,0);
    assert.equal(r.originalPairsWithPotentialUndeclaredWeekdays,16);
  });
  it('Phase88 armed peak at end of supplied session list with potential next weekday before expiry is censored, not an assumed uneventful overnight',()=>{
    const f=fixture(),last='2026-11-20';
    f.input.declaredSessions=f.input.declaredSessions.filter(s=>s.sessionDate<=last);
    for(let i=f.rows.length-1;i>=0;i--)
      if(f.rows[i][3].slice(0,10)>last)f.rows.splice(i,1);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithUnresolvedOvernightCalendarTransition,8);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,0);
    assert.equal(r.realOutOfSampleOptionReturnOrProfitabilityProven,false);
    assert.equal(r.nativeBrokerNrmlGttStopChildAckVerified,false);
  });

  // Phase89: first observable bounded next-open BOOK STATE includes zero BID,
  // not a cherry-picked second quote after sell liquidity recovered.
  it('Phase89 baseline first opening snapshots are liquid and all 8 original gap marks remain descriptive',()=>{
    const r=audit(fixture());neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,0);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
  });
  it('Phase89 first zero-BID Monday snapshot cannot be replaced by second good BID to claim first-next-open gap',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d))
      row[1]=String(Number(row[1])+1);
    const first=ist(d,9,15);
    f.rows.push(['REC89-FIRST-ZERO','1',key,first,first,
      '0','121','0','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,1);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
    assert.equal(r.status,'DESCRIPTIVE_CENSORED_ORIGINAL_L1_NOT_TRADING');
    assert.ok(r.reasonCodes.includes('FIRST_CAUSALLY_OBSERVED_NEXT_OPEN_BID_ZERO_OR_SUBLOT_DEPTH'));
    assert.equal(r.cells.reduce((n,c)=>n+
      c.entryClaimedPairsWithFirstBoundedNextOpenIlliquidBid,0),1);
  });
  it('Phase89 sublot first 09:15 BID cannot borrow depth from second 09:16 quote',()=>{
    const f=fixture(),key='OPT_20261120_2W_PE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d))
      row[1]=String(Number(row[1])+1);
    const first=ist(d,9,15);
    f.rows.push(['REC89-FIRST-SUBLOT','1',key,first,first,
      '120','121','1','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,1);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });
  it('Phase89 first genuinely usable 09:15 BID remains an observed quoted gap, never an actual stop fill',()=>{
    const f=fixture(),key='OPT_20261120_4W_CE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d))
      row[1]=String(Number(row[1])+1);
    const first=ist(d,9,15);
    f.rows.push(['REC89-FIRST-VALID','1',key,first,first,
      '120','121','100','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,0);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
    assert.equal(r.actualEntryAndExitFillsVerified,false);
  });
  it('Phase89 first zero BID without any later bounded marketable opening BID is explicit liquidity blackout',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d)){
      row[1]=String(Number(row[1])+1);
      if(row[3].includes('T09:16')){
        row[3]=ist(d,9,22);
        row[4]=ist(d,9,22);
      }
    }
    const first=ist(d,9,15);
    f.rows.push(['REC89-FIRST-ZERO-NORECOVERY','1',key,first,first,
      '0','121','0','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,1);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,7);
  });
  it('Phase89 quote for an earlier zero-BID 09:15 event received after bounded window cannot overwrite the received 09:16 opening book',()=>{
    const f=fixture(),key='OPT_20261120_1W_CE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d))
      row[1]=String(Number(row[1])+1);
    const early=ist(d,9,15),late=ist(d,9,21);
    f.rows.push(['REC89-RECEIVED-LATE','1',key,early,late,
      '0','121','0','100']);
    f.input.policy.maxClaimedEventToArrivalSeconds=600;
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,0);
    assert.equal(r.entryPairsMissingBoundedNextOpenAfterNewArmedPeak,0);
    assert.equal(r.entryCandidateStaleLateQuoteObservationsIgnored,1);
    assert.equal(r.quotedNextOpenGapThroughTrailPairs,8);
  });
  it('Phase89 first illiquid opening of a NO_ENTRY option never becomes a purchased positional option',()=>{
    const f=fixture(),key='OPT_20261119_1W_CE',d='2026-11-23';
    for(const row of f.rows)if(row[2]===key&&row[3].startsWith(d))
      row[1]=String(Number(row[1])+1);
    const first=ist(d,9,15);
    f.rows.push(['REC89-NOENTRY-FIRSTZERO','1',key,first,first,
      '0','121','0','100']);
    f.rebuild();f.repin();
    const r=audit(f);neverTrades(r);
    assert.equal(r.entryPairsWithFirstBoundedNextOpenIlliquidBid,0);
    assert.equal(r.originalNoEntryDecisions,1);
    assert.equal(r.originallyNoEntryPairs,8);
    assert.equal(r.originalEntryClaimedPairs,8);
  });
});


describe('descriptive premium excursion evidence for future calibration',()=>{
 it('reports observed favorable and adverse excursions per original entry pair, never no-entry alternatives',()=>{
  const r=audit(fixture());neverTrades(r);
  const x=r.quotedExcursion;
  assert.equal(x.entryAskPairs,8);assert.equal(x.observedPostDecisionBidPairs,8);
  assert.equal(x.missingPostDecisionBidPairs,0);assert.equal(x.observedArmGainPairs,8);assert.equal(x.observedTargetGainPairs,0);
  assert.equal(x.meanObservedFavorableExcursionPoints,70);assert.equal(x.meanObservedAdverseExcursionPoints,0);
  assert.equal(x.meanObservedFavorableExcursionPercentOfAsk,70);assert.equal(x.executionOrCalibrationAuthorized,false);
  for(const c of r.cells.filter(c=>c.originalEntryClaimedPairs===0)){
   assert.equal(c.quotedExcursion.observedPostDecisionBidPairs,0);assert.equal(c.quotedExcursion.meanObservedFavorableExcursionPoints,null);
  }
 });
 it('does not substitute missing bid path or illiquid spike for an observed gain',()=>{
  const f=fixture(),key='OPT_20261120_1W_CE',key2='OPT_20261120_1W_PE';
  for(const row of f.rows){
   if(row[2]===key&&row[3]>ist('2026-11-20',9,30))row[7]='0';
   if(row[2]===key2&&row[3].includes('2026-11-20T10:00')){row[5]='500';row[6]='501';row[7]='0';}
  }
  f.rebuild();f.repin();const r=audit(f);neverTrades(r);
  assert.equal(r.quotedExcursion.entryAskPairs,8);assert.equal(r.quotedExcursion.observedPostDecisionBidPairs,7);
  assert.equal(r.quotedExcursion.missingPostDecisionBidPairs,1);
  assert.equal(r.quotedExcursion.meanObservedFavorableExcursionPoints,68.5714);
  assert.ok(r.reasonCodes.includes('ENTRY_ASK_WITHOUT_ELIGIBLE_POST_DECISION_BID_EXCURSION_UNAVAILABLE'));
 });
 it('uses observed loss relative to entry ask, and never authorizes calibration even for external-source label',()=>{
  const f=fixture();f.input.datasetKind='UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE';
  for(const row of f.rows)if(row[2]==='OPT_20261120_1W_CE'&&row[3].includes('2026-11-23T09:16')){row[5]='60';row[6]='61';}
  f.rebuild();f.repin();const r=audit(f);neverTrades(r);
  assert.equal(r.quotedExcursion.maximumObservedAdverseExcursionPoints,40);
  assert.equal(r.quotedExcursion.meanObservedAdverseExcursionPoints,5);
  assert.equal(r.quotedExcursion.meanObservedAdverseExcursionPercentOfAsk,5);
  assert.equal(r.quotedExcursion.quotedExtremaAreNotContinuousPathBounds,true);
  assert.equal(r.quotedExcursion.executionOrCalibrationAuthorized,false);
 });
});


describe('observed excursion distributions and missing-evidence sensitivity',()=>{
 it('reports nearest-rank quantiles, decision-day concentration and threshold denominators',()=>{
  const f=fixture();
  const highs=[160,170,180,190,200,210,220,230];
  const rows=f.rows.filter(r=>r[2].includes('20261120')&&r[3].includes('T10:00'));
  assert.equal(rows.length,8);
  rows.forEach((row,i)=>{row[5]=String(highs[i]);row[6]=String(highs[i]+1);});
  f.rebuild();f.repin();const r=audit(f);neverTrades(r);const x=r.quotedExcursion;
  assert.deepEqual(x.favorablePointsQuantiles,{p10:60,p25:70,p50:90,p75:110,p90:130});
  assert.deepEqual(x.favorablePercentOfAskQuantiles,x.favorablePointsQuantiles);
  assert.deepEqual(x.adversePointsQuantiles,{p10:0,p25:0,p50:0,p75:0,p90:0});
  assert.equal(x.originalEntryClaimedPairs,8);assert.equal(x.distinctObservedDecisionDates,1);
  assert.equal(x.observedPairCoveragePercent,100);assert.equal(x.armGainObservedPairRatePercent,100);assert.equal(x.targetGainObservedPairRatePercent,50);
  assert.deepEqual(x.targetGainMissingEvidenceRateRangePercent,{lower:50,upper:50});
  assert.equal(x.pairSamplesAreNotIndependentTrades,true);
 });
 it('retains missing entry and missing post-decision bid in full denominator without imputation',()=>{
  const f=fixture();
  for(const row of f.rows){
   if(row[2]==='OPT_20261120_1W_CE'&&row[3].includes('T09:28'))row[8]='0';
   if(row[2]==='OPT_20261120_1W_PE'&&row[3]>ist('2026-11-20',9,30))row[7]='0';
  }
  f.rebuild();f.repin();const r=audit(f);neverTrades(r);const x=r.quotedExcursion;
  assert.equal(x.originalEntryClaimedPairs,8);assert.equal(x.missingEntryAskPairs,1);
  assert.equal(x.missingPostDecisionBidPairs,1);assert.equal(x.observedPostDecisionBidPairs,6);
  assert.equal(x.observedPairCoveragePercent,75);assert.equal(x.armGainObservedPairRatePercent,100);
  assert.deepEqual(x.armGainMissingEvidenceRateRangePercent,{lower:75,upper:100});
  assert.deepEqual(x.targetGainMissingEvidenceRateRangePercent,{lower:0,upper:25});
  assert.equal(x.missingEvidenceRangeIsNotTrueHitRateBounds,true);
 });
 it('empty observed cohort has null distribution, no zero hit rate or execution permission',()=>{
  const r=audit(fixture());neverTrades(r);
  for(const c of r.cells.filter(c=>c.originalEntryClaimedPairs===0)){
   const x=c.quotedExcursion;assert.equal(x.originalEntryClaimedPairs,0);assert.equal(x.distinctObservedDecisionDates,0);
   assert.equal(x.favorablePointsQuantiles,null);assert.equal(x.observedPairCoveragePercent,null);
   assert.equal(x.targetGainObservedPairRatePercent,null);assert.equal(x.targetGainMissingEvidenceRateRangePercent,null);
   assert.equal(x.executionOrCalibrationAuthorized,false);
  }
 });
});


describe('separately pinned chronological excursion comparison',()=>{
 const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
 it('preserves original cohort, excludes no-entry, withholds readiness without training evidence',()=>{
  const f=fixture();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy,expectedPolicySha256:hashPhase79Object(policy)});
  neverTrades(r);const x=r.chronologicalComparison;assert.ok(x);assert.equal(x.status,'INSUFFICIENT_EVIDENCE');
  assert.equal(x.train.originalEntryClaimedPairs,0);assert.equal(x.test.originalEntryClaimedPairs,8);
  assert.equal(x.test.observedPostDecisionBidPairs,8);assert.equal(x.purgedOverlapPairs,0);
  assert.equal(x.actualUntouchedOosVerified,false);assert.equal(x.policyOptimizationAuthorized,false);
  assert.equal(x.cells.reduce((n,c)=>n+c.test.originalEntryClaimedPairs,0),8);
 });
 it('purges overlapping expiry outcomes and excludes test outcomes extending beyond cutoff',()=>{
  const f=fixture();const p={...policy,testStartDate:'2026-11-21'};
  const x=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy:p,expectedPolicySha256:hashPhase79Object(p)}).chronologicalComparison;
  assert.ok(x);assert.equal(x.purgedOverlapPairs,8);assert.equal(x.train.originalEntryClaimedPairs,0);assert.equal(x.test.originalEntryClaimedPairs,0);
  const short={...policy,outcomeThroughDate:'2026-11-27'};
  const y=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy:short,expectedPolicySha256:hashPhase79Object(short)}).chronologicalComparison;
  assert.ok(y);assert.equal(y.test.originalEntryClaimedPairs,2);assert.equal(y.outcomeAfterCutoffPairs,6);
 });
 it('rejects changed split pins and applies conservative expiry-date embargo',async()=>{
  const {classifyPhase79ChronologicalPair}=await import('../../server/engine/ema15m/adaptivePhase79OriginalPremiumPathCoverage.js');
  const f=fixture();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy:{...policy,embargoCalendarDays:2},expectedPolicySha256:hashPhase79Object(policy)});
  assert.equal(r.status,'INVALID_EVIDENCE');assert.equal(r.chronologicalComparison,null);
  const p={...policy,testStartDate:'2026-12-01',embargoCalendarDays:2};
  assert.equal(classifyPhase79ChronologicalPair('2026-11-20','2026-11-28',p),'TRAIN');
  assert.equal(classifyPhase79ChronologicalPair('2026-11-20','2026-11-29',p),'PURGED_OVERLAP');
  assert.equal(classifyPhase79ChronologicalPair('2026-12-01','2026-12-08',p),'TEST');
 });
});


describe('fixed candidate alert comparison over identical chronological cohorts',()=>{
 const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
 const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
 const candidates=[{id:'early',armPoints:30,givebackPoints:20,targetPoints:60},{id:'late',armPoints:50,givebackPoints:20,targetPoints:100}];
 const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates)};
 it('compares first alerts without selecting winner or assuming exit fills',()=>{
  const f=fixture();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison;assert.ok(x);assert.equal(x.rows.length,2);assert.equal(x.rows[0].test.originalPairs,8);
  assert.equal(x.rows[0].test.targetAlert,8);assert.equal(x.rows[0].test.meanObservedAlertGainPoints,70);
  assert.equal(x.rows[1].test.givebackAlert,8);assert.equal(x.rows[1].test.meanObservedAlertGainPoints,20);
  assert.equal(x.rows[1].train.originalPairs,0);assert.equal(x.winner,null);assert.equal(x.executionAuthorized,false);
 });
 it('rejects changed grid, duplicate policies, and absent chronological split',()=>{
  const f=fixture();for(const x of [{...grid,candidates:[{...candidates[0],targetPoints:65},candidates[1]]},{...grid,candidates:[candidates[0],{...candidates[0],id:'copy'}],expectedCandidatesSha256:hashPhase79Object([candidates[0],{...candidates[0],id:'copy'}])}]){
   assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,x).status,'INVALID_EVIDENCE');
  }
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,undefined,grid).status,'INVALID_EVIDENCE');
 });
 it('same-receipt superseded high cannot create target or giveback; zero depth is not an alert',async()=>{
  const {replayFixedAlert}=await import('../../server/engine/ema15m/phase79FixedAlertReplay.js');
  const q=(event:number,available:number,bid:number,bidQty=50)=>({event,available,bid,bidQty});
  assert.equal(replayFixedAlert(candidates[0],100,[q(1,3,180),q(2,3,110)],50).outcome,'NO_ALERT_OBSERVED');
  assert.equal(replayFixedAlert(candidates[1],100,[q(1,1,170),q(2,2,0,0),q(3,3,160)],50).outcome,'NO_ALERT_OBSERVED');
  assert.equal(replayFixedAlert(candidates[1],100,[q(1,1,0,0)],50).outcome,'NO_ELIGIBLE_BID');
 });
});


describe('confirmed peak and bounded response diagnostics',()=>{
 const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
 const candidate={id:'late',armPoints:50,givebackPoints:20,targetPoints:100};
 it('single spike cannot arm giveback; two separated observations confirm conservative peak',async()=>{
  const {replayConfirmedAlert}=await import('../../server/engine/ema15m/phase79FixedAlertReplay.js');
  const q=(t:number,bid:number,bidQty=50)=>({event:t*1000,available:t*1000,bid,bidQty});
  assert.equal(replayConfirmedAlert(candidate,100,[q(1,170),q(61,120)],50,timing).outcome,'NO_ALERT_OBSERVED');
  const r=replayConfirmedAlert(candidate,100,[q(1,170),q(61,180),q(121,150),q(181,140)],50,timing);
  assert.equal(r.outcome,'GIVEBACK_ALERT');assert.equal(r.alertGainPoints,50);assert.equal(r.responseGainPoints,40);assert.equal(r.responseDelaySeconds,60);
  assert.equal(replayConfirmedAlert(candidate,100,[q(1,170),q(30,0,0),q(61,180),q(121,140)],50,timing).outcome,'NO_ALERT_OBSERVED');
 });
 it('first bounded thin book is not replaced by later favorable quote, and response never crosses session day',async()=>{
  const {replayConfirmedAlert}=await import('../../server/engine/ema15m/phase79FixedAlertReplay.js');
  const q=(t:number,bid:number,bidQty=50)=>({event:t*1000,available:t*1000,bid,bidQty});
  const r=replayConfirmedAlert(candidate,100,[q(1,210),q(61,0,0),q(91,230)],50,timing);
  assert.equal(r.responseStatus,'FIRST_BOOK_ILLIQUID');assert.equal(r.responseGainPoints,null);
  assert.equal(replayConfirmedAlert(candidate,100,[q(1,210),q(200,220)],50,timing).responseStatus,'NO_BOUNDED_BOOK');
  assert.equal(replayConfirmedAlert(candidate,100,[q(66590,210),q(66610,220)],50,timing).responseStatus,'NO_BOUNDED_BOOK');
 });
 it('retains identical cohort denominator and requires unchanged timing pin',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[candidate,{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.confirmedTimingComparison;assert.ok(x);assert.equal(x.rows[0].test.originalPairs,8);assert.equal(x.rows[0].test.noAlert,8);
  assert.equal(x.rows[1].test.targetAlert,8);assert.equal(x.rows[1].test.noBoundedBook,8);assert.equal(x.rows[1].test.meanResponseGainPoints,null);
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,timing:{...timing,minimumConfirmSeconds:30}}).status,'INVALID_EVIDENCE');
 });
});


describe('pinned one-lot quote cost sensitivity',()=>{
 it('accounts for displayed spread once, adverse slippage and explicit round-trip fees in exact paise',async()=>{
  const {emptyQuoteCost,recordQuoteCost,summarizeQuoteCost}=await import('../../server/engine/ema15m/phase79QuoteCostSensitivity.js');
  const a=emptyQuoteCost(),scenario={id:'stress',entrySlippageBps:100,responseSlippageBps:200,roundTripFeesPaisePerLot:5000};
  recordQuoteCost(a,scenario,100,120,50);
  const r=summarizeQuoteCost(a);assert.equal(r.grossPaise,'100000');assert.equal(r.modeledCostPaise,'22000');assert.equal(r.netPaise,'78000');
  assert.equal(r.meanNetINR,780);assert.equal(r.positiveModeledPairs,1);assert.equal(r.actualFillVerified,false);
 });
 it('never converts missing or illiquid response to a fill or zero outcome; reports negative modeled amounts',async()=>{
  const {emptyQuoteCost,recordQuoteCost,summarizeQuoteCost}=await import('../../server/engine/ema15m/phase79QuoteCostSensitivity.js');
  const a=emptyQuoteCost(),scenario={id:'fees',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:5000};
  recordQuoteCost(a,scenario,null,null,50);recordQuoteCost(a,scenario,100,null,50);
  assert.equal(summarizeQuoteCost(a).netPaise,null);
  recordQuoteCost(a,scenario,100,100,50);
  const r=summarizeQuoteCost(a);assert.equal(r.originalPairs,3);assert.equal(r.missingAsk,1);assert.equal(r.noMatchedResponse,1);
  assert.equal(r.negativeModeledPairs,1);assert.equal(r.worstNetPaise,'-5000');
 });
 it('keeps the original split denominator, pins the cost grid and requires confirmed timing',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const costScenarios=[{id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0},{id:'stress',entrySlippageBps:100,responseSlippageBps:200,roundTripFeesPaisePerLot:5000}];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);const x=r.fixedAlertComparison?.quoteCostComparison;assert.ok(x);assert.equal(x.rows.length,4);
  for(const row of x.rows){assert.equal(row.test.originalPairs,8);assert.equal(row.test.matchedPairs,0);assert.equal(row.test.netPaise,null);}
  assert.equal(x.winner,null);assert.equal(x.actualProfitabilityProven,false);
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,costScenarios:[{...costScenarios[0],entrySlippageBps:1}]}).status,'INVALID_EVIDENCE');
  const {timing:ignored,expectedTimingSha256:ignoredPin,...noTiming}=grid;
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,noTiming).status,'INVALID_EVIDENCE');
 });
});


describe('fixed policy diagnostics by all four horizons and both sides',()=>{
 const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
 const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
 const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
 const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
 const costScenarios=[{id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0}];
 const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios)};
 it('retains eight horizon-side cells and reconciles candidate, response and cost denominators',()=>{
  const f=fixture();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison;assert.ok(x);assert.equal(x.byHorizonSide.length,8);
  assert.equal(new Set(x.byHorizonSide.map(c=>c.horizon+'-'+c.side)).size,8);
  for(const c of x.byHorizonSide){
   assert.equal(c.originalEntryPairs,1);assert.equal(c.trainPairs,0);assert.equal(c.testPairs,1);
   assert.equal(c.testDistinctObservedDates,1);assert.equal(c.rows[0].test.givebackAlert,1);
   assert.equal(c.confirmedTimingComparison?.rows[0].test.noAlert,1);
   assert.equal(c.quoteCostComparison?.rows[0].test.originalPairs,1);
   assert.equal(c.quoteCostComparison?.rows[0].test.netPaise,null);
  }
  for(const [i,row] of x.rows.entries()){
   assert.equal(x.byHorizonSide.reduce((n,c)=>n+c.rows[i].test.originalPairs,0),row.test.originalPairs);
   assert.equal(x.byHorizonSide.reduce((n,c)=>n+c.rows[i].test.targetAlert,0),row.test.targetAlert);
  }
  assert.equal(x.cohortComparisonIsNotHorizonRanking,true);assert.equal(x.winner,null);
 });
 it('retains missing entry in its own cohort without hiding it in other horizons',()=>{
  const f=fixture();
  for(const row of f.rows)if(row[2]==='OPT_20261120_1W_CE'&&row[3].includes('T09:28'))row[8]='0';
  f.rebuild();f.repin();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison;assert.ok(x);
  const cell=x.byHorizonSide.find(c=>c.horizon==='1W'&&c.side==='CE');assert.ok(cell);
  assert.equal(cell.rows[0].test.missingAsk,1);assert.equal(cell.testDistinctObservedDates,0);
  assert.equal(cell.quoteCostComparison?.rows[0].test.missingAsk,1);
  assert.equal(x.rows[0].test.missingAsk,1);
  assert.equal(x.byHorizonSide.filter(c=>c.rows[0].test.missingAsk===1).length,1);
 });
 it('preserves outcome cutoff exclusions in every cohort even when no comparison result exists',()=>{
  const f=fixture();const short={...policy,outcomeThroughDate:'2026-11-27'};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy:short,expectedPolicySha256:hashPhase79Object(short)},grid);neverTrades(r);
  const x=r.fixedAlertComparison;assert.ok(x);
  assert.equal(x.byHorizonSide.reduce((n,c)=>n+c.outcomeAfterCutoffPairs,0),6);
  assert.equal(x.byHorizonSide.reduce((n,c)=>n+c.testPairs,0),2);
  for(const c of x.byHorizonSide.filter(c=>c.horizon!=='1W')){
   assert.equal(c.outcomeAfterCutoffPairs,1);assert.equal(c.rows[0].test.originalPairs,0);
   assert.equal(c.rows[0].test.meanObservedAlertGainPoints,null);
  }
 });
});


describe('separately pinned historical partial profit quote replay',()=>{
 const candidate={id:'partial',armPoints:50,givebackPoints:20,targetPoints:100};
 const partialProfit={originalLots:4,armCumulativePercent:25,targetCumulativePercent:75};
 const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
 const t=Date.parse('2026-11-20T10:00:00+05:30');
 const q=(s:number,bid:number,bidQty=200)=>({event:t+s*1000,available:t+s*1000,bid,bidQty});
 it('models only cumulative whole-lot reductions after independent confirmation and bounded response',async()=>{
  const {replayPartialProfit}=await import('../../server/engine/ema15m/phase79PartialProfitReplay.js');
  const r=replayPartialProfit(candidate,partialProfit,timing,100,200,[q(0,155),q(60,160),q(61,160),q(120,205),q(180,210),q(181,210),q(240,220),q(300,220)],50);
  assert.deepEqual(r.stages.map(s=>[s.tier,s.lots]),[['ARM',1],['TARGET',2]]);
  assert.equal(r.modeledResidualLots,1);assert.equal(r.status,'OBSERVATION_ENDED');
 });
 it('rejects insufficient multi-lot entry depth and never cherry-picks after a thin response',async()=>{
  const {replayPartialProfit}=await import('../../server/engine/ema15m/phase79PartialProfitReplay.js');
  assert.equal(replayPartialProfit(candidate,partialProfit,timing,100,50,[q(0,160)],50).status,'ENTRY_DEPTH_MISSING');
  const r=replayPartialProfit(candidate,partialProfit,timing,100,200,[q(0,155),q(60,160),q(61,160,50),q(62,190)],50);
  assert.equal(r.status,'RESPONSE_ILLIQUID');assert.equal(r.modeledResidualLots,4);assert.equal(r.stages.length,0);
 });
 it('does not treat a single spike, missing response, or intervening giveback as a reduction',async()=>{
  const {replayPartialProfit}=await import('../../server/engine/ema15m/phase79PartialProfitReplay.js');
  assert.equal(replayPartialProfit(candidate,partialProfit,timing,100,200,[q(0,220)],50).stages.length,0);
  const missing=replayPartialProfit(candidate,partialProfit,timing,100,200,[q(0,155),q(60,160)],50);
  assert.equal(missing.status,'RESPONSE_MISSING');assert.equal(missing.modeledResidualLots,4);
  const risk=replayPartialProfit(candidate,partialProfit,timing,100,200,[q(0,155),q(60,160),q(61,130),q(62,180)],50);
  assert.equal(risk.status,'RESPONSE_RISK_REVIEW');assert.equal(risk.stages.length,0);
 });
 it('preserves all eight horizon-side denominators and requires an unchanged policy pin',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[candidate,{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),partialProfit,expectedPartialProfitSha256:hashPhase79Object(partialProfit)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison;assert.ok(x);assert.ok(x.partialProfitComparison);
  assert.equal(x.partialProfitComparison.rows[0].test.originalPairs,8);
  assert.equal(x.partialProfitComparison.rows[0].test.entryDepthMissing,8);
  assert.equal(x.byHorizonSide.reduce((n,c)=>n+(c.partialProfitComparison?.rows[0].test.originalPairs??0),0),8);
  assert.equal(x.partialProfitComparison.rows[0].test.executionAuthorized,false);
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,partialProfit:{...partialProfit,originalLots:3}}).status,'INVALID_EVIDENCE');
  const {timing:ignored,expectedTimingSha256:ignoredPin,...noTiming}=grid;
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,noTiming).status,'INVALID_EVIDENCE');
 });
});


describe('frozen decision-regime policy comparison',()=>{
 const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
 const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
 const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
 const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
 const regimePolicy={baselineCandidateId:'late',byRegime:{TREND:'early',RANGE:'late',VOLATILE:'late',MIXED:'late',UNCLASSIFIED:null}};
 const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),regimePolicy,expectedRegimePolicySha256:hashPhase79Object(regimePolicy)};
 it('compares the pinned mapping to the baseline on identical original pairs and retains empty regimes',()=>{
  const f=fixture();const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.regimePolicyComparison;assert.ok(x);assert.equal(x.byClaimedRegime.length,5);
  assert.equal(x.overall.test.originalPairs,8);assert.equal(x.overall.test.classifiedPairs,8);
  assert.equal(x.overall.test.baseline.noAlert,8);assert.equal(x.overall.test.mapped.targetAlert,8);
  assert.equal(x.overall.test.matchedNeither,8);assert.equal(x.overall.test.meanPairedResponseGainDifferencePoints,null);
  assert.equal(x.byClaimedRegime.find(c=>c.claimedRegime==='RANGE')?.test.originalPairs,0);
  assert.equal(x.claimedRegimesIndependentlyVerified,false);assert.equal(x.executionAuthorized,false);assert.equal(x.winner,null);
 });
 it('rejects changed pins, unknown candidate IDs and a policy on unclassified labels',()=>{
  const f=fixture();const changed={...regimePolicy,baselineCandidateId:'early'};
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,regimePolicy:changed}).status,'INVALID_EVIDENCE');
  for(const p of [{...regimePolicy,byRegime:{...regimePolicy.byRegime,TREND:'unknown'}},{...regimePolicy,byRegime:{...regimePolicy.byRegime,UNCLASSIFIED:'early'}}]){
   assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,regimePolicy:p,expectedRegimePolicySha256:hashPhase79Object(p)}).status,'INVALID_EVIDENCE');
  }
 });
 it('does not turn unclassified, missing or unmatched responses into paired gains',async()=>{
  const {emptyRegimeCohort,recordRegimePair,summarizeRegimeCohort}=await import('../../server/engine/ema15m/phase79RegimePolicyComparison.js');
  const a=emptyRegimeCohort();
  const response=(gain:number)=>({outcome:'TARGET_ALERT' as const,alertGainPoints:gain,responseStatus:'FIRST_BOOK_ELIGIBLE' as const,responseGainPoints:gain,responseBidPoints:100+gain,responseDelaySeconds:10});
  recordRegimePair(a,false,null,null);recordRegimePair(a,true,null,null);recordRegimePair(a,true,response(10),null);
  recordRegimePair(a,true,null,response(20));recordRegimePair(a,true,response(10),response(15));
  const r=summarizeRegimeCohort(a);assert.equal(r.originalPairs,5);assert.equal(r.unclassifiedPairs,1);assert.equal(r.classifiedPairs,4);
  assert.equal(r.matchedBoth,1);assert.equal(r.matchedBaselineOnly,1);assert.equal(r.matchedMappedOnly,1);assert.equal(r.matchedNeither,1);
  assert.equal(r.meanPairedResponseGainDifferencePoints,5);assert.equal(r.pairedDifferenceIsNotTradingReturn,true);
 });
 it('retains excluded outcomes and missing asks in the mapped comparison',()=>{
  const f=fixture();for(const row of f.rows)if(row[2]==='OPT_20261120_1W_CE'&&row[3].includes('T09:28'))row[8]='0';
  f.rebuild();f.repin();const short={...policy,outcomeThroughDate:'2026-11-27'};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,{policy:short,expectedPolicySha256:hashPhase79Object(short)},grid);
  const x=r.fixedAlertComparison?.regimePolicyComparison;assert.ok(x);assert.equal(x.overall.outcomeAfterCutoffPairs,6);
  assert.equal(x.overall.test.originalPairs,2);assert.equal(x.overall.test.baseline.missingAsk,1);assert.equal(x.overall.test.mapped.missingAsk,1);
 });
});


describe('training-only horizon research shortlist on common samples',()=>{
 const scenario={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const horizonSelection={costScenarioId:'base',minimumCommonPairs:2,minimumDistinctDates:2,minimumCommonCoveragePercent:50};
 it('selects from training only and reports the same candidate even when test ordering reverses',async()=>{
  const {emptyCommonCohort,recordCommonPair,describeHorizonSelection}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const train=emptyCommonCohort(['a','b']),test=emptyCommonCohort(['a','b']);
  for(const date of ['2026-11-01','2026-11-02']){
   recordCommonPair(train,scenario,100,[130,120],50,date);
   recordCommonPair(test,scenario,100,[90,150],50,date);
  }
  const r=describeHorizonSelection(train,test,horizonSelection);
  assert.equal(r.selection.candidateId,'a');assert.equal(r.test.selectedCandidate?.candidateId,'a');
  assert.equal(r.test.selectedCandidate?.netPaise,'-100000');assert.equal(r.test.status,'DESCRIPTIVE_TEST_MINIMA_MET');
  assert.equal(r.actualUntouchedOosVerified,false);assert.equal(r.executionAuthorized,false);
 });
 it('excludes unmatched pairs for every candidate and refuses inadequate coverage',async()=>{
  const {emptyCommonCohort,recordCommonPair,selectTrainingCandidate,commonCoverage}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const train=emptyCommonCohort(['a','b']);
  recordCommonPair(train,scenario,100,[130,null],50,'2026-11-01');
  recordCommonPair(train,scenario,null,[],50,'2026-11-02');
  recordCommonPair(train,scenario,100,[120,130],50,'2026-11-03');
  assert.equal(commonCoverage(train).commonPairs,1);assert.equal(train.missingAsk,1);assert.equal(train.missingCommonResponse,1);
  assert.ok(train.rows.every(r=>r.cost.matchedPairs===1));
  assert.equal(selectTrainingCandidate(train,horizonSelection).status,'INSUFFICIENT_TRAIN_EVIDENCE');
 });
 it('abstains on ties and nonpositive training outcomes',async()=>{
  const {emptyCommonCohort,recordCommonPair,selectTrainingCandidate}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  for(const [bids,status] of [[[120,120],'TRAIN_TIE'],[[90,95],'NO_POSITIVE_TRAIN_MODEL']] as const){
   const train=emptyCommonCohort(['a','b']);
   for(const date of ['2026-11-01','2026-11-02'])recordCommonPair(train,scenario,100,bids,50,date);
   assert.equal(selectTrainingCandidate(train,horizonSelection).status,status);
   assert.equal(selectTrainingCandidate(train,horizonSelection).candidateId,null);
  }
 });
 it('integrates all horizon-side cells, preserves missing common responses and rejects changed policy pins',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',outcomeThroughDate:'2027-01-15',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const costScenarios=[scenario];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection,expectedHorizonSelectionSha256:hashPhase79Object(horizonSelection)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.horizonTrainingSelection;assert.ok(x);assert.equal(x.rows.length,8);
  for(const c of x.rows){assert.equal(c.test.originalPairs,1);assert.equal(c.test.missingCommonResponse,1);assert.equal(c.selection.candidateId,null);assert.equal(c.test.selectedCandidate,null);}
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,horizonSelection:{...horizonSelection,minimumCommonPairs:1}}).status,'INVALID_EVIDENCE');
  const unknown={...horizonSelection,costScenarioId:'unknown'};
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,horizonSelection:unknown,expectedHorizonSelectionSha256:hashPhase79Object(unknown)}).status,'INVALID_EVIDENCE');
 });
});


describe('purged inner walk-forward calibration',()=>{
 const folds=[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}];
 const walkForward={embargoCalendarDays:2,folds};
 const outer={testStartDate:'2026-11-20',embargoCalendarDays:0};
 const scenario={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const selection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:50};
 it('validates strictly ordered nonoverlapping outcome windows and excludes the outer test',async()=>{
  const {validWalkForwardPolicy}=await import('../../server/engine/ema15m/phase79WalkForwardCalibration.js');
  assert.equal(validWalkForwardPolicy(walkForward,outer),true);
  for(const bad of [
   {...walkForward,folds:[folds[0],{...folds[1],id:'f1'}]},
   {...walkForward,folds:[folds[0],{...folds[1],testStartDate:'2026-09-14'}]},
   {...walkForward,folds:[folds[0],{...folds[1],outcomeThroughDate:'2026-11-20'}]},
   {...walkForward,folds:[{...folds[0],trainStartDate:'2026-08-32'},folds[1]]},
  ])assert.equal(validWalkForwardPolicy(bad,outer),false);
  assert.equal(validWalkForwardPolicy(walkForward,{testStartDate:'2026-10-15',embargoCalendarDays:1}),false);
 });
 it('purges training expiries at the embargo boundary and test outcomes beyond the cutoff',async()=>{
  const {classifyWalkForwardPair}=await import('../../server/engine/ema15m/phase79WalkForwardCalibration.js');
  const f=folds[0];
  assert.equal(classifyWalkForwardPair(f,2,'2026-08-01','2026-08-29'),'TRAIN');
  assert.equal(classifyWalkForwardPair(f,2,'2026-08-01','2026-08-30'),'PURGED_OVERLAP');
  assert.equal(classifyWalkForwardPair(f,2,'2026-09-07','2026-09-14'),'TEST');
  assert.equal(classifyWalkForwardPair(f,2,'2026-09-07','2026-09-15'),'OUTCOME_AFTER_CUTOFF');
  assert.equal(classifyWalkForwardPair(f,2,'2026-09-08','2026-09-14'),'OUTSIDE_WINDOW');
 });
 it('reselects solely on each fold training set and retains adverse test outcomes and exclusions',async()=>{
  const {emptyWalkForwardCell,recordWalkForwardPair,describeWalkForwardCell}=await import('../../server/engine/ema15m/phase79WalkForwardCalibration.js');
  const cells=folds.map(()=>emptyWalkForwardCell(['a','b']));
  const add=(i:number,date:string,expiry:string,bids:readonly (number|null)[])=>recordWalkForwardPair(cells[i],folds[i],2,scenario,100,bids,50,date,expiry);
  add(0,'2026-08-01','2026-08-08',[130,120]);add(0,'2026-09-01','2026-09-07',[90,140]);
  add(0,'2026-08-20','2026-08-30',[150,160]);add(0,'2026-09-02','2026-09-15',[150,160]);
  add(1,'2026-09-01','2026-09-07',[110,140]);add(1,'2026-10-01','2026-10-07',[160,90]);
  const a=describeWalkForwardCell(cells[0],selection),b=describeWalkForwardCell(cells[1],selection);
  assert.equal(a.selection.candidateId,'a');assert.equal(b.selection.candidateId,'b');
  assert.equal(a.test.selectedCandidate?.netPaise,'-50000');assert.equal(b.test.selectedCandidate?.netPaise,'-50000');
  assert.equal(a.purgedOverlapPairs,1);assert.equal(a.outcomeAfterCutoffPairs,1);
  assert.equal(a.executionAuthorized,false);
 });
 it('integrates eight cells per fold without importing outer test pairs and rejects changed pins',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,...outer,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const costScenarios=[scenario];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection:selection,expectedHorizonSelectionSha256:hashPhase79Object(selection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.walkForwardCalibration;assert.ok(x);assert.equal(x.folds.length,2);assert.equal(x.outerTestExcluded,true);
  for(const fold of x.folds){assert.equal(fold.rows.length,8);for(const cell of fold.rows){assert.equal(cell.train.originalPairs,0);assert.equal(cell.test.originalPairs,0);assert.equal(cell.selection.candidateId,null);}}
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,walkForward:{...walkForward,embargoCalendarDays:3}}).status,'INVALID_EVIDENCE');
 });
});


describe('pinned cross-fold robustness diagnostics',()=>{
 const scenario={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const selection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:50};
 const crossFoldRobustness={minimumValidatedFolds:2,minimumPositiveFoldPercent:75,minimumSelectionConsistencyPercent:75,maximumNegativeFolds:0};
 const folds=[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}];
 const walkForward={embargoCalendarDays:2,folds};
 async function row(trainBids:readonly (number|null)[],testBids:readonly (number|null)[]){
  const {emptyWalkForwardCell,recordWalkForwardPair,describeWalkForwardCell}=await import('../../server/engine/ema15m/phase79WalkForwardCalibration.js');
  const a=emptyWalkForwardCell(['a','b']);
  recordWalkForwardPair(a,folds[0],2,scenario,100,trainBids,50,'2026-08-01','2026-08-08');
  recordWalkForwardPair(a,folds[0],2,scenario,100,testBids,50,'2026-09-01','2026-09-07');
  return describeWalkForwardCell(a,selection);
 }
 it('retains adverse test results, detects candidate changes and never selects a cross-fold winner',async()=>{
  const {describeCrossFoldRobustness}=await import('../../server/engine/ema15m/phase79CrossFoldRobustness.js');
  const a=await row([130,120],[140,160]),b=await row([120,130],[160,90]);
  const r=describeCrossFoldRobustness([{foldId:'f1',row:a},{foldId:'f2',row:b}],crossFoldRobustness);
  assert.equal(r.validatedFolds,2);assert.equal(r.positiveValidatedFolds,1);assert.equal(r.negativeValidatedFolds,1);
  assert.equal(r.maximumSelectionSharePercentOfAll,50);assert.equal(r.adjacentSelectionChanges,1);
  assert.equal(r.worstValidatedFoldMeanNetINR,-500);assert.equal(r.status,'ROBUSTNESS_MINIMA_NOT_MET');
  assert.ok(r.reasons.includes('NEGATIVE_FOLD_LIMIT_EXCEEDED'));assert.equal(r.winner,null);assert.equal(r.executionAuthorized,false);
 });
 it('counts abstentions and unvalidated folds in the full denominator without treating missing as zero',async()=>{
  const {describeCrossFoldRobustness}=await import('../../server/engine/ema15m/phase79CrossFoldRobustness.js');
  const a=await row([130,120],[140,160]),b=await row([130,130],[140,160]),c=await row([130,120],[140,null]);
  const r=describeCrossFoldRobustness([{foldId:'a',row:a},{foldId:'b',row:b},{foldId:'c',row:c}],crossFoldRobustness);
  assert.equal(r.configuredFolds,3);assert.equal(r.abstainedFolds,1);assert.equal(r.unvalidatedFolds,2);
  assert.equal(r.zeroValidatedFolds,0);assert.equal(r.positiveFoldPercentOfAll,33.3333);assert.equal(r.maximumSelectionSharePercentOfAll,66.6667);
  assert.equal(r.status,'INSUFFICIENT_FOLD_EVIDENCE');assert.equal(r.rows[2].netModeledPaise,null);
 });
 it('reports descriptive minima only for consistent positive validated folds and rejects impossible thresholds',async()=>{
  const {describeCrossFoldRobustness,validCrossFoldPolicy}=await import('../../server/engine/ema15m/phase79CrossFoldRobustness.js');
  const a=await row([130,120],[140,160]);
  const r=describeCrossFoldRobustness([{foldId:'f1',row:a},{foldId:'f2',row:a}],crossFoldRobustness);
  assert.equal(r.status,'DESCRIPTIVE_ROBUSTNESS_MINIMA_MET');assert.equal(r.actualProfitabilityProven,false);assert.equal(r.outerTestUsed,false);
  assert.equal(validCrossFoldPolicy(crossFoldRobustness,2),true);
  assert.equal(validCrossFoldPolicy({...crossFoldRobustness,minimumValidatedFolds:3},2),false);
  assert.equal(validCrossFoldPolicy({...crossFoldRobustness,minimumPositiveFoldPercent:0},2),false);
 });
 it('integrates eight horizon-side reports without outer test access and rejects changed or missing pins',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const costScenarios=[scenario];
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection:selection,expectedHorizonSelectionSha256:hashPhase79Object(selection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward),crossFoldRobustness,expectedCrossFoldRobustnessSha256:hashPhase79Object(crossFoldRobustness)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.crossFoldRobustness;assert.ok(x);assert.equal(x.rows.length,8);
  for(const c of x.rows){assert.equal(c.configuredFolds,2);assert.equal(c.validatedFolds,0);assert.equal(c.status,'INSUFFICIENT_FOLD_EVIDENCE');assert.equal(c.outerTestUsed,false);}
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,crossFoldRobustness:{...crossFoldRobustness,minimumPositiveFoldPercent:50}}).status,'INVALID_EVIDENCE');
  const {walkForward:ignored,expectedWalkForwardSha256:ignoredPin,...noFolds}=grid;
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,noFolds).status,'INVALID_EVIDENCE');
 });
});


describe('pinned adverse cost stress of training-selected candidates',()=>{
 const base={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const mild={...base,id:'mild',roundTripFeesPaisePerLot:10000};
 const severe={...base,id:'severe',roundTripFeesPaisePerLot:200000};
 const costScenarios=[base,mild,severe];
 const selection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:100};
 const costStress={scenarioIds:['mild','severe'],minimumPositiveScenarioPercent:100,maximumNegativeScenarios:0};
 it('keeps the training candidate under adverse cost assumptions and reports negative stress',async()=>{
  const {emptyCommonCohort,recordCommonPair}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const {emptyStressCases,recordStressPair,describeCostStress}=await import('../../server/engine/ema15m/phase79MultiScenarioStress.js');
  const train=emptyCommonCohort(['a','b']),test=emptyCommonCohort(['a','b']),cases=emptyStressCases(costStress,costScenarios,['a','b']);
  recordCommonPair(train,base,100,[140,130],50,'2026-08-01');
  recordCommonPair(test,base,100,[120,160],50,'2026-09-01');
  recordStressPair(cases,100,[120,160],50,'2026-09-01');
  const r=describeCostStress(train,test,cases,selection,costStress);
  assert.equal(r.trainingSelection.candidateId,'a');assert.equal(r.validatedScenarios,2);assert.equal(r.negativeScenarios,1);
  assert.equal(r.rows[0].selectedCandidate?.netPaise,'90000');assert.equal(r.rows[1].selectedCandidate?.netPaise,'-100000');
  assert.equal(r.rows[1].deteriorationPaise,'200000');assert.equal(r.status,'STRESS_MINIMA_NOT_MET');assert.equal(r.executionAuthorized,false);
 });
 it('rejects duplicate, baseline, unknown or more favorable stress assumptions',async()=>{
  const {validCostStressPolicy}=await import('../../server/engine/ema15m/phase79MultiScenarioStress.js');
  assert.equal(validCostStressPolicy(costStress,costScenarios,selection),true);
  for(const ids of [['mild','mild'],['base'],['unknown']])assert.equal(validCostStressPolicy({...costStress,scenarioIds:ids},costScenarios,selection),false);
  assert.equal(validCostStressPolicy({...costStress,scenarioIds:['base']},costScenarios,{...selection,costScenarioId:'mild'}),false);
 });
 it('rejects unequal evidence and never interprets missing responses as zero',async()=>{
  const {emptyCommonCohort,recordCommonPair}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const {emptyStressCases,recordStressPair,describeCostStress}=await import('../../server/engine/ema15m/phase79MultiScenarioStress.js');
  const train=emptyCommonCohort(['a','b']),test=emptyCommonCohort(['a','b']),cases=emptyStressCases(costStress,costScenarios,['a','b']);
  recordCommonPair(train,base,100,[140,130],50,'2026-08-01');
  recordCommonPair(test,base,100,[120,160],50,'2026-09-01');
  recordStressPair(cases,100,[120,null],50,'2026-09-01');
  const r=describeCostStress(train,test,cases,selection,costStress);
  assert.equal(r.validatedScenarios,0);assert.equal(r.zeroScenarios,0);assert.equal(r.worstValidatedNetPaise,null);assert.equal(r.status,'INSUFFICIENT_STRESS_EVIDENCE');
 });
 it('integrates eight outer and inner cohort reports and rejects changed policy pins',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'late',armPoints:50,givebackPoints:20,targetPoints:100},{id:'early',armPoints:30,givebackPoints:20,targetPoints:60}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const walkForward={embargoCalendarDays:2,folds:[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}]};
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection:selection,expectedHorizonSelectionSha256:hashPhase79Object(selection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward),costStress,expectedCostStressSha256:hashPhase79Object(costStress)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.costStressValidation;assert.ok(x);assert.equal(x.outerTest.length,8);assert.equal(x.innerFolds.length,2);
  for(const c of x.outerTest){assert.equal(c.configuredScenarios,2);assert.equal(c.status,'NO_TRAIN_SHORTLIST');assert.equal(c.baseTest.originalPairs,1);}
  for(const fold of x.innerFolds)for(const c of fold.rows){assert.equal(c.baseTest.originalPairs,0);assert.equal(c.validatedScenarios,0);}
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,costStress:{...costStress,minimumPositiveScenarioPercent:50}}).status,'INVALID_EVIDENCE');
 });
});


describe('frozen price-path and liquidity haircut replay',()=>{
 const base={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const selection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:100};
 const candidates=[{id:'a',armPoints:30,givebackPoints:20,targetPoints:60},{id:'b',armPoints:50,givebackPoints:20,targetPoints:100}];
 const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
 const pathStress={scenarios:[{id:'price',bidHaircutBps:1000,depthHaircutBps:0},{id:'depth',bidHaircutBps:0,depthHaircutBps:6000}],minimumResponseCoveragePercent:100};
 const t=Date.parse('2026-11-20T10:00:00+05:30');
 const q=(s:number,bid:number,bidQty=100)=>({event:t+s*1000,available:t+s*1000,bid,bidQty});
 it('preserves causal timestamps and source quotes; haircuts can remove alerts or eligible liquidity',async()=>{
  const {perturbPath,replayPathStress}=await import('../../server/engine/ema15m/phase79PriceLiquidityStress.js');
  const quotes=[q(0,210),q(10,200)];const shocked=perturbPath(quotes,pathStress.scenarios[0]);
  assert.equal(shocked[0].bid,189);assert.equal(shocked[0].event,quotes[0].event);assert.equal(shocked[0].available,quotes[0].available);assert.equal(quotes[0].bid,210);
  const p=replayPathStress(pathStress.scenarios[0],candidates,100,quotes,50,timing);
  assert.equal(p[0].responseBidPoints,180);assert.equal(p[1].outcome,'NO_ALERT_OBSERVED');
  const d=replayPathStress(pathStress.scenarios[1],candidates,100,quotes,50,timing);
  assert.ok(d.every(r=>r.outcome==='NO_ELIGIBLE_BID'));
 });
 it('keeps the training-selected candidate and pairs costs on surviving baseline common samples only',async()=>{
  const {emptyCommonCohort,recordCommonPair}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const {emptyPathStress,replayPathStress,recordPathStress,describePathStress}=await import('../../server/engine/ema15m/phase79PriceLiquidityStress.js');
  const train=emptyCommonCohort(['a','b']),test=emptyCommonCohort(['a','b']),cases=emptyPathStress(pathStress,['a','b']);
  recordCommonPair(train,base,100,[140,130],50,'2026-08-01');
  recordCommonPair(test,base,100,[200,200],50,'2026-11-20');
  const stressed=pathStress.scenarios.map(s=>replayPathStress(s,candidates,100,[q(0,210),q(10,200)],50,timing));
  recordPathStress(cases,base,100,[200,200],stressed,50);
  const r=describePathStress(train,test,cases,selection,pathStress);
  assert.equal(r.trainingSelection.candidateId,'a');assert.equal(r.validatedScenarios,1);assert.equal(r.rows[0].selectedCandidate?.pairedNetChangePaise,'-100000');
  assert.equal(r.rows[1].selectedCandidate?.lostResponses,1);assert.equal(r.rows[1].selectedCandidate?.pairedNetChangePaise,null);
  assert.equal(r.status,'INSUFFICIENT_STRESS_EVIDENCE');assert.equal(r.executionAuthorized,false);
 });
 it('rejects no-op, duplicate and invalid shocks and retains missing baseline evidence',async()=>{
  const {validPathStressPolicy,emptyPathStress,recordPathStress}=await import('../../server/engine/ema15m/phase79PriceLiquidityStress.js');
  assert.equal(validPathStressPolicy(pathStress),true);
  for(const scenarios of [[{id:'noop',bidHaircutBps:0,depthHaircutBps:0}],[pathStress.scenarios[0],{...pathStress.scenarios[0],id:'copy'}],[{id:'bad',bidHaircutBps:-1,depthHaircutBps:0}]])assert.equal(validPathStressPolicy({...pathStress,scenarios}),false);
  const cases=emptyPathStress(pathStress,['a','b']);recordPathStress(cases,base,null,[],[],50);recordPathStress(cases,base,100,[200,null],[],50);
  for(const c of cases){assert.equal(c.originalPairs,2);assert.equal(c.missingAsk,1);assert.equal(c.baselineMissingCommon,1);assert.equal(c.baselineCommon,0);}
 });
 it('integrates eight outer and inner cells and rejects altered scenario pins',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)},costScenarios=[base];
  const walkForward={embargoCalendarDays:2,folds:[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}]};
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection:selection,expectedHorizonSelectionSha256:hashPhase79Object(selection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward),pathStress,expectedPathStressSha256:hashPhase79Object(pathStress)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.pathStressValidation;assert.ok(x);assert.equal(x.outerTest.length,8);assert.equal(x.innerFolds.length,2);
  for(const c of x.outerTest){assert.equal(c.status,'NO_TRAIN_SHORTLIST');assert.equal(c.rows[0].baselineMissingCommon,1);}
  for(const fold of x.innerFolds)for(const c of fold.rows)assert.equal(c.rows[0].originalPairs,0);
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,pathStress:{...pathStress,minimumResponseCoveragePercent:50}}).status,'INVALID_EVIDENCE');
 });
});


describe('consolidated descriptive calibration readiness',()=>{
 const base={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0};
 const mild={...base,id:'mild',roundTripFeesPaisePerLot:100};
 const selection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:100};
 const costStress={scenarioIds:['mild'],minimumPositiveScenarioPercent:100,maximumNegativeScenarios:0};
 const pathStress={scenarios:[{id:'price',bidHaircutBps:100,depthHaircutBps:0}],minimumResponseCoveragePercent:100};
 const crossFoldRobustness={minimumValidatedFolds:2,minimumPositiveFoldPercent:100,minimumSelectionConsistencyPercent:100,maximumNegativeFolds:0};
 const walkForward={embargoCalendarDays:2,folds:[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}]};
 const calibrationReadiness={minimumJointInnerFolds:2};
 async function reports(stressedBid:number,innerSecondCandidate='a'){
  const {emptyCommonCohort,recordCommonPair,describeHorizonSelection}=await import('../../server/engine/ema15m/phase79HorizonTrainingSelection.js');
  const {emptyStressCases,recordStressPair,describeCostStress}=await import('../../server/engine/ema15m/phase79MultiScenarioStress.js');
  const {emptyPathStress,recordPathStress,describePathStress}=await import('../../server/engine/ema15m/phase79PriceLiquidityStress.js');
  const {describeCrossFoldRobustness}=await import('../../server/engine/ema15m/phase79CrossFoldRobustness.js');
  const cell={horizon:'1W' as const,side:'CE' as const},ids=['a','b'];
  function make(candidate:string,bid:number){
   const train=emptyCommonCohort(ids),test=emptyCommonCohort(ids);
   recordCommonPair(train,base,100,candidate==='a'?[140,130]:[130,140],50,'2026-08-01');
   recordCommonPair(test,base,100,[150,150],50,'2026-09-01');
   const costs=emptyStressCases(costStress,[base,mild],ids);recordStressPair(costs,100,[150,150],50,'2026-09-01');
   const paths=emptyPathStress(pathStress,ids);
   const response={outcome:'TARGET_ALERT' as const,alertGainPoints:50,responseStatus:'FIRST_BOOK_ELIGIBLE' as const,responseGainPoints:bid-100,responseBidPoints:bid,responseDelaySeconds:10};
   recordPathStress(paths,base,100,[150,150],[[response,response]],50);
   return {h:{...cell,...describeHorizonSelection(train,test,selection),purgedOverlapPairs:0,outcomeAfterCutoffPairs:0,outsideWindowPairs:0},
    c:{...cell,...describeCostStress(train,test,costs,selection,costStress)},p:{...cell,...describePathStress(train,test,paths,selection,pathStress)}};
  }
  const a=make('a',140),b=make(innerSecondCandidate,140),outer=make('a',stressedBid);
  return {
   horizonTrainingSelection:{policy:selection,policySha256:'pin',rows:[outer.h],researchOnly:true as const,executionAuthorized:false as const},
   walkForwardCalibration:{policy:walkForward,policySha256:'pin',folds:walkForward.folds.map((fold,i)=>({fold,rows:[i===0?a.h:b.h]})),outerTestExcluded:true as const,researchOnly:true as const,executionAuthorized:false as const},
   crossFoldRobustness:{policy:crossFoldRobustness,policySha256:'pin',rows:[{...cell,...describeCrossFoldRobustness([{foldId:'f1',row:a.h},{foldId:'f2',row:b.h}],crossFoldRobustness)}],researchOnly:true as const,executionAuthorized:false as const},
   costStressValidation:{policy:costStress,policySha256:'pin',outerTest:[outer.c],innerFolds:[{foldId:'f1',rows:[a.c]},{foldId:'f2',rows:[b.c]}],researchOnly:true as const,executionAuthorized:false as const},
   pathStressValidation:{policy:pathStress,policySha256:'pin',outerTest:[outer.p],innerFolds:[{foldId:'f1',rows:[a.p]},{foldId:'f2',rows:[b.p]}],researchOnly:true as const,executionAuthorized:false as const}
  };
 }
 it('reports descriptive minima only and never authorizes promotion or execution',async()=>{
  const {describeCalibrationReadiness}=await import('../../server/engine/ema15m/phase79CalibrationReadiness.js');
  const r=describeCalibrationReadiness(await reports(140),calibrationReadiness);
  assert.equal(r.rows.length,8);assert.equal(r.cohortsMeetingDescriptiveMinima,1);assert.equal(r.rows[0].jointInnerFolds,2);
  assert.equal(r.rows[0].status,'DESCRIPTIVE_RESEARCH_MINIMA_MET');assert.equal(r.policyPromotionAuthorized,false);assert.equal(r.executionAuthorized,false);assert.equal(r.actualUntouchedOosVerified,false);
 });
 it('does not confuse path response coverage with positive stressed outcomes or change inner selection',async()=>{
  const {describeCalibrationReadiness}=await import('../../server/engine/ema15m/phase79CalibrationReadiness.js');
  const r=describeCalibrationReadiness(await reports(90),calibrationReadiness);
  assert.equal(r.rows[0].innerStatus,'DESCRIPTIVE_INNER_MINIMA_MET');assert.equal(r.rows[0].outerStatus,'OUTER_MINIMA_NOT_MET');
  assert.ok(r.rows[0].outerReasons.includes('OUTER_PATH_STRESS_NOT_POSITIVE_OR_INCOMPLETE'));assert.equal(r.rows[0].trainingCandidateId,'a');
 });
 it('does not combine different candidates or missing reports into joint passes',async()=>{
  const {describeCalibrationReadiness,validCalibrationReadinessPolicy}=await import('../../server/engine/ema15m/phase79CalibrationReadiness.js');
  const r=describeCalibrationReadiness(await reports(140,'b'),calibrationReadiness);
  assert.equal(r.rows[0].jointInnerFolds,1);assert.equal(r.rows[0].innerStatus,'INNER_MINIMA_NOT_MET');
  const missing=describeCalibrationReadiness({...await reports(140),costStressValidation:null},calibrationReadiness);
  assert.equal(missing.cohortsMeetingDescriptiveMinima,0);assert.equal(missing.rows[0].jointInnerFolds,0);
  assert.equal(validCalibrationReadinessPolicy({minimumJointInnerFolds:3},2),false);
 });
 it('integrates empty evidence across eight cohorts and requires all independently pinned prerequisites',()=>{
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)},costScenarios=[base,mild];
  const candidates=[{id:'a',armPoints:30,givebackPoints:20,targetPoints:60},{id:'b',armPoints:50,givebackPoints:20,targetPoints:100}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection:selection,expectedHorizonSelectionSha256:hashPhase79Object(selection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward),crossFoldRobustness,expectedCrossFoldRobustnessSha256:hashPhase79Object(crossFoldRobustness),costStress,expectedCostStressSha256:hashPhase79Object(costStress),pathStress,expectedPathStressSha256:hashPhase79Object(pathStress),calibrationReadiness,expectedCalibrationReadinessSha256:hashPhase79Object(calibrationReadiness)};
  const r=auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,grid);neverTrades(r);
  const x=r.fixedAlertComparison?.calibrationReadiness;assert.ok(x);assert.equal(x.rows.length,8);assert.equal(x.cohortsMeetingDescriptiveMinima,0);
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,{...grid,expectedCalibrationReadinessSha256:'0'.repeat(64)}).status,'INVALID_EVIDENCE');
  const {pathStress:ignored,expectedPathStressSha256:ignoredPin,...incomplete}=grid;
  assert.equal(auditPhase79OriginalPremiumPathCoverage(f.input,f.pins,split,incomplete).status,'INVALID_EVIDENCE');
 });
});


describe('frozen Phase79 research evidence export and replay',()=>{
 const rev='a'.repeat(40);
 const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
 const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
 const candidates=[{id:'a',armPoints:30,givebackPoints:20,targetPoints:60},{id:'b',armPoints:50,givebackPoints:20,targetPoints:100}];
 const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates)};
 it('exports deterministic aggregate evidence without private native quote or listing rows',async()=>{
  const {exportPhase79ResearchEvidence,verifyPhase79ResearchEvidence}=await import('../../server/engine/ema15m/phase79ResearchEvidenceExport.js');
  const f=fixture(),a=exportPhase79ResearchEvidence(f.input,f.pins,rev,split,grid),b=exportPhase79ResearchEvidence(f.input,f.pins,rev,split,grid);
  assert.ok(a.evidence);assert.deepEqual(a,b);assert.equal(a.evidence.manifest.nativeCsvSha256,f.pins.expectedNativeCsvSha256);
  assert.equal(a.evidence.manifest.fixedAlertRequestSha256,hashPhase79Object(grid));
  const json=JSON.stringify(a.evidence);assert.ok(!json.includes('OPT_20261120'));assert.ok(!json.includes('sourceRecordId'));assert.ok(!json.includes('originalNativeL1Csv'));
  const v=verifyPhase79ResearchEvidence(JSON.parse(json),a.evidence.envelopeSha256,rev,f.input,f.pins,split,grid);
  assert.equal(v.status,'DESCRIPTIVE_REPLAY_MATCH');assert.equal(v.sourceAuthenticated,false);assert.equal(v.executionAuthorized,false);assert.equal(v.engineRevisionIndependentlyVerified,false);
 });
 it('rejects tampered reports, self-rehashed envelopes and mismatched revision pins',async()=>{
  const {exportPhase79ResearchEvidence,verifyPhase79ResearchEvidence}=await import('../../server/engine/ema15m/phase79ResearchEvidenceExport.js');
  const f=fixture(),a=exportPhase79ResearchEvidence(f.input,f.pins,rev,split,grid);assert.ok(a.evidence);
  const tampered=structuredClone(a.evidence);tampered.report.originalDecisionDates++;
  assert.equal(verifyPhase79ResearchEvidence(tampered,a.evidence.envelopeSha256,rev,f.input,f.pins,split,grid).status,'ENVELOPE_INTEGRITY_MISMATCH');
  tampered.manifest.reportSha256=hashPhase79Object(tampered.report);tampered.envelopeSha256=hashPhase79Object({manifest:tampered.manifest,report:tampered.report});
  assert.equal(verifyPhase79ResearchEvidence(tampered,a.evidence.envelopeSha256,rev,f.input,f.pins,split,grid).status,'ENVELOPE_INTEGRITY_MISMATCH');
  assert.equal(verifyPhase79ResearchEvidence(tampered,tampered.envelopeSha256,rev,f.input,f.pins,split,grid).status,'REPLAY_MISMATCH');
  assert.equal(verifyPhase79ResearchEvidence(a.evidence,a.evidence.envelopeSha256,'b'.repeat(40),f.input,f.pins,split,grid).status,'ENVELOPE_INTEGRITY_MISMATCH');
 });
 it('rejects changed input bytes and detects valid but different policy or dataset pins',async()=>{
  const {exportPhase79ResearchEvidence,verifyPhase79ResearchEvidence}=await import('../../server/engine/ema15m/phase79ResearchEvidenceExport.js');
  const f=fixture(),a=exportPhase79ResearchEvidence(f.input,f.pins,rev,split,grid);assert.ok(a.evidence);
  const changed=fixture();changed.input.originalNativeL1Csv=Buffer.concat([changed.input.originalNativeL1Csv,Buffer.from('bad')]);
  assert.equal(verifyPhase79ResearchEvidence(a.evidence,a.evidence.envelopeSha256,rev,changed.input,changed.pins,split,grid).status,'REPLAY_INPUT_INVALID');
  const alternate={...grid,candidates:[{...candidates[0],targetPoints:65},candidates[1]]};
  alternate.expectedCandidatesSha256=hashPhase79Object(alternate.candidates);
  assert.equal(verifyPhase79ResearchEvidence(a.evidence,a.evidence.envelopeSha256,rev,f.input,f.pins,split,alternate).status,'REPLAY_MISMATCH');
  assert.equal(verifyPhase79ResearchEvidence(a.evidence,a.evidence.envelopeSha256,rev,f.input,f.pins,split).status,'REPLAY_MISMATCH');
 });
 it('fails closed on invalid revision or malformed evidence and never exports invalid inputs',async()=>{
  const {exportPhase79ResearchEvidence,verifyPhase79ResearchEvidence}=await import('../../server/engine/ema15m/phase79ResearchEvidenceExport.js');
  const f=fixture();assert.equal(exportPhase79ResearchEvidence(f.input,f.pins,'main').evidence,null);
  assert.equal(exportPhase79ResearchEvidence(f.input,{...f.pins,expectedNativeCsvSha256:'0'.repeat(64)},rev).evidence,null);
  assert.equal(verifyPhase79ResearchEvidence(null,'bad',rev,f.input,f.pins).status,'INVALID_EXTERNAL_PIN');
  assert.equal(verifyPhase79ResearchEvidence({},'0'.repeat(64),rev,f.input,f.pins).status,'ENVELOPE_INTEGRITY_MISMATCH');
 });
});


describe('browser-local historical evidence dashboard',()=>{
 const rev='a'.repeat(40),sha=async(v:unknown)=>hashPhase79Object(v);
 async function evidence(full=false){
  const {exportPhase79ResearchEvidence}=await import('../../server/engine/ema15m/phase79ResearchEvidenceExport.js');
  const f=fixture();
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const split={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'a',armPoints:30,givebackPoints:20,targetPoints:60},{id:'b',armPoints:50,givebackPoints:20,targetPoints:100}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const base={id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0},costScenarios=[base,{...base,id:'mild',roundTripFeesPaisePerLot:100}];
  const horizonSelection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:100};
  const walkForward={embargoCalendarDays:2,folds:[{id:'f1',trainStartDate:'2026-08-01',testStartDate:'2026-09-01',testEndDate:'2026-09-07',outcomeThroughDate:'2026-09-14'},{id:'f2',trainStartDate:'2026-09-01',testStartDate:'2026-10-01',testEndDate:'2026-10-07',outcomeThroughDate:'2026-10-14'}]};
  const crossFoldRobustness={minimumValidatedFolds:2,minimumPositiveFoldPercent:100,minimumSelectionConsistencyPercent:100,maximumNegativeFolds:0};
  const costStress={scenarioIds:['mild'],minimumPositiveScenarioPercent:100,maximumNegativeScenarios:0};
  const pathStress={scenarios:[{id:'price',bidHaircutBps:100,depthHaircutBps:0}],minimumResponseCoveragePercent:100};
  const calibrationReadiness={minimumJointInnerFolds:2};
  const grid={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection,expectedHorizonSelectionSha256:hashPhase79Object(horizonSelection),walkForward,expectedWalkForwardSha256:hashPhase79Object(walkForward),crossFoldRobustness,expectedCrossFoldRobustnessSha256:hashPhase79Object(crossFoldRobustness),costStress,expectedCostStressSha256:hashPhase79Object(costStress),pathStress,expectedPathStressSha256:hashPhase79Object(pathStress),calibrationReadiness,expectedCalibrationReadinessSha256:hashPhase79Object(calibrationReadiness)};
  const r=exportPhase79ResearchEvidence(f.input,f.pins,rev,full?split:undefined,full?grid:undefined);assert.ok(r.evidence);return r.evidence;
 }
 it('projects a genuine generated fixture envelope and retains exact local download bytes',async()=>{
  const {inspectResearchEvidence}=await import('../../lib/researchEvidenceDashboard.js');
  const e=await evidence(),raw=JSON.stringify(e,null,2);
  const r=await inspectResearchEvidence(raw,e.envelopeSha256,rev,sha);
  assert.equal(r.json,raw);assert.equal(r.datasetKind,'SYNTHETIC_FIXTURE');assert.equal(r.originalPairs,16);assert.equal(r.entryPairs,8);assert.equal(r.rows.length,0);
 });
 it('projects all eight calibration rows without suggesting missing evidence is ready',async()=>{
  const {inspectResearchEvidence}=await import('../../lib/researchEvidenceDashboard.js');
  const e=await evidence(true),r=await inspectResearchEvidence(JSON.stringify(e),e.envelopeSha256,rev,sha);
  assert.equal(r.rows.length,8);assert.equal(new Set(r.rows.map(a=>a.horizon+a.side)).size,8);
  assert.ok(r.rows.every(a=>a.status==='RESEARCH_MINIMA_NOT_MET'&&a.candidateId===null));
 });
 it('rejects pin mismatch, report tampering and rehashed unsafe claims',async()=>{
  const {inspectResearchEvidence}=await import('../../lib/researchEvidenceDashboard.js');
  const e=await evidence(),raw=JSON.stringify(e);
  await assert.rejects(inspectResearchEvidence(raw,'0'.repeat(64),rev,sha));
  await assert.rejects(inspectResearchEvidence(raw,e.envelopeSha256,'b'.repeat(40),sha));
  const changed=structuredClone(e);changed.report.originallyListedPairs++;
  await assert.rejects(inspectResearchEvidence(JSON.stringify(changed),e.envelopeSha256,rev,sha));
  const unsafe={...e.report,executionAuthorized:true};const manifest={...e.manifest,reportSha256:hashPhase79Object(unsafe)};
  const envelopeSha256=hashPhase79Object({manifest,report:unsafe});
  await assert.rejects(inspectResearchEvidence(JSON.stringify({manifest,report:unsafe,envelopeSha256}),envelopeSha256,rev,sha));
 });
 it('rejects oversized and malformed evidence and duplicate cohort rows',async()=>{
  const {inspectResearchEvidence,MAX_RESEARCH_EVIDENCE_BYTES}=await import('../../lib/researchEvidenceDashboard.js');
  const e=await evidence(true);
  await assert.rejects(inspectResearchEvidence(' '.repeat(MAX_RESEARCH_EVIDENCE_BYTES+1),e.envelopeSha256,rev,sha));
  await assert.rejects(inspectResearchEvidence('{',e.envelopeSha256,rev,sha));
  const rows=e.report.fixedAlertComparison!.calibrationReadiness!.rows;rows[1]=rows[0];
  e.manifest.reportSha256=hashPhase79Object(e.report);e.envelopeSha256=hashPhase79Object({manifest:e.manifest,report:e.report});
  await assert.rejects(inspectResearchEvidence(JSON.stringify(e),e.envelopeSha256,rev,sha));
 });
});


describe('private Phase79 dataset execution workflow',()=>{
 const rev='a'.repeat(40);
 function source(){
  const f=fixture(),{originalNativeL1Csv:csv,...input}=f.input;
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2026-11-20',embargoCalendarDays:0,outcomeThroughDate:'2027-01-15',minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const comparison={policy,expectedPolicySha256:hashPhase79Object(policy)};
  const candidates=[{id:'a',armPoints:30,givebackPoints:20,targetPoints:60},{id:'b',armPoints:50,givebackPoints:20,targetPoints:100}];
  const fixedAlerts={source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates)};
  const config={schemaVersion:'PHASE79_PRIVATE_RESEARCH_WORKFLOW_V1' as const,input,pins:f.pins,comparison,fixedAlerts};
  const bytes=Buffer.from(JSON.stringify(config));
  return {config,bytes,csv,pin:digest(bytes)};
 }
 it('executes a frozen local dataset and replays a dashboard-compatible aggregate export',async()=>{
  const {executePhase79DatasetWorkflow,replayPhase79DatasetWorkflow}=await import('../../server/engine/ema15m/phase79DatasetWorkflow.js');
  const {inspectResearchEvidence}=await import('../../lib/researchEvidenceDashboard.js');
  const f=source(),r=executePhase79DatasetWorkflow(f.bytes,f.csv,f.pin,rev);
  assert.equal(r.status,'EXPORTED_DESCRIPTIVE_EVIDENCE');assert.ok(r.evidence&&r.json);
  assert.equal(r.executionAuthorized,false);assert.ok(!r.json.includes('OPT_20261120'));
  const v=replayPhase79DatasetWorkflow(f.bytes,f.csv,f.pin,rev,Buffer.from(r.json),r.evidence.envelopeSha256);
  assert.equal(v.status,'DESCRIPTIVE_REPLAY_MATCH');assert.equal(v.exactReplayMatched,true);
  const view=await inspectResearchEvidence(r.json,r.evidence.envelopeSha256,rev,async x=>hashPhase79Object(x));
  assert.equal(view.originalPairs,16);assert.equal(view.entryPairs,8);
 });
 it('rejects changed CSV bytes, config whitespace without a new pin, and invalid revisions',async()=>{
  const {executePhase79DatasetWorkflow}=await import('../../server/engine/ema15m/phase79DatasetWorkflow.js');
  const f=source();
  for(const [config,csv,pin,revision] of [[f.bytes,Buffer.concat([f.csv,Buffer.from('x')]),f.pin,rev],[Buffer.concat([f.bytes,Buffer.from(' ')]),f.csv,f.pin,rev],[f.bytes,f.csv,f.pin,'main']] as const){
   const r=executePhase79DatasetWorkflow(config,csv,pin,revision);assert.equal(r.status,'CONFIG_OR_SOURCE_PIN_INVALID');assert.equal(r.evidence,null);assert.equal(r.json,null);
  }
 });
 it('rejects malformed metadata, embedded raw CSV, invalid UTF8 and invalid audit inputs',async()=>{
  const {executePhase79DatasetWorkflow}=await import('../../server/engine/ema15m/phase79DatasetWorkflow.js');
  const f=source();
  for(const bytes of [Buffer.from('{'),Buffer.from([0xff]),Buffer.from(JSON.stringify({...f.config,input:{...f.config.input,originalNativeL1Csv:'embedded'}})),Buffer.from(JSON.stringify({...f.config,fixedAlerts:null}))]){
   assert.equal(executePhase79DatasetWorkflow(bytes,f.csv,digest(bytes),rev).status,'CONFIG_OR_SOURCE_PIN_INVALID');
  }
  const invalid=Buffer.from(JSON.stringify({...f.config,pins:{...f.config.pins,expectedPolicySha256:'0'.repeat(64)}}));
  assert.equal(executePhase79DatasetWorkflow(invalid,f.csv,digest(invalid),rev).status,'INVALID_OR_INCOMPLETE_EVIDENCE');
 });
 it('detects separately repinned policy changes, malformed evidence, and oversized input',async()=>{
  const {executePhase79DatasetWorkflow,replayPhase79DatasetWorkflow,PHASE79_CONFIG_MAX_BYTES,PHASE79_EXPORT_MAX_BYTES}=await import('../../server/engine/ema15m/phase79DatasetWorkflow.js');
  const f=source(),r=executePhase79DatasetWorkflow(f.bytes,f.csv,f.pin,rev);assert.ok(r.evidence&&r.json);
  const candidates=[{...f.config.fixedAlerts.candidates[0],targetPoints:65},f.config.fixedAlerts.candidates[1]];
  const changed=Buffer.from(JSON.stringify({...f.config,fixedAlerts:{...f.config.fixedAlerts,candidates,expectedCandidatesSha256:hashPhase79Object(candidates)}}));
  assert.equal(replayPhase79DatasetWorkflow(changed,f.csv,digest(changed),rev,Buffer.from(r.json),r.evidence.envelopeSha256).status,'REPLAY_MISMATCH');
  for(const bytes of [Buffer.from('{'),Buffer.alloc(PHASE79_EXPORT_MAX_BYTES+1)])assert.equal(replayPhase79DatasetWorkflow(f.bytes,f.csv,f.pin,rev,bytes,r.evidence.envelopeSha256).status,'INVALID_EVIDENCE_FILE');
  assert.equal(executePhase79DatasetWorkflow(Buffer.alloc(PHASE79_CONFIG_MAX_BYTES+1),f.csv,f.pin,rev).status,'CONFIG_OR_SOURCE_PIN_INVALID');
 });
});


describe('separate later-dataset frozen holdout evaluation',()=>{
 const revision='a'.repeat(40);
 const shift=(s:string,n:number)=>s.replace(/\d{4}-\d{2}-\d{2}/g,d=>addDay(d,n));
 function dataset(days:number,lastBid:number){
  const f=fixture();
  for(const c of f.input.originalCatalog.decisions[1].originallyListedContracts){
   const close=f.rows.find(r=>r[2]===c.instrumentKey&&r[3].startsWith('2026-11-20T15:29'))!;
   close[1]='6';
   for(const [seq,minute,bid] of [[3,1,180],[4,2,220],[5,3,lastBid]]){
    const when=ist('2026-11-20',10,minute);
    f.rows.push(['REC-EXTRA-'+c.instrumentKey+'-'+seq,String(seq),c.instrumentKey,when,when,String(bid),String(bid+1),'100','100']);
   }
  }
  f.rebuild();f.repin();
  const {originalNativeL1Csv,...metadata}=f.input;
  const csv=Buffer.from(shift(Buffer.from(originalNativeL1Csv).toString('utf8'),days));
  const input=JSON.parse(shift(JSON.stringify(metadata),days)) as Omit<Phase79Input,'originalNativeL1Csv'>;
  const pins={...f.pins,expectedNativeCsvSha256:digest(csv),expectedOriginalCatalogSha256:hashPhase79Object(input.originalCatalog),expectedDeclaredSessionsSha256:hashPhase79Object(input.declaredSessions)};
  return {csv,config:{schemaVersion:'PHASE79_PRIVATE_RESEARCH_WORKFLOW_V1' as const,input,pins}};
 }
 async function setup(days=84,lastBid=90){
  const {executePhase79DatasetWorkflow}=await import('../../server/engine/ema15m/phase79DatasetWorkflow.js');
  const a=dataset(0,230),b=dataset(days,lastBid);
  const policy={source:'PREREGISTERED_CHRONOLOGICAL_QUOTE_COMPARISON' as const,testStartDate:'2027-01-16',outcomeThroughDate:'2027-01-16',embargoCalendarDays:0,minimumObservedPairs:1,minimumDistinctDecisionDates:1,minimumCoveragePercent:100};
  const candidates=[{id:'early',armPoints:30,givebackPoints:20,targetPoints:60},{id:'late',armPoints:50,givebackPoints:20,targetPoints:100}];
  const timing={minimumConfirmSeconds:60,maximumConfirmSeconds:180,minimumResponseSeconds:1,maximumResponseSeconds:120};
  const costScenarios=[{id:'base',entrySlippageBps:0,responseSlippageBps:0,roundTripFeesPaisePerLot:0}];
  const horizonSelection={costScenarioId:'base',minimumCommonPairs:1,minimumDistinctDates:1,minimumCommonCoveragePercent:100};
  const prior={...a.config,comparison:{policy,expectedPolicySha256:hashPhase79Object(policy)},fixedAlerts:{source:'PREREGISTERED_FIXED_ALERT_COMPARISON' as const,candidates,expectedCandidatesSha256:hashPhase79Object(candidates),timing,expectedTimingSha256:hashPhase79Object(timing),costScenarios,expectedCostScenariosSha256:hashPhase79Object(costScenarios),horizonSelection,expectedHorizonSelectionSha256:hashPhase79Object(horizonSelection)}};
  const priorBytes=Buffer.from(JSON.stringify(prior)),nextBytes=Buffer.from(JSON.stringify(b.config));
  const r=executePhase79DatasetWorkflow(priorBytes,a.csv,digest(priorBytes),revision);assert.ok(r.evidence);
  const plan={schemaVersion:'PHASE79_SEPARATE_HOLDOUT_V1' as const,calibrationConfigSha256:digest(priorBytes),calibrationEnvelopeSha256:r.evidence.envelopeSha256,holdoutConfigSha256:digest(nextBytes),declaredEngineRevision:revision,testStartDate:addDay('2026-11-19',days),outcomeThroughDate:addDay('2027-01-15',days),embargoCalendarDays:2};
  return {plan,priorBytes,nextBytes,priorCsv:a.csv,nextCsv:b.csv,priorReport:r.evidence.report,nextConfig:b.config};
 }
 it('uses the prior training-selected candidate even when the later dataset reverses candidate performance',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const f=await setup();const r=evaluatePhase79SeparateHoldout(f.plan,hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);
  assert.ok(f.priorReport.fixedAlertComparison?.horizonTrainingSelection?.rows.every(c=>c.selection.candidateId==='late'));
  assert.equal(r.status,'DESCRIPTIVE_SEPARATE_HOLDOUT_REPORTED');assert.ok(r.report);assert.equal(r.report.rows.length,8);
  assert.ok(r.report.rows.every(c=>c.frozenCandidateId==='late'&&c.status==='DESCRIPTIVE_NONPOSITIVE_HOLDOUT'));
  assert.equal(r.actualUntouchedOosVerified,false);assert.equal(r.holdoutReselectionAuthorized,false);assert.equal(r.executionAuthorized,false);
 });
 it('preserves positive modeled results without claiming genuine profitability',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const f=await setup(84,230),r=evaluatePhase79SeparateHoldout(f.plan,hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);
  assert.ok(r.report);assert.ok(r.report.rows.every(c=>c.status==='DESCRIPTIVE_POSITIVE_HOLDOUT'));assert.equal(r.actualProfitabilityProven,false);
 });
 it('rejects overlapping windows and changed external pins',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const f=await setup(28),run=(p:typeof f.plan,pin:string)=>evaluatePhase79SeparateHoldout(p,pin,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);
  assert.equal(run(f.plan,hashPhase79Object(f.plan)).status,'HOLDOUT_CHRONOLOGY_OR_EXPIRY_OVERLAP');
  assert.equal(run(f.plan,'0'.repeat(64)).status,'HOLDOUT_PLAN_PIN_INVALID');
  const bad={...f.plan,calibrationEnvelopeSha256:'0'.repeat(64)};
  assert.equal(run(bad,hashPhase79Object(bad)).status,'CALIBRATION_REPLAY_MISMATCH');
 });
 it('rejects holdout-side strategy requests and altered source bytes',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const f=await setup();
  const injected=Buffer.from(JSON.stringify({...f.nextConfig,comparison:{}}));
  const p={...f.plan,holdoutConfigSha256:digest(injected)};
  assert.equal(evaluatePhase79SeparateHoldout(p,hashPhase79Object(p),f.priorBytes,f.priorCsv,injected,f.nextCsv).status,'HOLDOUT_SOURCE_OR_POLICY_MISMATCH');
  assert.equal(evaluatePhase79SeparateHoldout(f.plan,hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,Buffer.concat([f.nextCsv,Buffer.from('x')])).status,'HOLDOUT_SOURCE_OR_POLICY_MISMATCH');
 });
 it('exports and verifies a frozen holdout envelope through the browser projection',async()=>{
  const {exportPhase79HoldoutEvidence,verifyPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const {inspectHoldoutEvidence}=await import('../../lib/holdoutEvidenceDashboard.js');
  const f=await setup(),plan=Buffer.from(JSON.stringify(f.plan)),pin=hashPhase79Object(f.plan);
  const args=[plan,pin,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv] as const;
  const r=exportPhase79HoldoutEvidence(...args);assert.equal(r.status,'EXPORTED_DESCRIPTIVE_HOLDOUT');assert.ok(r.evidence&&r.json);
  assert.deepEqual(exportPhase79HoldoutEvidence(...args),r);
  const v=verifyPhase79HoldoutEvidence(...args,Buffer.from(r.json),r.evidence.envelopeSha256);assert.equal(v.status,'DESCRIPTIVE_HOLDOUT_REPLAY_MATCH');assert.equal(v.exactReplayMatched,true);
  const view=await inspectHoldoutEvidence(r.json,r.evidence.envelopeSha256,revision,async x=>hashPhase79Object(x));
  assert.equal(view.rows.length,8);assert.ok(view.rows.every(c=>c.candidateId==='late'&&c.status==='DESCRIPTIVE_NONPOSITIVE_HOLDOUT'));assert.equal(view.json,r.json);
  assert.ok(!r.json.includes('OPT_20261120'));assert.equal(v.executionAuthorized,false);
 });
 it('rejects altered evidence and separately repinned forged outcomes on full replay',async()=>{
  const {exportPhase79HoldoutEvidence,verifyPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const f=await setup(),args=[Buffer.from(JSON.stringify(f.plan)),hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv] as const;
  const r=exportPhase79HoldoutEvidence(...args);assert.ok(r.evidence);
  const changed=structuredClone(r.evidence);changed.report.rows[0].originalPairs++;
  assert.equal(verifyPhase79HoldoutEvidence(...args,Buffer.from(JSON.stringify(changed)),r.evidence.envelopeSha256).status,'HOLDOUT_ENVELOPE_MISMATCH');
  changed.manifest.reportSha256=hashPhase79Object(changed.report);changed.envelopeSha256=hashPhase79Object({manifest:changed.manifest,report:changed.report});
  assert.equal(verifyPhase79HoldoutEvidence(...args,Buffer.from(JSON.stringify(changed)),changed.envelopeSha256).status,'HOLDOUT_REPLAY_MISMATCH');
 });
 it('rejects unsafe flags and duplicate rows in locally repinned holdout evidence',async()=>{
  const {exportPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const {inspectHoldoutEvidence}=await import('../../lib/holdoutEvidenceDashboard.js');
  const f=await setup(),r=exportPhase79HoldoutEvidence(Buffer.from(JSON.stringify(f.plan)),hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(r.evidence&&r.json);
  const hash=async(x:unknown)=>hashPhase79Object(x);
  await assert.rejects(inspectHoldoutEvidence(r.json,r.evidence.envelopeSha256,'b'.repeat(40),hash));
  const unsafe={...r.evidence.report,executionAuthorized:true},duplicate={...r.evidence.report,rows:[r.evidence.report.rows[0],...r.evidence.report.rows.slice(0,7)]};
  for(const report of [unsafe,duplicate]){
   const manifest={...r.evidence.manifest,reportSha256:hashPhase79Object(report)},envelopeSha256=hashPhase79Object({manifest,report});
   await assert.rejects(inspectHoldoutEvidence(JSON.stringify({manifest,report,envelopeSha256}),envelopeSha256,revision,hash));
  }
 });
 it('fails closed on oversized or malformed holdout plan files and invalid envelope pins',async()=>{
  const {exportPhase79HoldoutEvidence,verifyPhase79HoldoutEvidence,PHASE79_HOLDOUT_PLAN_MAX_BYTES}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const f=await setup(),args=[hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv] as const;
  for(const plan of [Buffer.from('{'),Buffer.alloc(PHASE79_HOLDOUT_PLAN_MAX_BYTES+1),Buffer.from([0xff])])assert.equal(exportPhase79HoldoutEvidence(plan,...args).evidence,null);
  assert.equal(verifyPhase79HoldoutEvidence(Buffer.from(JSON.stringify(f.plan)),...args,Buffer.from('{}'),'bad').status,'INVALID_EXTERNAL_PIN');
 });

 it('reviews linked replay evidence without allowing paper activation when calibration readiness is absent',async()=>{
  const {exportPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const {evaluatePhase79PaperEvidenceReview}=await import('../../server/engine/ema15m/phase79PaperEvidenceReview.js');
  const f=await setup(84,230),plan=Buffer.from(JSON.stringify(f.plan)),pin=hashPhase79Object(f.plan);
  const h=exportPhase79HoldoutEvidence(plan,pin,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(h.evidence);
  const p={minimumHoldoutPairs:1,minimumHoldoutDecisionDates:1};
  const r=evaluatePhase79PaperEvidenceReview(plan,pin,h.evidence.envelopeSha256,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv,p,hashPhase79Object(p));
  assert.equal(r.status,'DESCRIPTIVE_PAPER_EVIDENCE_REVIEW_REPORTED');assert.ok(r.report);assert.equal(r.report.rows.length,8);
  assert.equal(r.report.descriptiveMinimaMetCohorts,0);assert.equal(r.report.paperEligibleCohorts,0);
  assert.ok(r.report.rows.every(c=>c.reasons.includes('CALIBRATION_MINIMA_NOT_MET')&&c.paperEligible===false));
  assert.equal(r.paperOrderAuthorized,false);assert.equal(r.paperStrategyActivationAuthorized,false);assert.equal(r.liveExecutionAuthorized,false);
 });
 it('distinguishes synthetic descriptive passes from external review without promoting either',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const {describePaperEvidenceReview}=await import('../../server/engine/ema15m/phase79PaperEvidenceReview.js');
  const f=await setup(84,230),h=evaluatePhase79SeparateHoldout(f.plan,hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(h.report);
  const c=h.report.rows.map(r=>({horizon:r.horizon,side:r.side,trainingCandidateId:r.frozenCandidateId,status:'DESCRIPTIVE_RESEARCH_MINIMA_MET' as const}));
  const p={minimumHoldoutPairs:1,minimumHoldoutDecisionDates:1};
  // Isolated projection test: these are synthetic readiness rows, not an authenticated external dataset.
  for(const [kind,status] of [['SYNTHETIC_FIXTURE','SYNTHETIC_OR_UNKNOWN_NOT_ELIGIBLE'],['UNVERIFIED_EXTERNAL_SOURCE_CANDIDATE','EXTERNAL_REVIEW_REQUIRED']] as const){
   const r=describePaperEvidenceReview(c,h.report.rows,kind,p);
   assert.equal(r.descriptiveMinimaMetCohorts,8);assert.equal(r.paperEligibleCohorts,0);assert.ok(r.rows.every(x=>x.status===status&&x.paperEligible===false));
   assert.equal(r.actualUntouchedOosVerified,false);assert.equal(r.executionAuthorized,false);
  }
 });
 it('retains candidate mismatch, duplicate cohorts, negative outcomes and insufficient sample reasons',async()=>{
  const {evaluatePhase79SeparateHoldout}=await import('../../server/engine/ema15m/phase79SeparateHoldout.js');
  const {describePaperEvidenceReview}=await import('../../server/engine/ema15m/phase79PaperEvidenceReview.js');
  const f=await setup(),h=evaluatePhase79SeparateHoldout(f.plan,hashPhase79Object(f.plan),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(h.report);
  const c=h.report.rows.map(r=>({horizon:r.horizon,side:r.side,trainingCandidateId:'early',status:'DESCRIPTIVE_RESEARCH_MINIMA_MET' as const}));
  const r=describePaperEvidenceReview([...c,c[0]],h.report.rows,'SYNTHETIC_FIXTURE',{minimumHoldoutPairs:2,minimumHoldoutDecisionDates:2});
  assert.equal(r.descriptiveMinimaMetCohorts,0);assert.equal(r.paperEligibleCohorts,0);
  assert.ok(r.rows[0].reasons.includes('MISSING_OR_DUPLICATE_COHORT'));
  assert.ok(r.rows[1].reasons.includes('FROZEN_CANDIDATE_NOT_MATCHED'));
  assert.ok(r.rows[1].reasons.includes('HOLDOUT_NOT_POSITIVE_OR_INCOMPLETE'));
  assert.ok(r.rows[1].reasons.includes('HOLDOUT_SAMPLE_OR_OUTCOME_MINIMA_NOT_MET'));
 });
 it('rejects changed review thresholds, invalid minima and wrong holdout envelope pins',async()=>{
  const {exportPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const {evaluatePhase79PaperEvidenceReview}=await import('../../server/engine/ema15m/phase79PaperEvidenceReview.js');
  const f=await setup(),plan=Buffer.from(JSON.stringify(f.plan)),pin=hashPhase79Object(f.plan),p={minimumHoldoutPairs:1,minimumHoldoutDecisionDates:1};
  const h=exportPhase79HoldoutEvidence(plan,pin,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(h.evidence);
  const run=(envelope:string,policy:typeof p,reviewPin:string)=>evaluatePhase79PaperEvidenceReview(plan,pin,envelope,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv,policy,reviewPin);
  assert.equal(run(h.evidence.envelopeSha256,{...p,minimumHoldoutPairs:2},hashPhase79Object(p)).status,'REVIEW_PIN_INVALID');
  const bad={...p,minimumHoldoutPairs:0};assert.equal(run(h.evidence.envelopeSha256,bad,hashPhase79Object(bad)).status,'REVIEW_PIN_INVALID');
  assert.equal(run('0'.repeat(64),p,hashPhase79Object(p)).status,'HOLDOUT_REPLAY_OR_PIN_MISMATCH');
 });

 it('binds risk review to recomputed evidence and never activates a synthetic candidate',async()=>{
  const {exportPhase79HoldoutEvidence}=await import('../../server/engine/ema15m/phase79HoldoutEvidenceExport.js');
  const {evaluatePhase79PaperRiskReview}=await import('../../server/engine/ema15m/phase79PaperRiskReview.js');
  const f=await setup(84,230),plan=Buffer.from(JSON.stringify(f.plan)),pin=hashPhase79Object(f.plan);
  const h=exportPhase79HoldoutEvidence(plan,pin,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv);assert.ok(h.evidence);
  const p={minimumHoldoutPairs:1,minimumHoldoutDecisionDates:1};
  const args=[plan,pin,h.evidence.envelopeSha256,f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv,p,hashPhase79Object(p)] as const;
  const request={horizon:'1W' as const,side:'CE' as const,candidateId:'late',budget:{
   capitalPaise:5000000,reservedDebitPaise:0,horizonReservedDebitPaise:0,maximumTotalDebitPaise:4000000,maximumHorizonDebitPaise:2000000,maximumPositionDebitPaise:1000000,
   maximumStressLossPaise:1000000,reservedStressLossPaise:0,entryAskPaise:10000,referenceBidPaise:9000,lotSize:50,entryDepthUnits:100,exitDepthUnits:100,gapHaircutBps:1000,calendarGapDays:2,requestedLots:1}};
  // Prior fixture lacks consolidated calibration readiness, so a frozen risk request cannot establish eligibility.
  const result=evaluatePhase79PaperRiskReview(request,hashPhase79Object(request),...args);
  assert.equal(result.status,'FROZEN_CANDIDATE_MISMATCH');assert.equal(result.paperEligible,false);assert.equal(result.executionAuthorized,false);
  assert.equal(evaluatePhase79PaperRiskReview({...request,budget:{...request.budget,requestedLots:2}},hashPhase79Object(request),...args).status,'RISK_REQUEST_PIN_INVALID');
  assert.equal(evaluatePhase79PaperRiskReview(request,hashPhase79Object(request),plan,pin,'0'.repeat(64),f.priorBytes,f.priorCsv,f.nextBytes,f.nextCsv,p,hashPhase79Object(p)).status,'LINKED_EVIDENCE_REVIEW_UNAVAILABLE');
 });

});
