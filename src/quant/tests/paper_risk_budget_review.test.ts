import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {reviewPaperRiskBudget,type PaperRiskBudgetInput} from '../../lib/paperRiskBudgetReview.js';
const base:PaperRiskBudgetInput={capitalPaise:5000000,reservedDebitPaise:1000000,horizonReservedDebitPaise:500000,
 maximumTotalDebitPaise:4000000,maximumHorizonDebitPaise:2000000,maximumPositionDebitPaise:1000000,
 maximumStressLossPaise:1000000,reservedStressLossPaise:200000,entryAskPaise:10000,referenceBidPaise:9000,
 lotSize:50,entryDepthUnits:200,exitDepthUnits:150,gapHaircutBps:1000,calendarGapDays:2,requestedLots:2};
describe('hypothetical paper risk budgets',()=>{
 it('uses whole lots and floors each calendar-day haircut conservatively',()=>{
  const r=reviewPaperRiskBudget(base);assert.equal(r.status,'DESCRIPTIVE_RISK_BUDGET_WITHIN_LIMITS');assert.ok(r.sizing);
  assert.equal(r.sizing.stressedBidPaise,7290);assert.equal(r.sizing.debitPerLotPaise,500000);
  assert.equal(r.sizing.stressPerLotPaise,135500);assert.equal(r.sizing.maximumLots,2);assert.equal(r.sizing.maximumQuantity,100);
  assert.equal(r.sizing.requestedStressPaise,271000);assert.deepEqual(r.sizing.limitingFactors,['positionDebit']);
  assert.equal(r.paperOrderAuthorized,false);assert.equal(r.executionAuthorized,false);
 });
 it('limits by remaining horizon, liquidity and stress without rounding up',()=>{
  const r=reviewPaperRiskBudget({...base,horizonReservedDebitPaise:1000000,maximumHorizonDebitPaise:1500000,entryDepthUnits:99,exitDepthUnits:99,maximumStressLossPaise:335499});
  assert.ok(r.sizing);assert.equal(r.sizing.maximumLots,0);assert.equal(r.status,'RISK_BUDGET_LIMIT_EXCEEDED');assert.ok(r.reasons.includes('STRESS_LIMIT'));
  const d=reviewPaperRiskBudget({...base,entryDepthUnits:49});assert.equal(d.sizing?.maximumLots,0);assert.ok(d.reasons.includes('ENTRYDEPTH_LIMIT'));
 });
 it('blocks unknown stress exposure, invalid hierarchy and fractional units',()=>{
  for(const patch of [{reservedStressLossPaise:null},{horizonReservedDebitPaise:1000001},{maximumTotalDebitPaise:5000001},{requestedLots:1.5},{referenceBidPaise:10001},{calendarGapDays:0}]){
   const r=reviewPaperRiskBudget({...base,...patch});assert.equal(r.status,'RISK_EVIDENCE_UNAVAILABLE');assert.equal(r.sizing,null);
  }
 });
 it('blocks already breached budgets even with zero incremental stress and models full premium loss at 100% haircut',()=>{
  const over=reviewPaperRiskBudget({...base,referenceBidPaise:10000,gapHaircutBps:0,maximumStressLossPaise:100000});
  assert.equal(over.sizing?.maximumLots,0);assert.ok(over.reasons.includes('EXISTING_BUDGET_EXCEEDED'));
  const full=reviewPaperRiskBudget({...base,gapHaircutBps:10000});assert.equal(full.sizing?.stressedBidPaise,0);assert.equal(full.sizing?.stressPerLotPaise,500000);
  assert.equal(full.sizing?.maximumLots,1);assert.equal(full.accountExposureVerified,false);
 });
});
