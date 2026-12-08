const crypto=require('node:crypto');
const eligible=o=>['stage1','stage2'].includes(o.stage)&&Array.isArray(o.details?.extras)&&o.details.extras.length===0;
const active=o=>['submitting','submitted','uncertain','provider_update'].includes(o.gochip_state);
const origin=()=> 'https://'+process.env.GOCHIP_DOMAIN;
async function request(path,body,token){const base=process.env.GOCHIP_API_URL||'https://gochiptuningfiles.com';if(!['https://gochiptuningfiles.com','https://gochiptuningfiles.nl'].includes(base))throw Error('Invalid provider host');const r=await fetch(base+'/api/widget/v1/'+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',Origin:origin(),Referer:origin()+'/',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(!r.ok)throw Error('Provider HTTP '+r.status);return r.json();}
async function session(){const d=await request('session',{key:process.env.GOCHIP_API_KEY,domain:process.env.GOCHIP_DOMAIN});if(!d.data?.token||d.data.demo)throw Error('Invalid provider session');return d.data.token;}
function verify(raw,header,secret,now=Date.now()){if(!secret)return false;const {t,v1}=Object.fromEntries(String(header||'').split(',').map(p=>p.trim().split('=')));if(!/^\d+$/.test(t||'')||! /^[a-f0-9]{64}$/i.test(v1||'')||Math.abs(now/1000-Number(t))>=300)return false;return crypto.timingSafeEqual(Buffer.from(v1,'hex'),crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest());}
module.exports={eligible,active,request,session,verify};
