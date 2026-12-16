const gc=require('./gochip');
const crypto=require('node:crypto');
const {verifiedCharge}=require('./gochip-services');
const select='id,dealer,status,stage,revision,details,support_history,result_path,gochip_file_id,gochip_state,gochip_status,gochip_credits_charged,gochip_delivery_state,gochip_services,gochip_trial,gochip_charge_verified,gochip_review_required';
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
async function syncOrder(id,{allowReturn=enabled()}={}) {
  if(!gc.validUuid(id))throw Error('Invalid order ID');
  const [o]=await db('file_orders?id=eq.'+id+'&select='+select);
  if(!o||!gc.active(o)||!gc.validFileId(o.gochip_file_id))return {state:'not-eligible'};
  const token=await gc.session();
  const {data}=await gc.request('files/'+encodeURIComponent(o.gochip_file_id),undefined,token);
  if(typeof data?.status!=='string'||data.status.length>64||(data.id!=null&&String(data.id)!==o.gochip_file_id))throw Error('Unverified status response');
  // Timestamp and state update only for the same supplier file ID.
  await db('file_orders?id=eq.'+id+'&gochip_file_id=eq.'+encodeURIComponent(o.gochip_file_id)+'&gochip_state=in.(submitted,provider_update,uncertain,manual_credit_review)','PATCH',{gochip_status:data.status,gochip_last_polled_at:new Date().toISOString()});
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
  const [o]=await db('file_orders?gochip_state=eq.submitted&or=(gochip_delivery_state.eq.waiting,and(gochip_review_required.eq.true,gochip_delivery_state.eq.review,gochip_status.neq.done))&gochip_file_id=not.is.null&select=id&order=gochip_last_polled_at.asc.nullsfirst,created_at.asc&limit=1');
  if(!o)return {state:'idle'};
  // Timestamp failed polls as well so one unavailable order cannot starve the queue.
  await db('file_orders?id=eq.'+o.id+'&gochip_state=eq.submitted','PATCH',{gochip_last_polled_at:new Date().toISOString()});
  return syncOrder(o.id);
}
module.exports={enabled,db,rpc,syncOrder,syncNext,validateBinary,canReturn};
