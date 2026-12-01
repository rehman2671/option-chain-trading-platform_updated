import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectInterior15mGaps} from '../engine/historicalGapReview.js';
const bar=(timestamp:string)=>({timestamp,open:100,high:110,low:90,close:105,volume:0});
const first=bar('2026-11-26T03:45:00.000Z'),later=bar('2026-11-26T04:30:00.000Z');
test('interior slots counted only within same observed IST day; no full calendar assertion',()=>{
 const r=inspectInterior15mGaps([first,later,bar('2026-11-30T03:45:00.000Z'),bar('2026-11-30T04:00:00.000Z')]);
 assert.equal(r.status,'OBSERVED_GAPS');assert.equal(r.missingInteriorSlots,2);assert.deepEqual(r.gapDays,['2026-11-26']);
 assert.equal(r.coverageCertified,false);
});
test('overnight and weekend boundaries do not imply missing sessions',()=>{
 const r=inspectInterior15mGaps([first,bar('2026-11-30T03:45:00.000Z')]);
 assert.equal(r.status,'NO_INTERIOR_GAPS_OBSERVED');assert.equal(r.missingInteriorSlots,0);assert.equal(r.coverageCertified,false);
});
test('short, duplicate, reversed, unaligned and nonordinary-session observations remain unknown',()=>{
 for(const rows of [[],[first],[first,first],[later,first],[first,bar('2026-11-26T04:01:00.000Z')],
 [first,bar('2026-11-26T11:00:00.000Z')]])assert.equal(inspectInterior15mGaps(rows).status,'UNKNOWN');
});
