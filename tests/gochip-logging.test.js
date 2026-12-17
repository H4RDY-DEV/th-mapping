const test=require('node:test');
const assert=require('node:assert/strict');
const gc=require('../lib/gochip');
test('logs HTTP status and Cloudflare ID without credentials or body',async()=>{
 const oldFetch=global.fetch,oldLog=console.log,logs=[];
 try {console.log=x=>logs.push(x);global.fetch=async()=>new Response('<html>secret-body</html>',{status:403,headers:{'content-type':'text/html','cf-ray':'abc123-LHR','server':'cloudflare'}});
 await assert.rejects(gc.request('order-options?engineId=416',undefined,'secret-token'));
 const out=logs.join('\n');assert.match(out,/"status":403/);assert.match(out,/abc123-LHR/);assert.match(out,/engineId=416/);assert.doesNotMatch(out,/secret-token|secret-body/);
 const events=logs.map(x=>JSON.parse(x.slice(6)));assert.equal(events[0].traceId,events[1].traceId);assert.equal(events[1].traceId,events[2].traceId);
 } finally {global.fetch=oldFetch;console.log=oldLog;}
});
test('logs transport failure without inventing HTTP status',async()=>{
 const oldFetch=global.fetch,oldLog=console.log,logs=[];
 try{console.log=x=>logs.push(x);global.fetch=async()=>{throw Object.assign(Error('private details'),{code:'ECONNRESET'});};await assert.rejects(gc.request('quote',{},'private-token'));const out=logs.join('\n');assert.match(out,/"status":null/);assert.match(out,/ECONNRESET/);assert.doesNotMatch(out,/private details|private-token/);}finally{global.fetch=oldFetch;console.log=oldLog;}
});
