const config=require('../gochip-options.json');
const supportedStage=o=>['stage1','stage2'].includes(o?.stage)&&Array.isArray(o.details?.extras);
function selectedServices(o) {
  if(!supportedStage(o))return null;
  const xs=o.details.extras;
  if(new Set(xs).size!==xs.length||xs.some(x=>typeof x!=='string'||!Object.hasOwn(config.map,x))||(xs.includes('economy')&&o.stage!=='stage1'))return null;
  const services=[xs.includes('economy')?'eco_tuning':o.stage,...xs.filter(x=>x!=='economy').map(x=>config.map[x])];
  return services.length<=30&&new Set(services).size===services.length?services:null;
}
function route(o,catalogue) {
  const services=selectedServices(o);
  if(!services)return {reason:'Unsupported or custom service; engineer review required'};
  const xs=o.details.extras, fuel=String(catalogue?.fuel_type||'').toLowerCase();
  if(xs.some(x=>config.dieselOnly.includes(x))&&fuel!=='diesel')return {reason:'Selected option requires a verified diesel vehicle'};
  if(xs.some(x=>config.petrolOnly.includes(x))&&fuel!=='petrol')return {reason:'Selected option requires a verified petrol vehicle'};
  if(xs.some(x=>config.restrictedUse.includes(x))&&(!config.legalUses.includes(o.details.intendedUse)||o.details.legalUseConfirmed!==true))return {reason:'Restricted-use declaration missing; engineer review required'};
  if(xs.includes('dtc')&&!/\b[PCBU][0-3][0-9A-F]{3}\b/i.test(o.details.serviceNote||''))return {reason:'Specific diagnostic fault code required for engineer assessment'};
  if(xs.includes('sport')){
    const make=String(catalogue?.make_name||'').toLowerCase().trim();
    if(!['bmw','mercedes-benz','mercedes benz','volkswagen'].includes(make)||!Number.isInteger(catalogue.year_start)||catalogue.year_start<2012)return {reason:'Sport display vehicle compatibility not confirmed'};
  }
  return {services,expectedCredits:1};
}
function storedServicesMatch(o) {
  const s=selectedServices(o);
  if(!s)return false;
  // Legacy 32.7 claims only allowed stage with no extras.
  if(o.gochip_services==null)return o.details.extras.length===0;
  return Array.isArray(o.gochip_services)&&s.length===o.gochip_services.length&&s.every((key,i)=>o.gochip_services[i]===key);
}
function verifiedCharge(o) {
  if(o.gochip_services==null)return Number(o.gochip_credits_charged)===1;
  return o.gochip_charge_verified===true&&(Number(o.gochip_credits_charged)===1||(o.gochip_trial===true&&o.gochip_credits_charged!==null&&Number(o.gochip_credits_charged)===0));
}
module.exports={route,selectedServices,storedServicesMatch,verifiedCharge,config};
