/** Hypothetical long-option debit sizing only. Integer paise and whole lots.
 * All exposures and quote inputs are caller supplied, not account/broker evidence. */
export type PaperRiskBudgetInput={
 capitalPaise:number;reservedDebitPaise:number;horizonReservedDebitPaise:number;
 maximumTotalDebitPaise:number;maximumHorizonDebitPaise:number;maximumPositionDebitPaise:number;
 maximumStressLossPaise:number;reservedStressLossPaise:number|null;
 entryAskPaise:number;referenceBidPaise:number;lotSize:number;entryDepthUnits:number;exitDepthUnits:number;
 gapHaircutBps:number;calendarGapDays:number;requestedLots:number;
};
const natural=(n:unknown,max=1e12):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=max;
const positive=(n:unknown,max=1e12):n is number=>natural(n,max)&&n>0;
export function reviewPaperRiskBudget(i:PaperRiskBudgetInput){
 const flags={accountExposureVerified:false as const,quoteExecutable:false as const,calendarAuthenticated:false as const,paperOrderAuthorized:false as const,executionAuthorized:false as const};
 const invalid=(reason:string)=>({status:'RISK_EVIDENCE_UNAVAILABLE' as const,reasons:[reason],sizing:null,...flags});
 if(!i||!positive(i.capitalPaise)||!natural(i.reservedDebitPaise)||!natural(i.horizonReservedDebitPaise)||i.horizonReservedDebitPaise>i.reservedDebitPaise||
 !positive(i.maximumTotalDebitPaise)||!positive(i.maximumHorizonDebitPaise)||!positive(i.maximumPositionDebitPaise)||
 !positive(i.maximumStressLossPaise)||i.maximumTotalDebitPaise>i.capitalPaise||i.maximumHorizonDebitPaise>i.maximumTotalDebitPaise||i.maximumPositionDebitPaise>i.maximumHorizonDebitPaise||i.maximumStressLossPaise>i.capitalPaise||
 !positive(i.entryAskPaise,10000000)||!natural(i.referenceBidPaise,i.entryAskPaise)||!positive(i.lotSize,10000)||!natural(i.entryDepthUnits,1000000)||!natural(i.exitDepthUnits,1000000)||
 !natural(i.gapHaircutBps,10000)||!positive(i.calendarGapDays,80)||!positive(i.requestedLots,1000000)||i.requestedLots*i.lotSize>1000000)return invalid('INVALID_RISK_INPUT');
 if(!natural(i.reservedStressLossPaise)||i.reservedStressLossPaise>i.reservedDebitPaise)return invalid('EXISTING_STRESS_EXPOSURE_UNKNOWN_OR_INVALID');
 const zero=(v:bigint)=>v>0n?v:0n;
 const min=(...v:bigint[])=>v.reduce((a,b)=>a<b?a:b);
 const ask=BigInt(i.entryAskPaise),lot=BigInt(i.lotSize),debitPerLot=ask*lot;
 let stressedBid=BigInt(i.referenceBidPaise);
 for(let d=0;d<i.calendarGapDays;d++)stressedBid=stressedBid*BigInt(10000-i.gapHaircutBps)/10000n;
 const stressPerLot=(ask-stressedBid)*lot;
 const availableCapital=zero(BigInt(i.capitalPaise)-BigInt(i.reservedDebitPaise));
 const availableTotal=zero(BigInt(i.maximumTotalDebitPaise)-BigInt(i.reservedDebitPaise));
 const availableHorizon=zero(BigInt(i.maximumHorizonDebitPaise)-BigInt(i.horizonReservedDebitPaise));
 const availableStress=zero(BigInt(i.maximumStressLossPaise)-BigInt(i.reservedStressLossPaise));
 const unitLimit=1000000n/lot;
 const limits={capital:availableCapital/debitPerLot,totalDebit:availableTotal/debitPerLot,horizonDebit:availableHorizon/debitPerLot,positionDebit:BigInt(i.maximumPositionDebitPaise)/debitPerLot,
  stress:stressPerLot===0n?unitLimit:availableStress/stressPerLot,entryDepth:BigInt(i.entryDepthUnits)/lot,exitDepth:BigInt(i.exitDepthUnits)/lot,unitLimit};
 const existingExceeded=i.reservedDebitPaise>i.maximumTotalDebitPaise||i.horizonReservedDebitPaise>i.maximumHorizonDebitPaise||i.reservedStressLossPaise>i.maximumStressLossPaise;
 const maximumLots=existingExceeded?0n:min(...Object.values(limits)),requested=BigInt(i.requestedLots);
 const reasons=Object.entries(limits).filter(([,v])=>v<requested).map(([k])=>k.toUpperCase()+'_LIMIT');
 if(existingExceeded)reasons.push('EXISTING_BUDGET_EXCEEDED');
 return {status:reasons.length?'RISK_BUDGET_LIMIT_EXCEEDED' as const:'DESCRIPTIVE_RISK_BUDGET_WITHIN_LIMITS' as const,reasons,
  sizing:{maximumLots:Number(maximumLots),maximumQuantity:Number(maximumLots*lot),requestedLots:i.requestedLots,
   debitPerLotPaise:Number(debitPerLot),stressPerLotPaise:Number(stressPerLot),stressedBidPaise:Number(stressedBid),
   requestedDebitPaise:Number(requested*debitPerLot),requestedStressPaise:Number(requested*stressPerLot),
   limitingFactors:existingExceeded?['existingBudget']:Object.entries(limits).filter(([,v])=>v===maximumLots).map(([k])=>k)},...flags};
}
