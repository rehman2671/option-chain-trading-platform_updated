/** Shared paper-policy input contract; no suggested trading parameters. */
export const PAPER_PREMIUM_POLICY_SOURCE='PREREGISTERED_PAPER_ALERT_POLICY_NOT_EXECUTABLE_STOP' as const;
export const premiumPolicyFields=[
 {key:'armGainPremiumPoints',label:'Arm gain (premium points)',min:0.01,max:100000,integer:false},
 {key:'givebackAlertPremiumPoints',label:'Giveback alert (premium points)',min:0.01,max:100000,integer:false},
 {key:'targetAlertPremiumPoints',label:'Target alert (premium points)',min:0.01,max:100000,integer:false},
 {key:'minimumConfirmGapSeconds',label:'Minimum confirmation gap (seconds)',min:1,max:86400,integer:true},
 {key:'minimumBidDepthLotsForIndicativeMark',label:'Minimum displayed bid depth (lots)',min:1,max:1000,integer:true},
 {key:'maximumQuoteAgeSeconds',label:'Maximum quote age (seconds)',min:1,max:86400,integer:true},
 {key:'maximumPaidDebitPlusFeesINR',label:'Maximum paid debit plus fees (INR)',min:1,max:1e10,integer:false},
 {key:'maximumIndicativeLossINR',label:'Maximum indicative loss (INR)',min:1,max:1e10,integer:false},
 {key:'expiryReviewCalendarDays',label:'Expiry review window (calendar days)',min:1,max:30,integer:true}
] as const;
export type PremiumPolicyKey=typeof premiumPolicyFields[number]['key'];
export const volatilityPolicyFields=[
 {key:'sampleChanges',label:'Consecutive bid changes',min:2,max:30,integer:true},
 {key:'multiplier',label:'Mean absolute change multiplier',min:0.1,max:10,integer:false},
 {key:'maximumGivebackPoints',label:'Maximum adaptive giveback (points)',min:0.01,max:100000,integer:false}
] as const;
export type VolatilityPolicyKey=typeof volatilityPolicyFields[number]['key'];
export type PaperVolatilityPolicy=Record<VolatilityPolicyKey,number>;
export type PaperPremiumPolicy=Record<PremiumPolicyKey,number>&{source:typeof PAPER_PREMIUM_POLICY_SOURCE;volatility?:PaperVolatilityPolicy};
export function validPaperVolatilityPolicy(value:unknown):value is PaperVolatilityPolicy{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const p=value as Record<string,unknown>;
 return Object.keys(p).length===volatilityPolicyFields.length&&volatilityPolicyFields.every(f=>{
  const n=p[f.key];
  return Object.hasOwn(p,f.key)&&typeof n==='number'&&Number.isFinite(n)&&n>=f.min&&n<=f.max&&(!f.integer||Number.isSafeInteger(n));
 });
}
export function validPaperPremiumPolicy(value:unknown):value is PaperPremiumPolicy{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const p=value as Record<string,unknown>;
 const adaptive=Object.hasOwn(p,'volatility');
 if(Object.keys(p).length!==premiumPolicyFields.length+1+(adaptive?1:0)||p.source!==PAPER_PREMIUM_POLICY_SOURCE||
  adaptive&&!validPaperVolatilityPolicy(p.volatility))return false;
 if(!premiumPolicyFields.every(f=>{
  const n=p[f.key];
  return Object.hasOwn(p,f.key)&&typeof n==='number'&&Number.isFinite(n)&&n>=f.min&&n<=f.max&&(!f.integer||Number.isSafeInteger(n));
 }))return false;
 const k=p as PaperPremiumPolicy;
 return k.givebackAlertPremiumPoints<k.armGainPremiumPoints&&k.armGainPremiumPoints<k.targetAlertPremiumPoints&&
  (!k.volatility||(k.volatility.maximumGivebackPoints>=k.givebackAlertPremiumPoints&&k.volatility.maximumGivebackPoints<k.armGainPremiumPoints));
}
/** Blank entries never become zero; no implicit defaults or auto calibration. */
export function parsePaperPremiumPolicyFields(values:Partial<Record<PremiumPolicyKey,string>>,volatility?:Partial<Record<VolatilityPolicyKey,string>>):PaperPremiumPolicy|null{
 const out:Record<string,unknown>={source:PAPER_PREMIUM_POLICY_SOURCE};
 for(const f of premiumPolicyFields){
  const s=values[f.key]?.trim();
  if(!s||s.length>24||!/^\d+(?:\.\d+)?$/.test(s))return null;
  out[f.key]=Number(s);
 }
 if(volatility!==undefined){
  const v:Record<string,number>={};
  for(const f of volatilityPolicyFields){
   const str=volatility[f.key]?.trim();
   if(!str||str.length>24||!/^\d+(?:\.\d+)?$/.test(str))return null;
   v[f.key]=Number(str);
  }
  out.volatility=v;
 }
 return validPaperPremiumPolicy(out)?out:null;
}
