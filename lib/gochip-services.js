const config=require('../gochip-options.json');
const isGearbox=k=>config.gearbox.includes(k);
function validSelection(stage,xs){
 return (config.stages.includes(stage)||stage==='options')&&Array.isArray(xs)&&xs.length<=26&&new Set(xs).size===xs.length&&xs.every(x=>typeof x==='string'&&Object.hasOwn(config.map,x))&&xs.filter(isGearbox).length<=1&&(stage!=='options'||xs.length>0);
}
function selectedServices(o) {
 const xs=o?.details?.extras;
 // Preserve existing orders that used economy as a Stage 1 modifier.
 if(o?.stage==='stage1'&&Array.isArray(xs)&&xs.includes('economy')){
  const rest=xs.filter(x=>x!=='economy');if(xs.length!==rest.length+1||!validSelection('eco_tuning',rest))return null;
  return ['eco_tuning',...rest.map(x=>config.map[x])];
 }
 if(!validSelection(o?.stage,xs))return null;
 return [...(o.stage==='options'?[]:[o.stage]),...xs.map(x=>config.map[x])];
}
function acceptedTerms(d) {
 return (d?.termsVersion===config.termsVersion&&typeof d.termsAcceptedAt==='string'&&Number.isFinite(Date.parse(d.termsAcceptedAt)))||(d?.legalUseConfirmed===true&&config.legalUses.includes(d.intendedUse));
}
function priceFor(stage,xs,prices){
 if(!validSelection(stage,xs))throw Error('Invalid options');
 const values=[...(stage==='options'?[]:[prices[stage]]),...xs.map(x=>prices[x])];
 const quote=stage==='stage3'||values.some(v=>v===null||v===undefined);
 if(values.some(v=>v!=null&&(typeof v!=='number'||!Number.isSafeInteger(v*4)||v<0)))throw Error('Invalid pricing');
 return {quote,credits:quote?0:values.reduce((a,v)=>a+v,0)};
}
function route(o,catalogue) {
 const services=selectedServices(o);
 if(!services)return {reason:'Unsupported or custom service; engineer review required'};
 const xs=o.details.extras, fuel=String(catalogue?.fuel_type||'').toLowerCase(),make=String(catalogue?.make_name||'').toLowerCase().trim();
 if(o.stage==='stage3'||o.details.priceOnRequest===true)return {reason:'Quotation required before supplier submission'};
 if(xs.some(x=>config.dieselOnly.includes(x))&&fuel!=='diesel')return {reason:'Selected option requires a verified diesel vehicle'};
 if(xs.some(x=>config.petrolOnly.includes(x))&&fuel!=='petrol')return {reason:'Selected option requires a verified petrol vehicle'};
 if(xs.some(x=>config.restrictedUse.includes(x))&&!acceptedTerms(o.details))return {reason:'Restricted-service terms not accepted; engineer review required'};
 if(xs.includes('dtc')&&!/\b[PCBU][0-3][0-9A-F]{3}\b/i.test(o.details.serviceNote||''))return {reason:'Specific diagnostic fault code required for engineer assessment'};
 if(xs.includes('sport')&&(!['bmw','mercedes-benz','mercedes benz','volkswagen'].includes(make)||!Number.isInteger(catalogue.year_start)||catalogue.year_start<2012))return {reason:'Sport display vehicle compatibility not confirmed'};
 if(xs.some(x=>['boost_launch','rolling_antilag'].includes(x))&&(!['volkswagen','audi','seat','cupra','skoda','škoda'].includes(make)||!Number.isInteger(catalogue.year_start)||catalogue.year_start<2012||!/^2[.,]0\s.*(?:tsi|tfsi)/i.test(String(catalogue.name||''))))return {reason:'Supported 2012+ VAG 2.0 TSI/TFSI vehicle not confirmed'};
 // A single ECU read cannot safely serve as a TCU original. Local review until
 // separate TCU verification and download slot are implemented.
 if(xs.some(isGearbox)||o.details.fileType==='TCU')return {reason:'Gearbox service requires engineer verification of the correct original TCU read'};
 return {services};
}
function storedServicesMatch(o) {
 const s=selectedServices(o);
 if(!s||o.stage==='stage3'||o.details.priceOnRequest===true||o.details.fileType==='TCU'||o.details.extras.some(isGearbox))return false;
 if(o.gochip_services==null)return ['stage1','stage2'].includes(o.stage)&&o.details.extras.length===0;
 return Array.isArray(o.gochip_services)&&s.length===o.gochip_services.length&&s.every((key,i)=>key===o.gochip_services[i]);
}
function verifiedCharge(o) {
 if(o.gochip_services==null)return Number(o.gochip_credits_charged)===1;
 return o.gochip_charge_verified===true&&(Number(o.gochip_credits_charged)===1||(o.gochip_trial===true&&o.gochip_credits_charged!==null&&Number(o.gochip_credits_charged)===0));
}
module.exports={route,selectedServices,storedServicesMatch,verifiedCharge,config,validSelection,acceptedTerms,priceFor};
