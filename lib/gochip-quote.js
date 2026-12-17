const gc=require('./gochip');
function parse(response){
 const d=response?.data;
 if(!d||typeof d.onRequest!=='boolean'||typeof d.greenEligible!=='boolean'||!['credits','greenCredits','redCredits'].every(k=>Number.isSafeInteger(d[k])&&d[k]>=0)||d.credits!==d.greenCredits+d.redCredits||(!d.greenEligible&&d.greenCredits>0)){const e=Error('Unrecognized supplier quote response');e.kind='schema';throw e;}
 return {credits:d.credits,greenCredits:d.greenCredits,redCredits:d.redCredits,greenEligible:d.greenEligible,onRequest:d.onRequest};
}
async function check(engineId,services,token){return parse(await gc.request('quote',{engineId,services},token));}
module.exports={parse,check};
