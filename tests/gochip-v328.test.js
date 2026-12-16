const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const gc=require('../lib/gochip');
const submit=require('../lib/gochip-submit');
const delivery=require('../lib/gochip-return');
const poll=require('../api/gochip/poll');
const id='11111111-1111-4111-8111-111111111111', dealer='22222222-2222-4222-8222-222222222222';
const bytes=Buffer.alloc(4096,7), sha=crypto.createHash('sha256').update(bytes).digest('hex');
const fixture=()=>({id,dealer,status:'pending',stage:'stage1',revision:0,details:{extras:[],validation:{size:4096,sha256:'a'.repeat(64)}},support_history:[],result_path:null,gochip_file_id:'1234',gochip_state:'submitted',gochip_status:'processing',gochip_credits_charged:1,gochip_delivery_state:'waiting'});
const service=require('../lib/gochip-services');
test('exact provider service keys; economy replaces Stage 1; unknown extras never sent',()=>{
 assert.deepEqual(submit.servicesFor(fixture()),['stage1']);
 assert.deepEqual(submit.servicesFor({...fixture(),stage:'stage2'}),['stage2']);
 assert.deepEqual(submit.servicesFor({...fixture(),details:{extras:['dpf','egr','adblue','popcorn','vmax']}}),['stage1','dpf_delete','egr_delete','adblue_delete','hardcut_popcorn','vmax_delete']);
 assert.deepEqual(submit.servicesFor({...fixture(),details:{extras:['economy','sport','flaps','startstop','cold']}}),['eco_tuning','sport_display','exhaust_flap','start_stop_off','cold_start_off']);
 assert.deepEqual(submit.servicesFor({...fixture(),details:{extras:['o2','gpf','pops','dtc','swirl','rpm']}}),['stage1','lambda_delete','gpf_delete','pops_bangs','dtc_off','swirl_flaps','rev_limit_up']);
 for(const x of ['launch','launch_control','hot','map','oil','limited','tcu_stage2','cvn'])assert.equal(submit.servicesFor({...fixture(),details:{extras:[x,'vmax']}}),null);
 assert.equal(submit.servicesFor({...fixture(),stage:'stage3'}),null);
 assert.equal(submit.servicesFor({...fixture(),details:{}}),null);
});
test('compatibility restrictions and declared use; never drop an incompatible extra',()=>{
 const withExtras=(extras,details={})=>({...fixture(),details:{extras,intendedUse:'motorsport',legalUseConfirmed:true,...details}});
 const diesel={fuel_type:'diesel',make_name:'Volkswagen',year_start:2015},petrol={...diesel,fuel_type:'petrol'};
 assert.deepEqual(service.route(withExtras(['dpf','egr','vmax']),diesel).services,['stage1','dpf_delete','egr_delete','vmax_delete']);
 assert.equal(service.route(withExtras(['dpf','pops']),diesel).services,undefined);
 assert.equal(service.route(withExtras(['dpf']),petrol).services,undefined);
 assert.equal(service.route(withExtras(['gpf']),diesel).services,undefined);
 assert.equal(service.route(withExtras(['vmax'],{legalUseConfirmed:false}),diesel).services,undefined);
 assert.equal(service.route(withExtras(['sport']),{...diesel,year_start:2011}).services,undefined);
 assert.deepEqual(service.route(withExtras(['sport']),diesel).services,['stage1','sport_display']);
 assert.equal(service.route(withExtras(['dtc']),diesel).services,undefined);
 assert.deepEqual(service.route(withExtras(['dtc'],{serviceNote:'Review P0420 for lawful off-road application'}),petrol).services,['stage1','dtc_off']);
});
test('credit rejection recognises explicit 4xx only; existing or ambiguous order is never treated as a definite refusal',()=>{
 const err={status:400,structuredError:true,providerCode:'INSUFFICIENT_CREDITS',hasOrder:false};
 assert.equal(submit.isCreditRejection(err),true);
 assert.equal(submit.isCreditRejection({...err,status:402,providerCode:null}),true);
 assert.equal(submit.isCreditRejection({...err,hasOrder:true}),false);
 assert.equal(submit.isCreditRejection({...err,status:503}),false);
 assert.equal(submit.isCreditRejection({...err,providerCode:'WIDGET_TOKEN_INVALID'}),false);
 assert.equal(submit.isCreditRejection({...err,structuredError:false}),false);
});
test('controller exact match normalises make, never trusts matched markers',()=>{
 assert.equal(submit.exactEcuMatch({status:'review',confidence:'signature match',controller:'MED9.1'},'Bosch MED9.1'),true);
 assert.equal(submit.exactEcuMatch({status:'review',confidence:'marker match',controller:'MED9.1'},'Bosch MED9.1'),false);
 assert.equal(submit.exactEcuMatch({status:'review',confidence:'signature match',controller:'MED9.1'},'Bosch MED9.1 / MED9.5.10'),false);
});
test('charge confirmation required, malformed IDs and multi-file orders rejected',()=>{
 const f={orderId:7,files:[{id:1234,status:'pending'}],creditsCharged:1};
 assert.equal(submit.accepted(f).gochip_state,'submitted');
 assert.equal(submit.accepted({...f,creditsCharged:2}).gochip_delivery_state,'review');
 assert.equal(submit.accepted({...f,creditsCharged:undefined}).gochip_delivery_state,'review');
 assert.equal(submit.accepted({...f,paid:false}).gochip_state,'manual_credit_review');
 assert.equal(submit.accepted({...f,paid:true,creditsCharged:0},true).gochip_charge_verified,true);
 assert.equal(submit.accepted({...f,paid:true,creditsCharged:0},false).gochip_charge_verified,false);
 assert.throws(()=>submit.accepted({...f,files:[{id:1},{id:2}]}));
 assert.throws(()=>submit.accepted({...f,files:[{id:'../original'}]}));
});
test('signed webhook HMAC, stale timestamp, modified body, cron secret',()=>{
 const t=Math.floor(Date.now()/1000),raw=Buffer.from('{"event":"file.status","file_id":"1234"}'),key='test-secret';
 const h='t='+t+',v1='+crypto.createHmac('sha256',key).update(t+'.').update(raw).digest('hex');
 assert.equal(gc.verify(raw,h,key),true);
 assert.equal(gc.verify(Buffer.from('modified'),h,key),false);
 assert.equal(gc.verify(raw,h,key,(t+301)*1000),false);
 assert.equal(poll.allowed('Bearer secret','secret'),false);
 assert.equal(poll.allowed('Bearer '+key.repeat(3),key.repeat(3)),true);
});
test('delivery preconditions and binary sanity checks',()=>{
 const f=fixture();assert.equal(delivery.canReturn(f),true);
 const withOptions={...f,details:{...f.details,extras:['egr','vmax']},gochip_services:['stage1','egr_delete','vmax_delete'],gochip_charge_verified:true};
 assert.equal(delivery.canReturn(withOptions),true);
 assert.equal(delivery.canReturn({...withOptions,gochip_services:['stage1']}),false);
 assert.equal(delivery.canReturn({...withOptions,gochip_credits_charged:0,gochip_trial:true}),true);
 assert.equal(delivery.canReturn({...withOptions,gochip_credits_charged:0,gochip_trial:false}),false);
 assert.equal(delivery.canReturn({...f,support_history:[{role:'dealer'}]}),false);
 assert.equal(delivery.canReturn({...f,gochip_credits_charged:null}),false);
 assert.equal(delivery.canReturn({...f,revision:1}),false);
 assert.equal(delivery.canReturn({...f,result_path:'existing'}),false);
 assert.doesNotThrow(()=>delivery.validateBinary(f,bytes,sha));
 assert.throws(()=>delivery.validateBinary(f,Buffer.alloc(4097,8),sha),/sizes differ/);
 assert.throws(()=>delivery.validateBinary({...f,details:{validation:{size:4096,sha256:sha}}},bytes,sha),/unchanged/);
});
function mock({status='done',header=sha,stored=bytes,order=fixture(),failFinish=false,downloadStatus=200}={}){
 let state=structuredClone(order),downloads=0,upload=0,returns=0,claims=0;
 const originalFetch=global.fetch;
 process.env.GOCHIP_API_KEY='fake-key';process.env.GOCHIP_DOMAIN='example.invalid';process.env.SUPABASE_URL='https://supabase.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake-storage-key';
 const json=o=>Response.json(o);
 global.fetch=async(url,options={})=>{
  const u=new URL(url),method=options.method||'GET',p=u.pathname;
  const body=options.body&&method!=='GET'&&typeof options.body==='string'?JSON.parse(options.body):null;
  if(u.hostname==='gochiptuningfiles.com'){
   if(p.endsWith('/session'))return json({data:{token:'fake-token',demo:false}});
   if(p.endsWith('/1234/download')){
    downloads++;assert.equal(options.headers.Authorization,'Bearer fake-token');
    return new Response(bytes,{status:downloadStatus,headers:{'X-Content-SHA256':header,'Content-Type':'application/octet-stream'}});
   }
   if(p.endsWith('/1234'))return json({data:{id:'1234',status}});
   assert.fail('Unexpected supplier request (no paid order in test)');
  }
  if(u.hostname!=='supabase.invalid')assert.fail('Unexpected external host');
  if(p.includes('/storage/v1/object/ecu-private/')){
   assert.equal(p,'/storage/v1/object/ecu-private/'+dealer+'/'+id+'/gochip-result.bin');
   if(method==='POST'){upload++;assert.equal(options.headers['x-upsert'],'false');assert.deepEqual(options.body,bytes);return json({ok:true});}
   return new Response(stored);
  }
  if(p.endsWith('/file_orders')&&method==='GET')return json([structuredClone(state)]);
  if(p.endsWith('/file_orders')&&method==='PATCH'){
   if(u.searchParams.has('gochip_delivery_state')&&u.searchParams.get('gochip_delivery_state')!=='eq.'+state.gochip_delivery_state)return new Response(null,{status:204});
   Object.assign(state,body);return new Response(null,{status:204});
  }
  if(p.endsWith('/rpc/gochip_claim_download')){
   if(state.gochip_delivery_state!=='waiting')return json(false);
   claims++;state.gochip_delivery_state='downloading';return json(true);
  }
  if(p.endsWith('/rpc/gochip_finish_download')){
   if(failFinish)return json(false);
   returns++;assert.equal(body.p_sha,sha);state.gochip_state='delivered';state.gochip_delivery_state='delivered';state.result_path=body.p_path;return json(true);
  }
  assert.fail('Unexpected request '+p);
 };
 return {restore:()=>{global.fetch=originalFetch},stats:()=>({state,downloads,upload,claims,returns})};
}
test('simulated end-to-end return is exactly once even with concurrent triggers',async()=>{
 const f=fixture(); const m=mock({order:{...f,details:{...f.details,extras:['vmax']},gochip_services:['stage1','vmax_delete'],gochip_trial:true,gochip_charge_verified:true,gochip_credits_charged:0}});
 try{
  const out=await Promise.all([delivery.syncOrder(id,{allowReturn:true}),delivery.syncOrder(id,{allowReturn:true})]);
  assert.equal(out.filter(x=>x.state==='delivered').length,1);
  assert.equal(m.stats().downloads,1);assert.equal(m.stats().upload,1);assert.equal(m.stats().returns,1);
  assert.equal(m.stats().state.gochip_state,'delivered');
 }finally{m.restore();}
});
test('disabled auto return, processing order, missing charge and revised request never download',async()=>{
 for(const opts of [{disabled:true},{status:'processing'},{order:{...fixture(),gochip_credits_charged:null}},{order:{...fixture(),support_history:[{role:'dealer'}]}}]){
  const m=mock(opts);
  try{await delivery.syncOrder(id,{allowReturn:!opts.disabled});assert.equal(m.stats().downloads,0);assert.equal(m.stats().returns,0);}finally{m.restore();}
 }
});
test('bad download hash, storage mismatch, failed final commit and HTTP errors hold for review',async()=>{
 for(const opts of [{header:'b'.repeat(64)},{stored:Buffer.alloc(4096,3)},{failFinish:true},{downloadStatus:429},{header:''}]){
  const m=mock(opts);
  try{
   const out=await delivery.syncOrder(id,{allowReturn:true});
   assert.equal(out.state,'review');assert.equal(m.stats().returns,0);
   assert.equal(m.stats().state.gochip_delivery_state,'review');
   await delivery.syncOrder(id,{allowReturn:true});
   assert.equal(m.stats().downloads,1);
  }finally{m.restore();}
 }
});

async function mockSubmit({extras=['dpf','egr'],control={funding_blocked:false,trial_order_id:null},response='accepted',trial=true,testDealer=dealer,claim='claimed',dryRun=false,sessionStatus=200,missingEligibility=false,priorClaim=false}={}){
 const originalFetch=global.fetch, originalEnv={...process.env};
 const orig=Buffer.alloc(8192,17);orig.write('MED9.1',128);
 const scan=require('../lib/ecu-check').inspect(orig);
 const d={id:9876,autoEligible:!missingEligibility,make_name:'Volkswagen',model_name:'Golf',name:'2.0 TDI',ecu_type:'Bosch MED9.1',fuel_type:'diesel',year_start:2015,stage1_hp:150,stage1_tq:350};
 const o={...fixture(),gochip_state:'manual',gochip_file_id:null,gochip_engine_id:priorClaim?9876:null,path:dealer+'/'+id+'/original.bin',details:{extras,providerEngineId:d.id,make:d.make_name,model:d.model_name,displayEngine:d.name,validation:scan,intendedUse:'motorsport',legalUseConfirmed:true,serviceNote:'Requested calibration for lawful closed-course use.'}};
 const patches=[],rpcCalls=[],payloads=[];
 Object.assign(process.env,{GOCHIP_ENABLED:'true',GOCHIP_AUTO_RETURN:'false',GOCHIP_TRIAL_MODE:String(trial),GOCHIP_TRIAL_DEALER_ID:testDealer,GOCHIP_API_KEY:'fake-key',GOCHIP_DOMAIN:'example.invalid',GOCHIP_API_URL:'https://gochiptuningfiles.com'});
 global.fetch=async(url,opt={})=>{
  const u=new URL(url);
  if(u.hostname==='supabase.invalid')return new Response(orig);
  assert.equal(u.hostname,'gochiptuningfiles.com');
  if(u.pathname.endsWith('/session'))return sessionStatus===200?Response.json({data:{token:'test-bearer'}}):Response.json({error:{code:'INVALID_KEY'}},{status:sessionStatus});
  if(u.pathname.endsWith('/files')){
   payloads.push(JSON.parse(opt.body));
   if(response==='credit')return Response.json({error:{code:'INSUFFICIENT_CREDITS',message:'Insufficient credits'}},{status:400});
   if(response==='uncertain')return Response.json({error:{code:'OTHER'}},{status:503});
   if(response==='unpaid')return Response.json({data:{orderId:'testOrder',paid:false,creditsCharged:0,files:[{id:'testFile',status:'queued'}]}});
   return Response.json({data:{orderId:'testOrder',paid:true,creditsCharged:trial?0:1,files:[{id:'testFile',status:'queued'}]}});
  }
  assert.fail('Unexpected request '+String(url));
 };
 const sb=async(path,method='GET',body)=>{
  if(method==='PATCH'){patches.push(body);return null;}
  if(path.includes('/gochip_control?'))return [control];
  if(path.includes('/th_catalogue?'))return [{data:d}];
  assert.fail('Unexpected db request');
 };
 const rpc=async(name,body)=>{rpcCalls.push({name,body});return name==='gochip_claim_v328'?claim:true;};
 try{const result=await submit({o,sb,rpc,dryRun,base:()=> 'https://supabase.invalid',key:()=> 'fake-key'});return {result,patches,rpcCalls,payloads,orig};}
 finally{global.fetch=originalFetch;for(const k of Object.keys(process.env))if(!(k in originalEnv))delete process.env[k];Object.assign(process.env,originalEnv);}
}
test('mock paid POST sends full services array, original raw base64, correct trial claim and notes',async()=>{
 const r=await mockSubmit();
 assert.equal(r.result,'submitted');assert.equal(r.payloads.length,1);const b=r.payloads[0];
 assert.equal(b.engineId,9876);assert.deepEqual(b.services,['stage1','dpf_delete','egr_delete']);assert.equal(b.fileB64,r.orig.toString('base64'));assert.equal(b.skipAutoReco,false);
 assert.match(b.note,/Intended use: motorsport/);
 assert.equal(r.rpcCalls[0].body.p_trial,true);
 assert.deepEqual(r.rpcCalls[0].body.p_services,b.services);
 assert.equal(r.patches.at(-1).gochip_charge_verified,true);
});
test('confirmed credit error atomically requests funding alert and engineer fallback; unpaid accepted order keeps IDs',async()=>{
 const r=await mockSubmit({response:'credit'});assert.equal(r.result,'manual-credit');
 assert.equal(r.payloads.length,1);assert.equal(r.rpcCalls.at(-1).name,'gochip_credit_failure_v328');assert.equal(r.rpcCalls.at(-1).body.p_order,null);
 const u=await mockSubmit({response:'unpaid'});assert.equal(u.result,'manual-credit-review');assert.equal(u.rpcCalls.at(-1).body.p_file,'testFile');
 const f=await mockSubmit({response:'uncertain'});assert.equal(f.result,'uncertain');assert.equal(f.payloads.length,1);assert.equal(f.patches.at(-1).gochip_state,'uncertain');
});
test('trial and funding preflight, SQL claim refusal, unknown option never call the paid endpoint',async()=>{
 for(const opts of [{control:{funding_blocked:true}},{control:{funding_blocked:false,trial_order_id:'already-used'}},{testDealer:'33333333-3333-4333-8333-333333333333'},{claim:'trial-used'},{claim:'credit-blocked'},{extras:['launch','dpf']}]){
  const r=await mockSubmit(opts);assert.equal(r.payloads.length,0);assert.notEqual(r.result,'submitted');
 }
});

test('dry run performs no paid POST, no reservation and no database writes',async()=>{
 const r=await mockSubmit({dryRun:true});
 assert.equal(r.result.ok,true);assert.deepEqual(r.result.services,['stage1','dpf_delete','egr_delete']);assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);assert.equal(r.patches.length,0);
});
test('diagnostics reveal session status, imported catalogue eligibility and prior claim',async()=>{
 const a=await mockSubmit({dryRun:true,sessionStatus:403});assert.equal(a.result.ok,false);assert.match(a.result.message,/HTTP 403/);
 const b=await mockSubmit({dryRun:true,missingEligibility:true});assert.match(b.result.message,/autoEligible/);
 const c=await mockSubmit({dryRun:true,priorClaim:true});assert.match(c.result.message,/unclaimed/);
 for(const r of [a,b,c]){assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);assert.equal(r.patches.length,0);}
 const d=await mockSubmit({priorClaim:true});assert.equal(d.result,'manual');assert.equal(d.payloads.length,0);
});
