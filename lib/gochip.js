const crypto = require('node:crypto');
const eligible = o => require('./gochip-services').storedServicesMatch(o);
const active = o => ['submitting','submitted','uncertain','provider_update','manual_credit_review'].includes(o.gochip_state);
const validFileId = id => /^[a-zA-Z0-9_-]{1,128}$/.test(String(id ?? ''));
const validUuid = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
// Exact registered production Origin confirmed by Go Chiptuning support.
// Never derive from the request Host, a Vercel preview URL or localhost.
const PRODUCTION_DOMAIN='th-mapping.vercel.app';
const PRODUCTION_ORIGIN='https://'+PRODUCTION_DOMAIN;
const PRODUCTION_API='https://gochiptuningfiles.com';
const domain=()=>String(process.env.GOCHIP_DOMAIN||PRODUCTION_DOMAIN).trim().toLowerCase();
const keys=()=>[process.env.GCF_API_KEY,process.env.GOCHIP_API_KEY].map(x=>String(x||'').trim()).filter(Boolean);
const apiKey=()=>keys()[0]||'';
const origin=()=>PRODUCTION_ORIGIN;
function safeIdentifier(value,pattern,token) {
  if(typeof value!=='string'||!pattern.test(value))return null;
  const secrets=[...keys(),String(process.env.GOCHIP_WEBHOOK_SECRET||'').trim(),token].filter(Boolean);
  if(secrets.some(secret=>value.toLowerCase().includes(secret.toLowerCase()))||/gcf_(?:live|test|demo)_/i.test(value)||/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(value))return null;
  return value;
}
function safeErrorMessage(raw,token) {
  if(typeof raw!=='string')return null;
  let message=raw;
  for(const secret of [...keys(),String(process.env.GOCHIP_WEBHOOK_SECRET||'').trim(),token].filter(Boolean))message=message.replace(new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'),'[redacted]');
  return message.replace(/gcf_(?:live|test|demo)_[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+[^\s,;]+/gi,'Bearer [redacted]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[redacted]').slice(0,400);
}
function providerDiagnostic(e,path='session') {
  const out=[(path==='session'?'Supplier session rejected':path==='files'?'Supplier file submission rejected':path==='quote'?'Supplier credit quote rejected':'Supplier service options rejected')+(Number.isInteger(e?.status)?' (HTTP '+e.status+')':'')];
  if(e?.configurationHint)out.push(e.configurationHint);
  const code=e?.safeError?.error?.code;
  if(code&&code.length<=64)out.push('Provider code: '+code);
  if(e?.responseType)out.push('Response: '+e.responseType);
  if(e?.requestId)out.push('Request ID: '+e.requestId);
  if(e?.safeError)out.push('Redacted error excerpt: '+JSON.stringify(e.safeError));
  out.push('Endpoint: '+PRODUCTION_API+'/api/widget/v1/'+path,'Origin: '+PRODUCTION_ORIGIN);
  if(code==='ORIGIN_REQUIRED')out.push('Supplier reports missing Origin despite explicit backend header; share request ID with support');
  else if(code==='DOMAIN_MISMATCH')out.push('Verify the registered production hostname in the supplier account');
  else if(code==='ADDON_NOT_ACTIVE')out.push('This is not the prices endpoint; forward this request ID to Go Chiptuning support');
  else out.push('Verify key and active subscription with Go Chiptuning');
  return out.join(' · ');
}
const sessionDiagnostic=e=>providerDiagnostic(e,'session');
function url(path) {
  if(process.env.GOCHIP_API_URL&&process.env.GOCHIP_API_URL.trim()!==PRODUCTION_API) {
    const err=Error('Invalid provider host');err.configurationHint='Set GOCHIP_API_URL to the supplier-confirmed https://gochiptuningfiles.com';throw err;
  }
  return PRODUCTION_API+'/api/widget/v1/'+path;
}
async function rawRequest(path, body, token) {
  return fetch(url(path), {method: body === undefined ? 'GET' : 'POST', redirect:'error',
    signal:AbortSignal.timeout(path==='session'||path==='quote'||path.startsWith('order-options?')?10000:18000), headers:{'Content-Type':'application/json', Accept:'application/json', Origin:origin(), Referer:origin()+'/', ...(token ? {Authorization:'Bearer '+token} : {})},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})});
}
async function request(path,body,token) {
  const r = await rawRequest(path,body,token);
  if (!r.ok) {
    // The old OpenAPI describes an error.code / error.message envelope, but
    // does not enumerate credit errors. Never log provider response content.
    let body=null,json=false;try{body=await r.json();json=true;}catch{}
    const err=Error('Provider HTTP '+r.status);
    err.responseType=json?'JSON API response':'Non-JSON response';
    err.requestId=['x-request-id','x-correlation-id','cf-ray'].map(h=>safeIdentifier(r.headers.get(h),/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,token)).find(Boolean)||null;
    const details=body?.error&&typeof body.error==='object'?body.error:body;
    err.status=r.status;err.providerCode=typeof details?.code==='string'?details.code.toUpperCase():null;
    const safeCode=safeIdentifier(err.providerCode,/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,token);
    const safeMessage=safeErrorMessage(details?.message,token);
    if(safeCode||safeMessage)err.safeError={error:{...(safeCode&&safeCode.length<=64?{code:safeCode}:{}),...(safeMessage?{message:safeMessage}:{})}};
    err.structuredError=!!body?.error&&typeof body.error==='object'||typeof details?.code==='string'&&typeof details?.message==='string';
    err.explicitCreditMessage=typeof details?.message==='string'&&/^(?:insufficient (?:file )?credits(?: for (?:this|the) (?:request|order|file))?|not enough (?:file )?credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|you (?:do not have|don't have) enough credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|credit balance too low|no credits available)[.!]?$/i.test(details.message.trim());
    err.hasOrder=!!(body?.data?.orderId||body?.data?.fileId||body?.data?.files?.length||body?.orderId||body?.fileId||body?.files?.length);
    throw err;
  }
  return r.json();
}
async function session() {
  const configurationHint=keys().length===2&&keys()[0]!==keys()[1]?'GCF_API_KEY and GOCHIP_API_KEY differ; retain one active key or make both identical':!apiKey()?'Set GCF_API_KEY or the existing GOCHIP_API_KEY':domain()!==PRODUCTION_DOMAIN?'GOCHIP_DOMAIN must be th-mapping.vercel.app (hostname only) for this licensed production integration':null;
  if(configurationHint){const err=Error('Provider configuration mismatch');err.configurationHint=configurationHint;throw err;}
  // The published session schema requires only the key. Domain authorization
  // happens using the configured Origin and Referer headers, not the JSON body.
  const d=await request('session',{key:apiKey()});
  if(typeof d?.data?.token!=='string'||!d.data.token||d.data.demo){
    const err=Error('Invalid provider session');err.configurationHint=d?.data?.demo?'Demo session cannot submit file orders':'Missing session token in API response';throw err;
  }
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
module.exports={sessionDiagnostic,providerDiagnostic,eligible,active,validFileId,validUuid,request,session,download,readBytes,verify};
