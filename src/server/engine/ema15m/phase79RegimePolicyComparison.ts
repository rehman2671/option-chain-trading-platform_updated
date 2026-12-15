import {emptyConfirmedCounts,recordConfirmed,summarizeConfirmed,type ConfirmedAlertResult} from './phase79FixedAlertReplay.js';

/** Frozen decision-time catalog labels, NOT independently reconstructed market regimes. */
export const CLAIMED_REGIMES=['TREND','RANGE','VOLATILE','MIXED','UNCLASSIFIED'] as const;
export type ClaimedRegime=typeof CLAIMED_REGIMES[number];
export type RegimePolicy={baselineCandidateId:string;byRegime:Record<ClaimedRegime,string|null>};
export function validRegimePolicy(p:RegimePolicy,ids:readonly string[]):boolean{
 if(!p||Object.keys(p).length!==2||!ids.includes(p.baselineCandidateId)||!p.byRegime||Object.keys(p.byRegime).length!==5)return false;
 return CLAIMED_REGIMES.every(r=>Object.hasOwn(p.byRegime,r)&&(r==='UNCLASSIFIED'?p.byRegime[r]===null:typeof p.byRegime[r]==='string'&&ids.includes(p.byRegime[r]!)));
}
export const emptyRegimeCohort=()=>({originalPairs:0,unclassifiedPairs:0,baseline:emptyConfirmedCounts(),mapped:emptyConfirmedCounts(),matchedBoth:0,matchedBaselineOnly:0,matchedMappedOnly:0,matchedNeither:0,matchedResponseDifferenceSum:0});
export type RegimeCohort=ReturnType<typeof emptyRegimeCohort>;
/** Compare both policies on exactly the same classified pairs. Missing asks are retained. */
export function recordRegimePair(a:RegimeCohort,classified:boolean,baseline:ConfirmedAlertResult|null,mapped:ConfirmedAlertResult|null){
 a.originalPairs++;
 if(!classified){a.unclassifiedPairs++;return;}
 recordConfirmed(a.baseline,baseline);recordConfirmed(a.mapped,mapped);
 const b=baseline?.responseStatus==='FIRST_BOOK_ELIGIBLE',m=mapped?.responseStatus==='FIRST_BOOK_ELIGIBLE';
 if(b&&m){a.matchedBoth++;a.matchedResponseDifferenceSum+=mapped!.responseGainPoints!-baseline!.responseGainPoints!;}
 else if(b)a.matchedBaselineOnly++;else if(m)a.matchedMappedOnly++;else a.matchedNeither++;
}
export function summarizeRegimeCohort(a:RegimeCohort){
 const {baseline,mapped,matchedResponseDifferenceSum,...counts}=a;
 return {...counts,classifiedPairs:a.originalPairs-a.unclassifiedPairs,baseline:summarizeConfirmed(baseline),mapped:summarizeConfirmed(mapped),
  meanPairedResponseGainDifferencePoints:a.matchedBoth?Number((matchedResponseDifferenceSum/a.matchedBoth).toFixed(4)):null,
  pairedDifferenceIsNotTradingReturn:true as const};
}
export const emptyRegimeCell=()=>({train:emptyRegimeCohort(),test:emptyRegimeCohort(),purgedOverlapPairs:0,outcomeAfterCutoffPairs:0});
export type RegimeCell=ReturnType<typeof emptyRegimeCell>;
export function summarizeRegimeCell(a:RegimeCell){
 return {train:summarizeRegimeCohort(a.train),test:summarizeRegimeCohort(a.test),purgedOverlapPairs:a.purgedOverlapPairs,outcomeAfterCutoffPairs:a.outcomeAfterCutoffPairs};
}
