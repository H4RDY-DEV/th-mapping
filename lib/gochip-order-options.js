const gc=require('./gochip');
// Fail closed: only explicit compatibility evidence can approve a service.
function assess(response,engineId,wanted){
 const d=response?.data;
 const positive=new Set(),negative=new Set();
 const object=d&&typeof d==='object'&&!Array.isArray(d);
 const mismatch=object&&Object.hasOwn(d,'engineId')&&d.engineId!==engineId;
 const valid=object&&!mismatch&&response.success!==false&&d.success!==false&&!response.error&&!d.error;
 const keys=Array.isArray(wanted)?wanted:[];
 const mark=(key,value)=>{if(keys.includes(key)){if(value===true)positive.add(key);if(value===false)negative.add(key);}};
 if(valid&&Object.hasOwn(d,'rows')){
  // Observed live schema: data.rows. Do not fall back to legacy approvals.
  const rows=Array.isArray(d.rows)?d.rows:[];
  const byKey=new Map();
  const malformed=!Array.isArray(d.rows)||!Object.hasOwn(d,'engineId')||rows.some(r=>{
   if(!r||typeof r.key!=='string'||!r.key||byKey.has(r.key))return true;
   byKey.set(r.key,r);return false;
  });
  if(!malformed)for(const key of keys){
   const r=byKey.get(key);if(!r)continue;
   if(r.compatible===false||r.onRequest===true){negative.add(key);continue;}
   if(r.compatible!==true||r.onRequest!==false||!Array.isArray(r.requires)||!Array.isArray(r.conflicts)||![...r.requires,...r.conflicts].every(x=>typeof x==='string'&&x.length>0))continue;
   if(r.requires.some(x=>!keys.includes(x))||r.conflicts.some(x=>keys.includes(x)))negative.add(key);
   else positive.add(key);
  }
 }else if(valid){
  for(const [field,value] of [['compatibleServices',true],['incompatibleServices',false]])if(Array.isArray(d[field]))for(const key of d[field])mark(key,value);
  if(d.compatibility&&typeof d.compatibility==='object'&&!Array.isArray(d.compatibility))for(const key of keys)mark(key,d.compatibility[key]);
  if(Array.isArray(d.services))for(const item of d.services)if(item&&typeof item==='object')mark(item.key,item.compatible);
 }
 const blocked=keys.filter(k=>negative.has(k));
 const unknown=keys.filter(k=>!negative.has(k)&&!positive.has(k));
 const shape=!object?'missing data':mismatch?'engine mismatch':!valid?'error response':['rows','compatibleServices','incompatibleServices','compatibility','services'].filter(k=>Object.hasOwn(d,k)).join(', ')||'unrecognized data';
 return {ok:valid===true&&keys.length>0&&!blocked.length&&!unknown.length,blocked,unknown,shape};
}
async function check(engineId,token,wanted){
 if(!Number.isSafeInteger(engineId)||engineId<=0||typeof token!=='string'||!token||!Array.isArray(wanted)||!wanted.length)throw new TypeError('Invalid order options inputs');
 const result=assess(await gc.request('order-options?engineId='+engineId,undefined,token),engineId,wanted);
 const config=require('../gochip-options.json');
 const known=new Set([...config.stages,...Object.values(config.map)]);
 const safe=xs=>xs.filter(k=>known.has(k)&&!k.toLowerCase().includes(token.toLowerCase())&&![process.env.GCF_API_KEY,process.env.GOCHIP_API_KEY,process.env.GOCHIP_WEBHOOK_SECRET].filter(Boolean).some(s=>k.toLowerCase().includes(s.toLowerCase())));
 gc.runtimeLog('order_options_catalogue_validation',{engineId,shape:result.shape,ok:result.ok,selected:safe(wanted),blocked:safe(result.blocked),unknown:safe(result.unknown)});
 return result;
}
module.exports={assess,check};
