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
 if(valid){
  for(const [field,value] of [['compatibleServices',true],['incompatibleServices',false]])if(Array.isArray(d[field]))for(const key of d[field])mark(key,value);
  if(d.compatibility&&typeof d.compatibility==='object'&&!Array.isArray(d.compatibility))for(const key of keys)mark(key,d.compatibility[key]);
  if(Array.isArray(d.services))for(const item of d.services)if(item&&typeof item==='object')mark(item.key,item.compatible);
 }
 const blocked=keys.filter(k=>negative.has(k));
 const unknown=keys.filter(k=>!negative.has(k)&&!positive.has(k));
 const shape=!object?'missing data':mismatch?'engine mismatch':!valid?'error response':['compatibleServices','incompatibleServices','compatibility','services'].filter(k=>Object.hasOwn(d,k)).join(', ')||'unrecognized data';
 return {ok:valid===true&&keys.length>0&&!blocked.length&&!unknown.length,blocked,unknown,shape};
}
async function check(engineId,token,wanted){
 if(!Number.isSafeInteger(engineId)||engineId<=0||typeof token!=='string'||!token||!Array.isArray(wanted)||!wanted.length)throw new TypeError('Invalid order options inputs');
 return assess(await gc.request('order-options?engineId='+engineId,undefined,token),engineId,wanted);
}
module.exports={assess,check};
