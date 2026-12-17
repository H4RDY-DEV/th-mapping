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
  const label=path==='session'?'Supplier session':path==='files'?'Supplier file submission':path==='quote'?'Supplier credit quote':'Supplier service options';
  const out=[label+(e?.kind==='transport'?' request failed before HTTP response':e?.kind==='invalid_json'?' response could not be decoded':e?.kind==='redirect'?' redirect refused':e?.kind==='schema'?' response could not be validated':Number.isInteger(e?.status)?' rejected':' could not be verified')+(Number.isInteger(e?.status)?' (HTTP '+e.status+')':'')];
  if(e?.transportDetail)out.push(e.transportDetail);
  if(Number.isInteger(e?.elapsedMs))out.push('Elapsed: '+e.elapsedMs+' ms');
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
  else if(e?.kind==='transport')out.push('No HTTP status was received; check Vercel outbound connectivity and supplier availability');
  else if(e?.kind==='redirect')out.push('Redirect not followed; confirm the exact API URL with supplier support');
  else if(e?.kind==='invalid_json')out.push('Share HTTP status, response type and request ID with supplier support');
  else if(e?.kind==='schema')out.push('Confirm the response schema with supplier support');
  else if(e?.status===401||e?.status===403)out.push('Verify bearer authorization and supplier endpoint access');
  else if(e?.status===404)out.push('Verify the endpoint and catalogue engine ID');
  else if(e?.status===429)out.push('Supplier rate limit reached; wait before checking again');
  else if(Number.isInteger(e?.status)&&e.status>=500)out.push('Supplier server error; share request ID with support');
  else if(e?.status)out.push('Share the redacted diagnostic with supplier support');
  else if(!e?.configurationHint)out.push('No HTTP error details available; review backend response handling');
  return out.join(' · ');
}
const sessionDiagnostic=e=>providerDiagnostic(e,'session');
function url(path) {
  if(process.env.GOCHIP_API_URL&&process.env.GOCHIP_API_URL.trim()!==PRODUCTION_API) {
    const err=Error('Invalid provider host');err.configurationHint='Set GOCHIP_API_URL to the supplier-confirmed https://gochiptuningfiles.com';throw err;
  }
  return PRODUCTION_API+'/api/widget/v1/'+path;
}
const timeoutFor=path=>path==='session'||path==='quote'||path.startsWith('order-options?')?10000:18000;
// Structured runtime logs: never serialize request bodies, tokens, raw headers or ECU data.
function runtimeLog(event, fields) {
  console.log('[GCF] '+JSON.stringify({event,...fields}));
}
// Only known field names and types; never log arbitrary provider keys or values.
function responseShape(value) {
  const known=['data','token','accessToken','access_token','sessionToken','session_token','demo','success','ok','error','code','message','expiresAt','expiresIn','engineId','services','compatibleServices','incompatibleServices','compatibility'];
  const type=v=>v===null?'null':Array.isArray(v)?'array':typeof v;
  const describe=v=>v&&typeof v==='object'&&!Array.isArray(v)?{type:type(v),fieldCount:Object.keys(v).length,fields:Object.fromEntries(known.filter(k=>Object.hasOwn(v,k)).map(k=>[k,type(v[k])]))}:{type:type(v)};
  return {root:describe(value),data:describe(value?.data)};
}
// Bounded structural inspection of catalogue responses only. No scalar values.
function catalogueShape(value,token) {
  let budget=100;
  const walk=(v,depth)=>{
    const type=v===null?'null':Array.isArray(v)?'array':typeof v;
    if(--budget<0||depth>=6)return {type,truncated:true};
    if(Array.isArray(v))return {type,length:v.length,samples:v.slice(0,3).map(x=>walk(x,depth+1))};
    if(type!=='object'||v===null)return {type};
    const entries=Object.entries(v), fields=Object.create(null);let hidden=0;
    for(const [k,x] of entries.slice(0,30)){
      if(!safeIdentifier(k,/^[A-Za-z][A-Za-z0-9_ -]{0,47}$/,token)||/token|secret|password|authorization|credential|api.?key|email|phone|address|customer|vin|filename|binary/i.test(k)||/[A-Za-z0-9]{24,}/.test(k)){hidden++;continue;}
      fields[k]=walk(x,depth+1);
    }
    return {type,fieldCount:entries.length,fields,hidden,omitted:Math.max(0,entries.length-30)};
  };
  return walk(value,0);
}
function checkpointError(event,context,e) {
  const code=['MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND','ERR_REQUIRE_ESM','ERR_INVALID_ARG_TYPE'].includes(e?.code)?e.code:null;
  const errorType=['TypeError','ReferenceError','SyntaxError','RangeError','Error'].includes(e?.name)?e.name:'UnknownError';
  // Only local source locations, not arbitrary exception messages or stack text.
  const frames=String(e?.stack||'').split('\n').slice(1).map(line=>line.match(/(?:^|[\s/(])(gochip(?:-order-options|-submit|-quote)?\.js):(\d+):(\d+)\)?$/)).filter(Boolean).slice(0,6).map(m=>m[1]+':'+m[2]+':'+m[3]);
  runtimeLog(event,{...context,errorType,code,status:Number.isInteger(e?.status)?e.status:null,frames});
  return code||errorType;
}
function logEndpoint(path) {
  if (/^files\/[^/]+\/download$/.test(path)) return 'files/:id/download';
  if (/^files\/[^/]+$/.test(path)) return 'files/:id';
  const engine=/^order-options\?engineId=(\d{1,12})$/.exec(path);
  if(engine)return 'order-options?engineId='+engine[1];
  const base=path.split('?')[0];
  return ['session','quote','files','order-options'].includes(base)?base:'other';
}
async function rawRequest(path, body, token) {
  const traceId=crypto.randomUUID(), start=Date.now();
  const endpoint=logEndpoint(path), method=body===undefined?'GET':'POST';
  const context={traceId,endpoint:PRODUCTION_API+'/api/widget/v1/'+endpoint,method};
  runtimeLog('request',{...context,origin:origin(),referer:origin()+'/',authorizationPresent:!!token,apiKeyConfigured:!!apiKey(),timeoutMs:timeoutFor(path)});
  try {
    const response=await fetch(url(path), {method, redirect:'manual',
      signal:AbortSignal.timeout(timeoutFor(path)), headers:{'Content-Type':'application/json', Accept:'application/json', Origin:origin(), Referer:origin()+'/', ...(token ? {Authorization:'Bearer '+token} : {})},
      ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    const type=response.headers.get('content-type')||'';
    runtimeLog('http_response',{...context,status:response.status,ok:response.ok,elapsedMs:Date.now()-start,
      responseType:/html/i.test(type)?'HTML':/json/i.test(type)?'JSON':/text\//i.test(type)?'text':'unknown/binary',
      requestId:safeIdentifier(response.headers.get('x-request-id'),/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,token),
      correlationId:safeIdentifier(response.headers.get('x-correlation-id'),/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,token),
      cfRay:safeIdentifier(response.headers.get('cf-ray'),/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,token),
      cloudflare:/cloudflare/i.test(response.headers.get('server')||''),redirect:response.status>=300&&response.status<400});
    responseTraces.set(response,context);
    return response;
  } catch(cause) {
    const code=cause?.cause?.code??cause?.code;
    runtimeLog('request_failed',{...context,status:null,elapsedMs:Date.now()-start,
      reason:cause?.configurationHint?'configuration':cause?.name==='TimeoutError'||cause?.name==='AbortError'?'timeout_or_abort':'transport',
      networkCode:['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'].includes(code)?code:null});
    throw cause;
  }
}
const responseTraces=new WeakMap();
async function request(path,body,token) {
  const start=Date.now();
  let r;
  try{r=await rawRequest(path,body,token);}catch(cause){
    if(cause?.configurationHint)throw cause;
    const err=Error('Supplier transport failure');
    err.kind='transport';err.elapsedMs=Date.now()-start;
    const code=cause?.cause?.code??cause?.code;
    const safeCodes=new Set(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']);
    err.transportDetail=cause?.name==='TimeoutError'||cause?.name==='AbortError'?'Request timed out or was aborted (configured limit '+timeoutFor(path)/1000+' seconds)':safeCodes.has(code)?'Network error: '+code:'Network request failed (no HTTP response)';
    throw err;
  }
  const err=Error('Provider HTTP '+r.status);
  err.status=r.status;
  err.requestId=['x-request-id','x-correlation-id','cf-ray'].map(h=>safeIdentifier(r.headers.get(h),/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/,token)).find(Boolean)||null;
  const type=r.headers.get('content-type')||'';
  const format=/html/i.test(type)?'HTML':/json/i.test(type)?'JSON content type':/text\//i.test(type)?'text':'unknown/binary content type';
  if(r.status>=300&&r.status<400){
    err.kind='redirect';err.responseType=format;err.elapsedMs=Date.now()-start;
    await r.body?.cancel().catch(()=>{});throw err;
  }
  // Parse successes as well as errors here so malformed bodies retain HTTP
  // metadata. Never expose raw HTML or unredacted transport errors.
  let decoded=null,json=false,bodyReadFailed=false;
  try{decoded=await r.json();json=true;}catch(cause){bodyReadFailed=cause?.name!=='SyntaxError';}
  err.elapsedMs=Date.now()-start;
  err.responseType=json?'JSON API response':'Non-JSON response ('+format+')';
  runtimeLog('response_body',{...responseTraces.get(r),status:r.status,elapsedMs:err.elapsedMs,responseType:err.responseType,bodyReadFailed,providerCode:safeIdentifier((typeof (decoded?.error?.code??decoded?.code)==='string'?(decoded?.error?.code??decoded?.code).toUpperCase():null),/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,token)});
  if(bodyReadFailed)err.transportDetail='Response body could not be read completely';
  if(r.ok){
    if(json){if(path==='session'||path.startsWith('order-options?')||path==='quote')runtimeLog('response_schema',{...responseTraces.get(r),status:r.status,...responseShape(decoded),...(path.startsWith('order-options?')?{catalogue:catalogueShape(decoded,token)}:{})});return decoded;}
    err.kind='invalid_json';throw err;
  }
  {
    // Retain only structured, redacted supplier errors.
    const body=decoded;
    const details=body?.error&&typeof body.error==='object'?body.error:body;
    err.providerCode=typeof details?.code==='string'?details.code.toUpperCase():null;
    const safeCode=safeIdentifier(err.providerCode,/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,token);
    const safeMessage=safeErrorMessage(details?.message,token);
    if(safeCode||safeMessage)err.safeError={error:{...(safeCode&&safeCode.length<=64?{code:safeCode}:{}),...(safeMessage?{message:safeMessage}:{})}};
    err.structuredError=!!body?.error&&typeof body.error==='object'||typeof details?.code==='string'&&typeof details?.message==='string';
    err.explicitCreditMessage=typeof details?.message==='string'&&/^(?:insufficient (?:file )?credits(?: for (?:this|the) (?:request|order|file))?|not enough (?:file )?credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|you (?:do not have|don't have) enough credits(?: to (?:submit|process) (?:this|the) (?:request|file|order))?|credit balance too low|no credits available)[.!]?$/i.test(details.message.trim());
    err.hasOrder=!!(body?.data?.orderId||body?.data?.fileId||body?.data?.files?.length||body?.orderId||body?.fileId||body?.files?.length);
    throw err;
  }
}
async function session() {
  const configurationHint=keys().length===2&&keys()[0]!==keys()[1]?'GCF_API_KEY and GOCHIP_API_KEY differ; retain one active key or make both identical':!apiKey()?'Set GCF_API_KEY or the existing GOCHIP_API_KEY':domain()!==PRODUCTION_DOMAIN?'GOCHIP_DOMAIN must be th-mapping.vercel.app (hostname only) for this licensed production integration':null;
  if(configurationHint){const err=Error('Provider configuration mismatch');err.configurationHint=configurationHint;throw err;}
  // The published session schema requires only the key. Domain authorization
  // happens using the configured Origin and Referer headers, not the JSON body.
  const d=await request('session',{key:apiKey()});
  runtimeLog('session_validation',{tokenPresent:typeof d?.data?.token==='string'&&!!d.data.token,demo:!!d?.data?.demo,accepted:typeof d?.data?.token==='string'&&!!d.data.token&&!d.data.demo});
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
  runtimeLog('download_verified',{...responseTraces.get(r),status:r.status,bytes:bytes.length,integrityVerified:true});
  return {bytes,sha256};
}
function verify(raw,header,secret,now=Date.now()) {
  if(!secret)return false;
  const {t,v1}=Object.fromEntries(String(header||'').split(',').map(p=>p.trim().split('=')));
  if(!/^\d+$/.test(t||'')||! /^[a-f0-9]{64}$/i.test(v1||'')||Math.abs(now/1000-Number(t))>=300)return false;
  return crypto.timingSafeEqual(Buffer.from(v1,'hex'),crypto.createHmac('sha256',secret).update(t+'.').update(raw).digest());
}
module.exports={runtimeLog,checkpointError,responseShape,sessionDiagnostic,providerDiagnostic,eligible,active,validFileId,validUuid,request,session,download,readBytes,verify};
