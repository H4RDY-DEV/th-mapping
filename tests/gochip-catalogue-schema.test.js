const test=require('node:test');
const assert=require('node:assert/strict');
const gc=require('../lib/gochip');
test('catalogue schema reveals nested unknown fields but no values or credential keys',async()=>{
 const oldFetch=global.fetch,oldLog=console.log,logs=[];
 try{console.log=x=>logs.push(x);global.fetch=async()=>Response.json({data:{engineId:416,options:{groups:[{label:'private-value',available:true,sessionToken:'private-token','private-token':'secret'}]}}});await gc.request('order-options?engineId=416',undefined,'private-token');const out=logs.join('\n');assert.match(out,/"options"/);assert.match(out,/"groups"/);assert.match(out,/"available"/);assert.doesNotMatch(out,/private-value|private-token|sessionToken/);}finally{global.fetch=oldFetch;console.log=oldLog;}
});
