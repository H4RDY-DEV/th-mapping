const crypto = require('node:crypto');
const eligible = o => require('./gochip-services').storedServicesMatch(o);
const active = o => ['submitting','submitted','uncertain','provider_update','manual_credit_review'].includes(o.gochip_state);
const validFileId = id => /^[a-zA-Z0-9_-]{1,128}$/.test(String(id ?? ''));
const validUuid = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const origin = () => 'https://' + process.env.GOCHIP_DOMAIN;
function url(path) {
  const base = process.env.GOCHIP_API_URL || 'https://gochiptuningfiles.com';
  if (!['https://gochiptuningfiles.com','https://gochiptuningfiles.nl'].includes(base)) throw Error('Invalid provider host');
  return base + '/api/widget/v1/' + path;
}
async function rawRequest(path, body, token) {
  return fetch(url(path), {method: body === undefined ? 'GET' : 'POST', redirect:'error',
    signal:AbortSignal.timeout(18000), headers:{'Content-Type':'application/json', Origin:origin(), Referer:origin()+'/', ...(token ? {Authorization:'Bearer '+token} : {})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})});
}
async function request(path,body,token) {
  const r = await rawRequest(path,body,token);
  if (!r.ok) {
    // The old OpenAPI describes an error.code / error.message envelope, but
    // does not enumerate credit errors. Never log provider response content.
    let body=null;try{body=await r.json();}catch{}
    const err=Error('Provider HTTP '+r.status);
    err.status=r.status;err.providerCode=typeof body?.error?.code==='string'?body.error.code.toUpperCase():null;
    err.structuredError=!!body?.error&&typeof body.error==='object';
    err.explicitCreditMessage=typeof body?.error?.message==='string'&&/^(?:insufficient (?:file )?credits(?: for (?:this|the) (?:request|order|file))?|not enough (?:file )?credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|you (?:do not have|don't have) enough credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|credit balance too low|no credits available)[.!]?$/i.test(body.error.message.trim());
    err.hasOrder=!!(body?.data?.orderId||body?.data?.fileId||body?.data?.files?.length||body?.orderId||body?.fileId||body?.files?.length);
    throw err;
  }
  return r.json();
}
async function session() {
  if (!process.env.GOCHIP_API_KEY || !/^[a-z0-9.-]+$/i.test(process.env.GOCHIP_DOMAIN || '')) throw Error('Provider configuration missing');
  const d = await request('session',{key:process.env.GOCHIP_API_KEY,domain:process.env.GOCHIP_DOMAIN});
  if (typeof d.data?.token !== 'string' || !d.data.token || d.data.demo) throw Error('Invalid provider session');
  return d.data.token;
}
// Limit actual streamed bytes, even when the Content-Length is absent or dishonest.
async function readBytes(r,max) {
  const length = r.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > max)) { await r.body?.cancel().catch(()=>{}); throw Error('File size outside limits'); }
  if (!r.body) throw Error('Empty file');
  const chunks=[]; let n=0;
  for await (const chunk of r.body) {
    n+=chunk.length;
    if (n>max) throw Error('File size outside limits');
    chunks.push(Buffer.from(chunk));
  }
  if (n<4096) throw Error('Empty or undersized binary');
  return Buffer.concat(chunks,n);
}
async function download(fileId,token) {
  if (!validFileId(fileId)) throw Error('Invalid supplier file ID');
  // Only the documented default tuned ECU slot, never original or TCU.
  const path='files/'+encodeURIComponent(fileId)+'/download';
  let r=await rawRequest(path,undefined,token);
  // Retry an expired bearer once; never retry an accepted binary download.
  if (r.status===401) {await r.body?.cancel().catch(()=>{});r=await rawRequest(path,undefined,await session());}
  if (!r.ok) throw Error('Download HTTP '+r.status);
  const expected=r.headers.get('x-content-sha256')?.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected||'')) { await r.body?.cancel().catch(()=>{}); throw Error('Missing/invalid supplier SHA-256'); }
  if (/json|text\/|html/i.test(r.headers.get('content-type')||'')) {await r.body?.cancel().catch(()=>{});throw Error('Unexpected file type');}
  const bytes=await readBytes(r,16*1024*1024);
  const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(sha256,'hex'))) throw Error('SHA-256 mismatch');
  return {bytes,sha256};
}
function verify(raw,header,secret,now=Date.now()) {
  if(!secret)return false;
  const {t,v1}=Object.fromEntries(String(header||'').split(',').map(p=>p.trim().split('=')));
  if(!/^\d+$/.test(t||'')||! /^[a-f0-9]{64}$/i.test(v1||'')||Math.abs(now/1000-Number(t))>=300)return false;
  return crypto.timingSafeEqual(Buffer.from(v1,'hex'),crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest());
}
module.exports={eligible,active,validFileId,validUuid,request,session,download,readBytes,verify};
