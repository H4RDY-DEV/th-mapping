const gc=require('./gochip');
const crypto=require('node:crypto');
const {verifiedCharge}=require('./gochip-services');
const select='id,dealer,status,stage,revision,updated_at,returned_at,details,support_history,result_path,gochip_file_id,gochip_state,gochip_status,gochip_credits_charged,gochip_delivery_state,gochip_services,gochip_trial,gochip_charge_verified,gochip_review_required,gochip_sha256,gochip_delivery_error';
const enabled=()=>process.env.GOCHIP_AUTO_RETURN==='true';
const auth=()=>{const k=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!k)throw Error('Storage not configured');return {apikey:k,Authorization:'Bearer '+k};};
const dbBase=()=>process.env.SUPABASE_URL.replace(/\/+$/,'');
async function db(path,method='GET',body) {
  const r=await fetch(dbBase()+'/rest/v1/'+path,{method,headers:{...auth(),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Database request failed');
  if(method==='PATCH')return null;
  return r.json();
}
const rpc=(name,body)=>db('rpc/'+name,'POST',body);
const filter=o=>'file_orders?id=eq.'+o.id+'&gochip_file_id=eq.'+encodeURIComponent(o.gochip_file_id)+'&gochip_state=eq.submitted';
function hasDealerMessages(o){return !Array.isArray(o.support_history)||o.support_history.some(m=>m.role==='dealer');}
function canReturn(o){return o.gochip_review_required!==true&&gc.eligible(o)&&o.gochip_state==='submitted'&&verifiedCharge(o)&&o.gochip_delivery_state==='waiting'&&['pending','completed'].includes(o.status)&&!o.result_path&&o.revision===0&&!hasDealerMessages(o);}
async function putVerified(path,bytes,sha) {
  const url=dbBase()+'/storage/v1/object/ecu-private/'+path;
  const r=await fetch(url,{method:'POST',headers:{...auth(),'Content-Type':'application/octet-stream','x-upsert':'false'},body:bytes,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Private storage upload failed');
  // Read back directly from the private bucket; verify what the dealer will receive.
  const saved=await fetch(url,{headers:auth(),redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!saved.ok)throw Error('Could not verify stored binary');
  const b=await gc.readBytes(saved,16*1024*1024);
  if(b.length!==bytes.length||crypto.createHash('sha256').update(b).digest('hex')!==sha)throw Error('Stored binary hash mismatch');
}
function validateBinary(o,bytes,sha) {
  const original=o.details?.validation;
  if(!Number.isInteger(original?.size)||original.size!==bytes.length)throw Error('Original and returned file sizes differ or original size unknown');
  if(!/^[a-f0-9]{64}$/i.test(original.sha256||'')||original.sha256.toLowerCase()===sha)throw Error('Original hash unavailable or returned file is unchanged');
  if(bytes.every(x=>x===0)||bytes.every(x=>x===255)||/^(PK\x03\x04|%PDF|MZ|GIF8|\x89PNG)/.test(bytes.toString('latin1',0,8)))throw Error('Unexpected binary contents');
}
// Review files are staged outside the dealer's result path until approval.
const reviewPath=o=>'supplier-review/'+o.id+'/result.bin';
const finalPath=o=>o.dealer+'/'+o.id+'/gochip-result.bin';
const reviewReady=o=>o.gochip_review_required===true&&o.gochip_delivery_state==='review'&&/^[a-f0-9]{64}$/.test(o.gochip_sha256||'');
function reviewEligible(o){return gc.eligible(o)&&o.gochip_state==='submitted'&&verifiedCharge(o)&&['pending','completed'].includes(o.status)&&!o.result_path&&o.revision===0&&Array.isArray(o.support_history);}
async function transition(o,from,body){
 const q=filter(o)+'&gochip_review_required=eq.true&gochip_status=eq.done&gochip_delivery_state=eq.'+from+'&result_path=is.null&revision=eq.0&status=in.(pending,completed)&gochip_sha256='+ (o.gochip_sha256?'eq.'+o.gochip_sha256:'is.null');
 const guard=from==='review'&&!o.gochip_sha256?'&or=(gochip_delivery_error.is.null,gochip_delivery_error.not.like.Review%20download%20interrupted*)':'';
 const r=await fetch(dbBase()+'/rest/v1/'+q+guard,{method:'PATCH',headers:{...auth(),'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Review state update failed');return (await r.json()).length===1;
}
async function readReview(o){const r=await fetch(dbBase()+'/storage/v1/object/ecu-private/'+reviewPath(o),{headers:auth(),redirect:'error',signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Review file unavailable');const bytes=await gc.readBytes(r,16*1024*1024);const sha=crypto.createHash('sha256').update(bytes).digest('hex');if(sha!==o.gochip_sha256)throw Error('Review hash mismatch');validateBinary(o,bytes,sha);return bytes;}
async function stageReview(o,token){
 if(reviewReady(o))return {state:'review',status:'done',message:'Verified supplier file ready for engineer approval'};
 if(!reviewEligible(o)||o.gochip_delivery_state!=='review'||o.gochip_sha256||!gc.validUuid(o.dealer)){console.warn('[GCF DELIVERY] review blocked',o.id,{services:gc.eligible(o),charge:verifiedCharge(o),status:o.status,revision:o.revision,hasResult:!!o.result_path});return {state:'review',status:'done',message:'Manual reconciliation required'};}
 if(!await transition(o,'review',{gochip_delivery_state:'downloading',gochip_delivery_started_at:new Date().toISOString()}))return {state:'review',status:'done'};
 try{const {bytes,sha256}=await gc.download(o.gochip_file_id,token);validateBinary(o,bytes,sha256);await putVerified(reviewPath(o),bytes,sha256);if(!await transition(o,'downloading',{gochip_delivery_state:'review',gochip_sha256:sha256,gochip_delivery_error:'Verified supplier file staged; engineer approval required'}))throw Error('Review state changed');return {state:'review',status:'done',message:'Supplier file downloaded; engineer approval required'};}catch(e){console.error('[GOCHIP] review staging failed',o.id,e.message);await transition(o,'downloading',{gochip_delivery_state:'review',gochip_delivery_error:'Review download interrupted; reconcile manually'});return {state:'review',status:'done',message:'Review download interrupted; reconcile manually'};}
}
async function notifyReturned(o){try{const r=await fetch(dbBase()+'/auth/v1/admin/users/'+o.dealer,{headers:auth(),signal:AbortSignal.timeout(5000)});if(r.ok)await require('./conversation-email').notify({order:o,user:await r.json(),message:'Your tuned file is ready to download in the dealer portal.'});}catch(e){console.warn('[EMAIL] supplier_return_failed',o.id);}}
async function reviewAction(o,action){
 if(!reviewReady(o)||!reviewEligible(o)||o.gochip_status!=='done'||!gc.validUuid(o.dealer))throw Error('Review file not eligible');
 const bytes=await readReview(o);
 if(action==='download-review'){const r=await fetch(dbBase()+'/storage/v1/object/sign/ecu-private/'+reviewPath(o),{method:'POST',headers:{...auth(),'Content-Type':'application/json'},body:JSON.stringify({expiresIn:120}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Signing failed');const d=await r.json();const path=d.signedURL||d.signedUrl;if(typeof path!=='string'||!path.startsWith('/object/sign/'))throw Error('Invalid signed URL');return {url:dbBase()+'/storage/v1'+path};}
 if(!await transition(o,'review',{gochip_delivery_state:'downloading',gochip_delivery_started_at:new Date().toISOString()}))throw Error('Review already claimed');
 try{await putVerified(finalPath(o),bytes,o.gochip_sha256);const msg='Your requested file has been reviewed and is ready to download.';const now=new Date().toISOString();
 const q=filter(o)+'&gochip_review_required=eq.true&gochip_status=eq.done&gochip_delivery_state=eq.downloading&result_path=is.null&revision=eq.0&status=in.(pending,completed)&gochip_sha256=eq.'+o.gochip_sha256+'&gochip_charge_verified=eq.true&support_history=eq.'+encodeURIComponent(JSON.stringify(o.support_history));
 const r=await fetch(dbBase()+'/rest/v1/'+q,{method:'PATCH',headers:{...auth(),'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify({status:'completed',result_path:finalPath(o),return_note:msg,returned_at:now,updated_at:now,gochip_state:'delivered',gochip_delivery_state:'delivered',gochip_delivery_error:null,gochip_delivered_at:now,support_history:[...o.support_history,{role:'admin',message:msg,at:now,attachment:finalPath(o)}]}),signal:AbortSignal.timeout(10000)});if(!r.ok||(await r.json()).length!==1)throw Error('Final eligibility changed; reconcile private file before retrying');}catch(e){console.error('[GOCHIP] approval failed',o.id,e.message);throw e;}
 await notifyReturned(o);return {state:'delivered',message:'Approved file returned to dealer'};
}
async function syncOrder(id,{allowReturn=enabled(),allowReview=allowReturn}={}) {
  if(!gc.validUuid(id))throw Error('Invalid order ID');
  const [o]=await db('file_orders?id=eq.'+id+'&select='+select);
  if(!o||!gc.active(o)||!gc.validFileId(o.gochip_file_id))return {state:'not-eligible'};
  const token=await gc.session();
  const {data}=await gc.request('files/'+encodeURIComponent(o.gochip_file_id),undefined,token);
  if(typeof data?.status!=='string'||data.status.length>64||(data.id!=null&&String(data.id)!==o.gochip_file_id))throw Error('Unverified status response');
  // Timestamp and state update only for the same supplier file ID.
  await db('file_orders?id=eq.'+id+'&gochip_file_id=eq.'+encodeURIComponent(o.gochip_file_id)+'&gochip_state=in.(submitted,provider_update,uncertain,manual_credit_review)','PATCH',{gochip_status:data.status,gochip_last_polled_at:new Date().toISOString()});
  if(o.gochip_review_required===true&&data.status==='done'&&allowReview&&o.gochip_delivery_state==='review'&&!o.gochip_delivery_error?.startsWith('Review download interrupted'))return stageReview(o,token);
  if(o.gochip_review_required===true)return {state:'review',status:data.status,message:data.status==='done'?'Supplier file ready for engineer verification; no automatic download or return.':'Supplier engineer assessment in progress'};
  if(data.status!=='done'||!allowReturn)return {state:o.gochip_delivery_state,status:data.status};
  if(!canReturn(o)){
    if(o.gochip_state==='submitted'&&o.gochip_delivery_state==='waiting')await db(filter(o)+'&gochip_delivery_state=eq.waiting','PATCH',{gochip_delivery_state:'review',gochip_delivery_error:'Order not eligible for automatic return; check charge and request history.'});
    return {state:o.gochip_delivery_state==='downloading'?'downloading':'review',status:data.status};
  }
  const claimed=await rpc('gochip_claim_download',{p_id:id,p_file:o.gochip_file_id});
  if(claimed!==true)return {state:'already-claimed-or-review',status:data.status};
  try {
    if(!gc.validUuid(o.dealer))throw Error('Invalid dealer identity');
    const {bytes,sha256}=await gc.download(o.gochip_file_id,token);
    validateBinary(o,bytes,sha256);
    const path=o.dealer+'/'+id+'/gochip-result.bin';
    await putVerified(path,bytes,sha256);
    const finished=await rpc('gochip_finish_download',{p_id:id,p_file:o.gochip_file_id,p_path:path,p_sha:sha256});
    if(finished!==true)throw Error('Order changed during delivery; reconcile manually');
    await notifyReturned(o);
    return {state:'delivered',status:'done',sha256};
  } catch(e) {
    // No automatic second download: supplier may impose a download count.
    // An interrupted upload may leave a private, not dealer-visible object.
    const allowed=['Original and returned file sizes differ or original size unknown','Original hash unavailable or returned file is unchanged','Unexpected binary contents','Private storage upload failed','Could not verify stored binary','Stored binary hash mismatch','Order changed during delivery; reconcile manually','Missing/invalid supplier SHA-256','SHA-256 mismatch','Unexpected file type','File size outside limits','Empty or undersized binary'];
    const reason=allowed.includes(e.message)||/^Download HTTP \d{3}$/.test(e.message)?e.message:'Download/delivery interrupted; reconcile manually';
    await db(filter(o)+'&gochip_delivery_state=eq.downloading','PATCH',{gochip_delivery_state:'review',gochip_delivery_error:reason});
    return {state:'review',status:'done',message:reason};
  }
}
async function syncNext() {
  // Oldest *polled* first; bounded work per invocation; no paid order creation.
  const [o]=await db('file_orders?gochip_state=eq.submitted&or=(gochip_delivery_state.eq.waiting,and(gochip_review_required.eq.true,gochip_delivery_state.eq.review,gochip_sha256.is.null,or(gochip_delivery_error.is.null,gochip_delivery_error.not.like.Review%20download%20interrupted*)))&gochip_file_id=not.is.null&select=id&order=gochip_last_polled_at.asc.nullsfirst,created_at.asc&limit=1');
  if(!o)return {state:'idle'};
  // Timestamp failed polls as well so one unavailable order cannot starve the queue.
  await db('file_orders?id=eq.'+o.id+'&gochip_state=eq.submitted','PATCH',{gochip_last_polled_at:new Date().toISOString()});
  return syncOrder(o.id);
}
module.exports={enabled,db,rpc,syncOrder,syncNext,validateBinary,canReturn,reviewAction};
