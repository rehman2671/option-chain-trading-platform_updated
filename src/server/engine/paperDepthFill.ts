export type PaperBook={bid:number;ask:number;bid_qty:number;ask_qty:number};
export type PaperLeg={action:'BUY'|'SELL';quantity:number;entry:PaperBook;exit:PaperBook};
const price=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const units=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
export function simulateDepthRoundTrip(legs:PaperLeg[],slippageBps:number,feePaisePerFill:number){
 if(!Array.isArray(legs)||legs.length<1||legs.length>20||!units(slippageBps)||slippageBps>10000||!units(feePaisePerFill))return null;
 let buyPaise=0n,sellPaise=0n;
 const fill=(b:PaperBook,side:'BUY'|'SELL',qty:number):bigint|null=>{
  if(!b||!price(b.bid)||!price(b.ask)||b.ask<b.bid||!units(b.bid_qty)||!units(b.ask_qty)||
    (side==='BUY'?b.ask_qty:b.bid_qty)<qty)return null;
  const p=side==='BUY'?Math.ceil(b.ask*100*(1+slippageBps/10000)-1e-8):Math.floor(b.bid*100*(1-slippageBps/10000)+1e-8);
  if(!Number.isSafeInteger(p)||p<=0)return null;
  return BigInt(p)*BigInt(qty);
 };
 for(const l of legs){
  if(!l||!units(l.quantity)||l.quantity===0||!['BUY','SELL'].includes(l.action))return null;
  const entry=fill(l.entry,l.action,l.quantity),exit=fill(l.exit,l.action==='BUY'?'SELL':'BUY',l.quantity);
  if(entry===null||exit===null)return null;
  if(l.action==='BUY'){buyPaise+=entry;sellPaise+=exit;}else{sellPaise+=entry;buyPaise+=exit;}
 }
 const fees=BigInt(feePaisePerFill)*BigInt(legs.length*2),gross=sellPaise-buyPaise,net=gross-fees;
 if([buyPaise,sellPaise,fees,gross,net,buyPaise+sellPaise].some(x=>x>BigInt(Number.MAX_SAFE_INTEGER)||x< -BigInt(Number.MAX_SAFE_INTEGER)))return null;
 return {buyPaise:Number(buyPaise),sellPaise:Number(sellPaise),turnoverPaise:Number(buyPaise+sellPaise),
  grossPaise:Number(gross),feePaise:Number(fees),netPaise:Number(net),mode:'PAPER_SCENARIO_ONLY' as const,
  statutoryCostsVerified:false as const,brokerFillVerified:false as const,orderAuthorized:false as const};
}
