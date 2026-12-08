/** Counterfactual one-lot quote-cost sensitivity, NOT a fill or actual fee schedule.
 * Entry uses displayed ask; response uses displayed bid, so the spread is
 * already embedded. Additional slippage is an explicit independent assumption. */
export type QuoteCostScenario={id:string;entrySlippageBps:number;responseSlippageBps:number;roundTripFeesPaisePerLot:number};
export type QuoteCostCounts={originalPairs:number;missingAsk:number;noMatchedResponse:number;matchedPairs:number;positiveModeledPairs:number;zeroModeledPairs:number;negativeModeledPairs:number;grossPaise:bigint;modeledCostPaise:bigint;netPaise:bigint;worstNetPaise:bigint|null};
export const emptyQuoteCost=():QuoteCostCounts=>({originalPairs:0,missingAsk:0,noMatchedResponse:0,matchedPairs:0,positiveModeledPairs:0,zeroModeledPairs:0,negativeModeledPairs:0,grossPaise:0n,modeledCostPaise:0n,netPaise:0n,worstNetPaise:null});
export function recordQuoteCost(a:QuoteCostCounts,scenario:QuoteCostScenario,entryAsk:number|null,responseBid:number|null,lotSize:number){
 a.originalPairs++;
 if(entryAsk===null){a.missingAsk++;return;}
 if(responseBid===null){a.noMatchedResponse++;return;}
 // Round each side conservatively to paise before applying adverse slippage.
 const ask=BigInt(Math.ceil(entryAsk*100)),bid=BigInt(Math.max(0,Math.floor(responseBid*100))),lot=BigInt(lotSize);
 const buy=(ask*BigInt(10000+scenario.entrySlippageBps)+9999n)/10000n;
 const sell=bid*BigInt(10000-scenario.responseSlippageBps)/10000n;
 const gross=(bid-ask)*lot,cost=((buy-ask)+(bid-sell))*lot+BigInt(scenario.roundTripFeesPaisePerLot);
 const net=gross-cost;
 a.matchedPairs++;a.grossPaise+=gross;a.modeledCostPaise+=cost;a.netPaise+=net;
 if(net>0n)a.positiveModeledPairs++;else if(net<0n)a.negativeModeledPairs++;else a.zeroModeledPairs++;
 if(a.worstNetPaise===null||net<a.worstNetPaise)a.worstNetPaise=net;
}
export function summarizeQuoteCost(a:QuoteCostCounts){
 const {grossPaise,modeledCostPaise,netPaise,worstNetPaise,...counts}=a;
 // Exact integer aggregate strings prevent unsafe-number totals; mean is
 // descriptive only and limited to matched observations, not a strategy return.
 const mean=(v:bigint)=>a.matchedPairs?Number(v)/a.matchedPairs/100:null;
 return {...counts,grossPaise:a.matchedPairs?grossPaise.toString():null,modeledCostPaise:a.matchedPairs?modeledCostPaise.toString():null,
 netPaise:a.matchedPairs?netPaise.toString():null,worstNetPaise:worstNetPaise?.toString()??null,
 meanGrossINR:mean(grossPaise),meanModeledCostINR:mean(modeledCostPaise),meanNetINR:mean(netPaise),
 quoteSpreadAlreadyIncluded:true as const,actualChargesVerified:false as const,actualFillVerified:false as const,executionAuthorized:false as const};
}
