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
export type PaperPremiumPolicy=Record<PremiumPolicyKey,number>&{source:typeof PAPER_PREMIUM_POLICY_SOURCE};
export function validPaperPremiumPolicy(value:unknown):value is PaperPremiumPolicy{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const p=value as Record<string,unknown>;
 if(Object.keys(p).length!==premiumPolicyFields.length+1||p.source!==PAPER_PREMIUM_POLICY_SOURCE)return false;
 if(!premiumPolicyFields.every(f=>{
  const n=p[f.key];
  return Object.hasOwn(p,f.key)&&typeof n==='number'&&Number.isFinite(n)&&n>=f.min&&n<=f.max&&(!f.integer||Number.isSafeInteger(n));
 }))return false;
 const k=p as PaperPremiumPolicy;
 return k.givebackAlertPremiumPoints<k.armGainPremiumPoints&&k.armGainPremiumPoints<k.targetAlertPremiumPoints;
}
/** Blank entries never become zero; no implicit defaults or auto calibration. */
export function parsePaperPremiumPolicyFields(values:Partial<Record<PremiumPolicyKey,string>>):PaperPremiumPolicy|null{
 const out:Record<string,unknown>={source:PAPER_PREMIUM_POLICY_SOURCE};
 for(const f of premiumPolicyFields){
  const s=values[f.key]?.trim();
  if(!s||s.length>24||!/^\d+(?:\.\d+)?$/.test(s))return null;
  out[f.key]=Number(s);
 }
 return validPaperPremiumPolicy(out)?out:null;
}
