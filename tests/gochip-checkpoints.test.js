const test=require('node:test');
const assert=require('node:assert/strict');
const gc=require('../lib/gochip');
test('session schema and validation logs do not expose token or unknown fields',async()=>{
 const oldFetch=global.fetch,oldLog=console.log,oldEnv={...process.env},logs=[];
 try{Object.assign(process.env,{GCF_API_KEY:'private-key',GOCHIP_API_KEY:'private-key',GOCHIP_DOMAIN:'th-mapping.vercel.app',GOCHIP_API_URL:'https://gochiptuningfiles.com'});console.log=x=>logs.push(x);global.fetch=async()=>Response.json({data:{token:'private-token',demo:false,'private-field':'private-value'}});assert.equal(await gc.session(),'private-token');const out=logs.join('\n');assert.match(out,/response_schema/);assert.match(out,/"accepted":true/);assert.doesNotMatch(out,/private-token|private-key|private-field|private-value/);}finally{global.fetch=oldFetch;console.log=oldLog;process.env=oldEnv;}
});
test('checkpoint reports missing module without raw error details',()=>{const old=console.log,logs=[];try{console.log=x=>logs.push(x);assert.equal(gc.checkpointError('order_options_exception',{checkpoint:'load_module'},Object.assign(Error('private path'),{code:'MODULE_NOT_FOUND'})),'MODULE_NOT_FOUND');assert.match(logs.join(''),/MODULE_NOT_FOUND/);assert.doesNotMatch(logs.join(''),/private path/);}finally{console.log=old;}});
