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
 for(const x of ['launch','launch_control','hot','map','oil','limited','cvn'])assert.equal(submit.servicesFor({...fixture(),details:{extras:[x,'vmax']}}),null);
 assert.deepEqual(submit.servicesFor({...fixture(),stage:'stage3'}),['stage3']);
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
 process.env.GCF_API_KEY='fake-key';process.env.GOCHIP_API_KEY='fake-key';process.env.GOCHIP_DOMAIN='th-mapping.vercel.app';process.env.SUPABASE_URL='https://supabase.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake-storage-key';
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
   assert.ok([ '/storage/v1/object/ecu-private/'+dealer+'/'+id+'/gochip-result.bin','/storage/v1/object/ecu-private/supplier-review/'+id+'/result.bin'].includes(p));
   if(method==='POST'){upload++;assert.equal(options.headers['x-upsert'],'false');assert.deepEqual(options.body,bytes);return json({ok:true});}
   return new Response(stored);
  }
  if(p.endsWith('/file_orders')&&method==='GET')return json([structuredClone(state)]);
  if(p.endsWith('/file_orders')&&method==='PATCH'){
   if(u.searchParams.has('gochip_delivery_state')&&u.searchParams.get('gochip_delivery_state')!=='eq.'+state.gochip_delivery_state)return options.headers.Prefer?json([]):new Response(null,{status:204});
   Object.assign(state,body);return options.headers.Prefer?json([state]):new Response(null,{status:204});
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

async function mockSubmit({extras=['dpf','egr'],control={funding_blocked:false,trial_order_id:null},response='accepted',trial=true,testDealer=dealer,claim='claimed',supplierQuote={credits:1,greenEligible:false,greenCredits:0,redCredits:1,onRequest:false},quoteStatus=200,quoteError='INSUFFICIENT_CREDITS',stage='stage1',details={},dryRun=false,sessionStatus=200,sessionCode='INVALID_KEY',optionsStatus=200,optionsResponse=null,optionsErrorCode='DOMAIN_MISMATCH',optionsFailure=null,missingEligibility=false,priorClaim=false,catalogueEcu='Bosch MED9.1',signature='MED9.1',override=null,changed=false,invalid=false}={}){
 const originalFetch=global.fetch, originalEnv={...process.env};
 const orig=Buffer.alloc(8192,invalid?0:17);if(!invalid&&signature)orig.write(signature,128);
 const scan=require('../lib/ecu-check').inspect(orig);
 const d={id:9876,autoEligible:!missingEligibility,make_name:'Volkswagen',model_name:'Golf',name:'2.0 TDI',ecu_type:catalogueEcu,fuel_type:'diesel',year_start:2015,stage1_hp:150,stage1_tq:350};
 const o={...fixture(),stage,gochip_state:'manual',gochip_file_id:null,gochip_engine_id:priorClaim?9876:null,path:dealer+'/'+id+'/original.bin',details:{extras,providerEngineId:d.id,make:d.make_name,model:d.model_name,displayEngine:d.name,validation:changed?{...scan,sha256:'b'.repeat(64)}:scan,intendedUse:'motorsport',legalUseConfirmed:true,serviceNote:'Requested calibration for lawful closed-course use.',...details}};
 const patches=[],rpcCalls=[],payloads=[],requests=[];
 Object.assign(process.env,{GOCHIP_ENABLED:'true',GOCHIP_AUTO_RETURN:'false',GOCHIP_TRIAL_MODE:String(trial),GOCHIP_TRIAL_DEALER_ID:testDealer,GCF_API_KEY:'fake-key',GOCHIP_API_KEY:'fake-key',GOCHIP_DOMAIN:'th-mapping.vercel.app',GOCHIP_API_URL:'https://gochiptuningfiles.com'});
 global.fetch=async(url,opt={})=>{
  const u=new URL(url);
  if(u.hostname==='supabase.invalid')return new Response(orig);
  assert.equal(u.hostname,'gochiptuningfiles.com');
  requests.push(u.pathname);assert.equal(opt.headers.Origin,'https://th-mapping.vercel.app');
  if(u.pathname.endsWith('/session'))return sessionStatus===200?Response.json({data:{token:'test-bearer'}}):Response.json({error:{code:sessionCode}},{status:sessionStatus});
  if(u.pathname.endsWith('/order-options')){
   assert.equal(opt.method,'GET');assert.equal(opt.body,undefined);assert.equal(opt.headers.Authorization,'Bearer test-bearer');
   assert.equal(u.searchParams.get('engineId'),'9876');assert.equal(rpcCalls.length,0);
   if(optionsFailure==='timeout')throw new DOMException('test-bearer','TimeoutError');
   if(optionsFailure==='network')throw new TypeError('test-bearer',{cause:{code:'ECONNRESET'}});
   if(optionsFailure==='redirect'){assert.equal(opt.redirect,'manual');return new Response(null,{status:302,headers:{location:'https://invalid.example/test-bearer','cf-ray':'ray-123'}});}
   if(optionsFailure==='html')return new Response('<html>test-bearer</html>',{status:200,headers:{'content-type':'text/html','cf-ray':'ray-123'}});
   if(optionsFailure==='body')return new Response(new ReadableStream({start(c){c.error(new Error('test-bearer'));}}),{status:200,headers:{'content-type':'application/json','x-request-id':'body-123'}});

   return optionsStatus===200?Response.json(optionsResponse??{data:{engineId:9876,services:submit.servicesFor(o).map(key=>({key,compatible:true}))}}):Response.json({error:{code:optionsErrorCode,message:'Service options rejected'}},{status:optionsStatus,headers:{'x-request-id':'opts-request-123'}});
  }
  if(u.pathname.endsWith('/quote')){assert.equal(opt.method,'POST');assert.equal(opt.headers.Authorization,'Bearer test-bearer');assert.deepEqual(JSON.parse(opt.body),{engineId:9876,services:submit.servicesFor(o)});assert.equal(rpcCalls.length,0);return quoteStatus===200?Response.json({data:supplierQuote}):Response.json({error:{code:quoteError,message:'Insufficient credits'}},{status:quoteStatus});}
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
  if(path.includes('/th_catalogue_ecu_overrides?'))return override?[override]:[];
  assert.fail('Unexpected db request');
 };
 const rpc=async(name,body)=>{rpcCalls.push({name,body});return name==='gochip_claim_v3285'?claim:true;};
 try{const result=await submit({o,sb,rpc,dryRun,base:()=> 'https://supabase.invalid',key:()=> 'fake-key'});return {result,patches,rpcCalls,payloads,requests,orig};}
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

test('C46 catalogue / CP14 signature sends all selected services for supplier engineer assessment',async()=>{
 const opts={catalogueEcu:'Bosch EDC17C46',signature:'EDC17CP14',extras:['dpf','popcorn','vmax']};
 const dry=await mockSubmit({...opts,dryRun:true});
 assert.equal(dry.result.ok,true);assert.equal(dry.result.skipAutoReco,true);assert.equal(dry.result.detectedEcu,'EDC17CP14');assert.equal(dry.payloads.length,0);assert.equal(dry.rpcCalls.length,0);assert.equal(dry.patches.length,0);
 const r=await mockSubmit(opts);
 assert.equal(r.result,'supplier-review');assert.equal(r.payloads.length,1);
 assert.deepEqual(r.payloads[0].services,['stage1','dpf_delete','hardcut_popcorn','vmax_delete']);
 assert.equal(r.payloads[0].skipAutoReco,true);assert.match(r.payloads[0].note,/EDC17C46/);assert.match(r.payloads[0].note,/EDC17CP14/);
 assert.equal(r.rpcCalls[0].name,'gochip_claim_v3285');assert.equal(r.rpcCalls[0].body.p_review,true);
 assert.equal(r.patches.at(-1).gochip_state,'submitted');assert.equal(r.patches.at(-1).gochip_delivery_state,'review');
});
test('local correction never enables automatic matching against conflicting supplier catalogue',async()=>{
 const r=await mockSubmit({catalogueEcu:'Bosch EDC17C46',signature:'EDC17CP14',override:{source_ecu:'Bosch EDC17C46',corrected_ecu:'Bosch EDC17CP14'}});
 assert.equal(r.payloads[0].skipAutoReco,true);
 const c=await mockSubmit({override:{source_ecu:'Bosch MED9.1',corrected_ecu:'Bosch EDC17CP14'}});
 assert.equal(c.payloads[0].skipAutoReco,true);
 const s=await mockSubmit({override:{source_ecu:'old reference',corrected_ecu:'Bosch EDC17CP14'}});
 assert.equal(s.result,'submitted');assert.equal(s.payloads[0].skipAutoReco,false);
});
test('marker-only file goes to supplier engineer; unknown and invalid and hash-changed originals stay local',async()=>{
 const r=await mockSubmit({signature:'03G907123A'});assert.equal(r.result,'supplier-review');assert.equal(r.payloads[0].skipAutoReco,true);
 for(const opts of [{signature:''},{invalid:true},{changed:true}]){
  const b=await mockSubmit(opts);assert.equal(b.result,'manual');assert.equal(b.payloads.length,0);assert.equal(b.rpcCalls.length,0);
 }
});
test('completed supplier engineer review stays held, even with a confirmed charge or accidental waiting state',async()=>{
 const f=fixture();for(const state of ['waiting','review']){
  const order={...f,gochip_review_required:true,gochip_delivery_state:state};
  assert.equal(delivery.canReturn(order),false);
  const m=mock({order});
  try{const out=await delivery.syncOrder(id,{allowReturn:true});assert.equal(out.state,'review');assert.equal(out.status,'done');assert.equal(m.stats().downloads,state==='review'?1:0);assert.equal(m.stats().claims,0);assert.equal(m.stats().returns,0);assert.equal(m.stats().state.gochip_status,'done');if(state==='review'){assert.equal(m.stats().state.gochip_sha256,sha);await delivery.syncOrder(id,{allowReturn:true});assert.equal(m.stats().downloads,1);await delivery.reviewAction(m.stats().state,'approve-review');assert.equal(m.stats().returns,1);}}finally{m.restore();}
 }
});
test('supplier engineer credit refusal still routes local and triggers funding alert',async()=>{
 const r=await mockSubmit({catalogueEcu:'Bosch EDC17C46',signature:'EDC17CP14',response:'credit'});
 assert.equal(r.result,'manual-credit');assert.equal(r.payloads.length,1);assert.equal(r.rpcCalls.at(-1).name,'gochip_credit_failure_v328');
});
test('catalogue editor requires real admin role and forwards only validated engine correction to RPC',async()=>{
 const manage=require('../api/gochip/manage'),oldFetch=global.fetch,oldEnv={...process.env};
 const engine={id:9876,autoEligible:true,ecu_type:'Bosch EDC17C46',make_name:'VW',model_name:'Golf',name:'2.0 TDI'};
 const admin='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 let role='dealer',correction=null,writes=0;
 process.env.SUPABASE_URL='https://supabase.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake-service';process.env.SUPABASE_ANON_KEY='fake-anon';
 global.fetch=async(url,opt={})=>{
  const u=new URL(url);assert.equal(u.hostname,'supabase.invalid');
  if(u.pathname==='/auth/v1/user')return Response.json({id:admin,email_confirmed_at:'2026-01-01',app_metadata:{role}});
  if(u.pathname.endsWith('/th_catalogue'))return Response.json([{data:engine}]);
  if(u.pathname.endsWith('/th_catalogue_ecu_overrides'))return Response.json(correction?[correction]:[]);
  if(u.pathname.endsWith('/rpc/gochip_correct_ecu_v3282')){
   assert.equal(role,'admin');writes++;
   const b=JSON.parse(opt.body);assert.equal(b.p_engine,9876);assert.equal(b.p_actor,admin);
   correction=b.p_ecu===null?null:{source_ecu:engine.ecu_type,corrected_ecu:b.p_ecu,reason:b.p_reason};
   return Response.json(true);
  }
  assert.fail('Unexpected URL '+u.pathname);
 };
 const send=async(body)=>{const out={code:200};const res={setHeader(){},status(n){out.code=n;return this;},end(){return this;},json(d){out.data=d;return this;}};await manage({method:'POST',headers:{authorization:'Bearer mock'},body},res);return out;};
 try{
  const b={action:'correct-ecu',engineId:9876,ecu:'Bosch EDC17CP14',reason:'Verified original ECU identification',confirm:9876};
  assert.equal((await send(b)).code,403);assert.equal(writes,0);
  role='admin';assert.equal((await send({...b,confirm:42})).code,400);assert.equal(writes,0);
  const r=await send(b);assert.equal(r.code,200);assert.equal(writes,1);assert.equal(r.data.supplierEcu,'Bosch EDC17C46');assert.equal(r.data.correction.corrected_ecu,'Bosch EDC17CP14');
  assert.equal((await send({action:'correct-ecu',engineId:9876,ecu:null,confirm:9876})).code,200);assert.equal(correction,null);
 }finally{global.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in oldEnv))delete process.env[k];Object.assign(process.env,oldEnv);}
});
test('dealer catalogue spec exposes corrected display reference but retains original supplier ECU and hides correction metadata',async()=>{
 const catalogue=require('../api/catalogue'),oldFetch=global.fetch,oldEnv={...process.env};
 const engine={id:9876,autoEligible:true,ecu_type:'Bosch EDC17C46'};
 let source='Bosch EDC17C46';
 process.env.SUPABASE_URL='https://supabase.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fake-service';
 global.fetch=async(url)=>{
  const u=new URL(url);assert.equal(u.hostname,'supabase.invalid');
  if(u.pathname.endsWith('/th_catalogue'))return Response.json([{data:engine}]);
  if(u.pathname.endsWith('/th_catalogue_ecu_overrides'))return Response.json([{source_ecu:source,corrected_ecu:'Bosch EDC17CP14',reason:'private',updated_by:'private'}]);
  assert.fail('Unexpected URL '+u.pathname);
 };
 const invoke=async()=>{const out={code:200};const res={setHeader(){},status(n){out.code=n;return this;},json(d){out.data=d;return this;}};await catalogue({method:'GET',query:{type:'spec',id:'9876'}},res);return out;};
 try{const out=await invoke();assert.equal(out.code,200);assert.equal(out.data.ecu_type,'Bosch EDC17CP14');assert.equal(out.data.supplier_ecu_type,'Bosch EDC17C46');assert.equal(out.data.reason,undefined);assert.equal(out.data.updated_by,undefined);source='old source';assert.equal((await invoke()).data.ecu_type,'Bosch EDC17C46');}
 finally{global.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in oldEnv))delete process.env[k];Object.assign(process.env,oldEnv);}
});
test('session uses documented key-only JSON and exact Origin / Referer without exposing token',async()=>{
 const old=global.fetch,env={...process.env};
 Object.assign(process.env,{GOCHIP_DOMAIN:' TH-Mapping.Vercel.App ',GCF_API_KEY:' fake-key ',GOCHIP_API_KEY:'',VERCEL_URL:'th-mapping-preview.vercel.app',GOCHIP_API_URL:'https://gochiptuningfiles.com'});
 global.fetch=async(url,o)=>{
  assert.equal(url,'https://gochiptuningfiles.com/api/widget/v1/session');
  assert.deepEqual(JSON.parse(o.body),{key:'fake-key'});
  assert.equal(o.headers.Origin,'https://th-mapping.vercel.app');assert.equal(o.headers.Referer,'https://th-mapping.vercel.app/');
  assert.equal(o.headers.Accept,'application/json');assert.equal(o.redirect,'manual');
  return Response.json({data:{token:'secret-session-token',demo:false}});
 };
 try{assert.equal(await gc.session(),'secret-session-token');}
 finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('403 diagnostics disclose safe provider code, request ID, and response type, not key, token or raw response',async()=>{
 const old=global.fetch,env={...process.env};
 Object.assign(process.env,{GOCHIP_DOMAIN:'th-mapping.vercel.app',GCF_API_KEY:'',GOCHIP_API_KEY:'gcf_live_MYSECRET',GOCHIP_API_URL:'https://gochiptuningfiles.com'});
 try{
  global.fetch=async()=>Response.json({error:{code:'KEY_INACTIVE',message:'Secret gcf_live_MYSECRET'}},{status:403,headers:{'x-request-id':'abc-123'}});
  await assert.rejects(gc.session(),e=>{const msg=gc.sessionDiagnostic(e);assert.match(msg,/HTTP 403/);assert.match(msg,/KEY_INACTIVE/);assert.match(msg,/abc-123/);assert.match(msg,/JSON API response/);assert.match(msg,/https:\/\/th-mapping.vercel.app/);assert.doesNotMatch(msg,/MYSECRET/);return true;});
  global.fetch=async()=>new Response('<html>Forbidden</html>',{status:403,headers:{'cf-ray':'123-ab'}});
  await assert.rejects(gc.session(),e=>{assert.match(gc.sessionDiagnostic(e),/Non-JSON response/);assert.doesNotMatch(gc.sessionDiagnostic(e),/<html>/);return true;});
  global.fetch=async()=>Response.json({error:{code:'gcf_live_MYSECRET'}},{status:403,headers:{'x-request-id':'gcf_live_MYSECRET'}});
  await assert.rejects(gc.session(),e=>{assert.doesNotMatch(gc.sessionDiagnostic(e),/MYSECRET/);return true;});
 }finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});

test('service options are checked before claim, all selected extras remain in paid request, never query prices',async()=>{
 const r=await mockSubmit();
 assert.deepEqual(r.requests,['/api/widget/v1/session','/api/widget/v1/order-options','/api/widget/v1/quote','/api/widget/v1/files']);
 assert.deepEqual(r.payloads[0].services,['stage1','dpf_delete','egr_delete']);
 const d=await mockSubmit({dryRun:true});
 assert.deepEqual(d.requests,['/api/widget/v1/session','/api/widget/v1/order-options','/api/widget/v1/quote']);
 assert.match(d.result.message,/order-options/);
 assert.equal(d.rpcCalls.length,0);assert.equal(d.patches.length,0);
});
test('unknown schema, wrong engine, explicit incompatibility or conflict blocks reservation and charge',async()=>{
 for(const response of [
  {data:{services:['stage1','dpf_delete','egr_delete']}},
  {data:{engineId:555,compatibleServices:['stage1','dpf_delete','egr_delete']}},
  {data:{services:[{key:'stage1',compatible:true},{key:'dpf_delete',compatible:false},{key:'egr_delete',compatible:true}]}},
  {data:{compatibleServices:['stage1','dpf_delete','egr_delete'],incompatibleServices:['dpf_delete']}}
 ]){
  const r=await mockSubmit({optionsResponse:response});
  assert.equal(r.result,'manual');assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);
  assert.match(r.patches.at(-1).gochip_delivery_error,/no paid order submitted/);
 }
});
test('compatibility parser accepts explicit positive approvals but never bare names or pricing',()=>{
 const {assess}=require('../lib/gochip-order-options'),wanted=['stage1','dpf_delete'];
 assert.equal(assess({data:{compatibleServices:wanted}},9876,wanted).ok,true);
 assert.equal(assess({data:{compatibility:{stage1:true,dpf_delete:true}}},9876,wanted).ok,true);
 assert.equal(assess({data:{services:[{key:'stage1',price:1},{key:'dpf_delete',price:1}]}},9876,wanted).ok,false);
 assert.equal(assess({data:{'private_secret_value':{token:'private_secret_value'}}},9876,wanted).shape.includes('private_secret_value'),false);
});
test('documented 403 codes and order-options failure identify actual endpoints, no charges or prices endpoint',async()=>{
 for(const code of ['ORIGIN_REQUIRED','DOMAIN_MISMATCH','ADDON_NOT_ACTIVE']){
  const r=await mockSubmit({sessionStatus:403,sessionCode:code,dryRun:true});
  assert.equal(r.result.ok,false);assert.match(r.result.message,new RegExp(code));assert.match(r.result.message,/widget\/v1\/session/);
  assert.equal(r.payloads.length,0);
 }
 const r=await mockSubmit({optionsStatus:403,optionsErrorCode:'ADDON_NOT_ACTIVE',dryRun:true});
 assert.equal(r.result.ok,false);assert.match(r.result.message,/ADDON_NOT_ACTIVE/);assert.match(r.result.message,/order-options\?engineId=9876/);assert.match(r.result.message,/opts-request-123/);
 assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);assert.equal(r.patches.length,0);
});
test('legacy key supported, conflicting keys and nonregistered hostname rejected without network',async()=>{
 const old=global.fetch,env={...process.env};
 try{
  Object.assign(process.env,{GOCHIP_DOMAIN:'th-mapping.vercel.app',GOCHIP_API_KEY:'legacy-key',GCF_API_KEY:'',GOCHIP_API_URL:'https://gochiptuningfiles.com'});
  let calls=0;
  global.fetch=async(url,o)=>{calls++;assert.equal(o.headers.Origin,'https://th-mapping.vercel.app');assert.deepEqual(JSON.parse(o.body),{key:'legacy-key'});return Response.json({data:{token:'fake'}});};
  assert.equal(await gc.session(),'fake');assert.equal(calls,1);
  process.env.GCF_API_KEY='different-key';
  await assert.rejects(gc.session(),e=>{assert.match(gc.sessionDiagnostic(e),/differ/);return true;});assert.equal(calls,1);
  delete process.env.GCF_API_KEY;process.env.GOCHIP_DOMAIN='https://th-mapping.vercel.app';
  await assert.rejects(gc.session(),e=>{assert.match(gc.sessionDiagnostic(e),/hostname only/);return true;});assert.equal(calls,1);
 }finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('top-level JSON error is preserved and current bearer is redacted',async()=>{
 const old=global.fetch,env={...process.env};
 try{
  process.env.GCF_API_KEY='secret-key';process.env.GOCHIP_API_KEY='';process.env.GOCHIP_API_URL='https://gochiptuningfiles.com';
  global.fetch=async()=>Response.json({code:'DOMAIN_MISMATCH',message:'Rejected SECRET-KEY and opaque-session-value'}, {status:403});
  await assert.rejects(gc.request('order-options?engineId=123',undefined,'opaque-session-value'),e=>{const m=gc.providerDiagnostic(e,'order-options?engineId=123');assert.match(m,/DOMAIN_MISMATCH/);assert.doesNotMatch(m,/SECRET-KEY|opaque-session-value/);return true;});
 }finally{global.fetch=old;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('ambiguous file POST retains redacted diagnostics and never retries',async()=>{
 const r=await mockSubmit({response:'uncertain'});
 assert.equal(r.result,'uncertain');assert.equal(r.payloads.length,1);
 assert.match(r.patches.at(-1).gochip_delivery_error,/HTTP 503/);
 assert.match(r.patches.at(-1).gochip_delivery_error,/widget\/v1\/files/);
 assert.match(r.patches.at(-1).gochip_delivery_error,/do not resubmit/);
});

test('catalogue exactly matches all 31 screenshot keys in the five requested groups',()=>{
 const menu=require('../extras.json'),cfg=require('../gochip-options.json');
 assert.deepEqual(Object.keys(menu.stages),['eco_tuning','stage1','stage1plus','stage2','stage3']);
 assert.deepEqual(Object.keys(menu.groups),['Emissions solutions','Drivability','Exhaust & sound','Gearbox']);
 const actual=Object.fromEntries(Object.entries(menu.groups).map(([g,items])=>[g,Object.keys(items).map(k=>cfg.map[k])]));
 assert.deepEqual(actual,{
  'Emissions solutions':['egr_delete','dpf_delete','adblue_delete','gpf_delete','decat','lambda_delete','dtc_off','swirl_flaps'],
  'Drivability':['vmax_delete','boost_launch','no_lift_shift','rev_limit_up','cold_start_off','start_stop_off','throttle_response','sport_display','multimap'],
  'Exhaust & sound':['pops_bangs','hardcut_popcorn','rolling_antilag','exhaust_flap','active_sound_off'],
  'Gearbox':['tcu_tune','tcu_stage2','tcu_stage3','tcu_stage4']
 });
 assert.equal(Object.keys(menu.stages).length+Object.values(actual).flat().length,31);
});
test('economy, Stage 1+, options-only and new service keys map exactly; one gearbox stage',()=>{
 for(const stage of ['eco_tuning','stage1plus','stage2','stage3'])assert.deepEqual(submit.servicesFor({...fixture(),stage}),[stage]);
 assert.deepEqual(submit.servicesFor({...fixture(),stage:'options',details:{extras:['throttle_response','active_sound_off']}}),['throttle_response','active_sound_off']);
 assert.deepEqual(submit.servicesFor({...fixture(),stage:'options',details:{extras:['tcu_stage4']}}),['tcu_stage4']);
 assert.equal(submit.servicesFor({...fixture(),details:{extras:['tcu_stage2','tcu_stage3']}}),null);
 assert.equal(submit.servicesFor({...fixture(),stage:'options'}),null);
});
test('submission consent replaces individual checkbox; legacy declared use retained, no automatic off-road declaration fabricated',()=>{
 const d={extras:['dpf'],termsVersion:service.config.termsVersion,termsAcceptedAt:'2026-12-16T12:00:00Z'};
 const diesel={fuel_type:'diesel',make_name:'Volkswagen',year_start:2015};
 assert.deepEqual(service.route({...fixture(),details:d},diesel).services,['stage1','dpf_delete']);
 assert.equal(service.route({...fixture(),details:{...d,termsAcceptedAt:null}},diesel).services,undefined);
 assert.equal(service.route({...fixture(),details:d},{...diesel,fuel_type:'petrol'}).services,undefined);
});
test('new unpriced packages require quotations and ordinary option pricing preserves debit',()=>{
 const prices=require('../pricing-defaults.json').services;
 assert.deepEqual(service.priceFor('stage1',['dpf'],prices),{quote:false,credits:10.25});
 assert.deepEqual(service.priceFor('stage1plus',[],prices),{quote:true,credits:0});
 assert.deepEqual(service.priceFor('stage1',['multimap'],prices),{quote:true,credits:0});
 assert.deepEqual(service.priceFor('stage1plus',[],{...prices,stage1plus:12}),{quote:false,credits:12});
 assert.deepEqual(service.priceFor('options',['tcu_stage2'],prices),{quote:true,credits:0});
});
test('quote rejects unverified, on-request, multi-credit or green-only trial and never reserves orders',async()=>{
 for(const supplierQuote of [{credits:2,greenEligible:false,greenCredits:0,redCredits:2,onRequest:false},{credits:1,greenEligible:true,greenCredits:1,redCredits:0,onRequest:false},{credits:1,greenEligible:false,greenCredits:0,redCredits:1,onRequest:true},{credits:1}]){
  const r=await mockSubmit({supplierQuote});assert.equal(r.result,'manual');assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);
 }
});
test('TCU and combined ECU/TCU requests never send the wrong single read or reserve the supplier credit',async()=>{
 for(const opts of [{stage:'options',extras:['tcu_tune'],details:{fileType:'TCU'}},{stage:'stage1',extras:['tcu_stage3'],details:{fileType:'ECU'}},{stage:'stage1plus',extras:[],details:{priceOnRequest:true}},{stage:'stage3',extras:[]}]){
  const r=await mockSubmit(opts);assert.equal(r.result,'manual');assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,0);
 }
});
test('eligible Stage 1+ and new ordinary extras can pass validated quote to supplier without dropping keys',async()=>{
 const r=await mockSubmit({stage:'stage1plus',extras:['throttle_response','active_sound_off']});
 assert.equal(r.result,'submitted');assert.deepEqual(r.payloads[0].services,['stage1plus','throttle_response','active_sound_off']);
 const x=await mockSubmit({stage:'options',extras:['throttle_response']});assert.equal(x.result,'submitted');assert.deepEqual(x.payloads[0].services,['throttle_response']);
});

test('dealer submit records server-side terms acceptance, rejects obsolete/duplicate selections and does not invent intended use',async()=>{
 const settings=require('../lib/site-settings'),oldLoad=settings.load,oldFetch=global.fetch,env={...process.env};
 settings.load=async()=>({fileOpen:true});
 const api=require('../api/credits'),defaults=require('../pricing-defaults.json');
 Object.assign(process.env,{SUPABASE_URL:'https://supabase.invalid',SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-service'});
 const saved=[];
 global.fetch=async(url,opt={})=>{
  const u=new URL(url);assert.equal(u.hostname,'supabase.invalid');
  if(u.pathname==='/auth/v1/user')return Response.json({id:dealer,email_confirmed_at:'2026-01-01',app_metadata:{dealer_approved:true}});
  if(u.pathname.endsWith('/service_pricing'))return Response.json([{config:defaults}]);
  if(u.pathname.includes('/storage/v1/object/info/'))return Response.json({size:8192});
  if(u.pathname.includes('/storage/v1/object/ecu-private/'))return new Response(Buffer.alloc(8192,17));
  if(u.pathname.endsWith('/rpc/submit_order')){saved.push(JSON.parse(opt.body));return Response.json(id);}
  if(u.pathname.endsWith('/file_orders'))return Response.json([]);
  assert.fail('Unexpected request '+u.pathname);
 };
 const request=async(patch={})=>{
  const out={code:200};const res={setHeader(){},status(n){out.code=n;return this},json(d){out.data=d;return this}};
  const body={action:'submit',order:id,stage:'stage1',expected_credits:10.25,details:{extras:['dpf'],filename:'original.bin',fileType:'ECU',transmission:'Automatic',termsVersion:service.config.termsVersion,termsAcceptedAt:'fake-client-time',intendedUse:'offroad',legalUseConfirmed:true},...patch};
  await api({method:'POST',headers:{authorization:'Bearer test'},body},res);return out;
 };
 try{
  assert.equal((await request()).code,200);assert.equal(saved.length,1);
  const d=saved[0].p_details;assert.notEqual(d.termsAcceptedAt,'fake-client-time');assert.ok(Number.isFinite(Date.parse(d.termsAcceptedAt)));
  assert.equal(d.intendedUse,undefined);assert.equal(d.legalUseConfirmed,undefined);assert.equal(d.priceOnRequest,false);
  const base={filename:'file.bin',fileType:'ECU',termsVersion:service.config.termsVersion,transmission:'Automatic'};
  assert.equal((await request({details:{...base,extras:['launch']}})).code,400);
  assert.equal((await request({details:{...base,extras:['tcu_tune','tcu_stage2']}})).code,400);
  assert.equal((await request({details:{...base,termsVersion:'old',extras:['dpf']}})).code,400);
  assert.equal((await request({expected_credits:99})).code,400);
  assert.equal(saved.length,1);
  assert.equal((await request({stage:'stage1plus',expected_credits:0,details:{...base,extras:[]}})).code,200);
  assert.equal(saved.at(-1).p_details.priceOnRequest,true);
 }finally{settings.load=oldLoad;global.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);}
});
test('confirmed credit error in read-only preflight sends funding alert without a paid POST',async()=>{
 for(const [opts,code] of [[{quoteStatus:402},'QUOTE_PAYMENT_REJECTED'],[{optionsStatus:402,optionsErrorCode:'INSUFFICIENT_CREDITS'},'OPTIONS_PAYMENT_REJECTED']]){
  const r=await mockSubmit(opts);assert.equal(r.result,'manual-credit');assert.equal(r.payloads.length,0);assert.equal(r.rpcCalls.length,1);assert.equal(r.rpcCalls[0].name,'gochip_credit_failure_v328');assert.equal(r.rpcCalls[0].body.p_code,code);
  const d=await mockSubmit({...opts,dryRun:true});assert.equal(d.result.ok,false);assert.equal(d.rpcCalls.length,0);assert.equal(d.patches.length,0);
 }
});

test('order-options transport failures explain the actual cause and do not charge or trigger paid submission',async()=>{
 for(const [optionsFailure,pattern] of [['timeout',/timed out or was aborted/],['network',/ECONNRESET/],['redirect',/redirect refused.*HTTP 302/],['html',/could not be decoded.*HTTP 200/],['body',/could not be read completely/]]){
   for(const dryRun of [true,false]){
     const r=await mockSubmit({optionsFailure,dryRun});
     const msg=dryRun?r.result.message:r.patches.at(-1).gochip_delivery_error;
     assert.match(msg,pattern);assert.match(msg,/Elapsed: \d+ ms/);
     assert.match(msg,/order-options\?engineId=9876/);
     assert.doesNotMatch(msg,/test-bearer|invalid.example|<html>/);
     if(['timeout','network'].includes(optionsFailure)){assert.match(msg,/No HTTP status was received/);assert.doesNotMatch(msg,/HTTP \d+/);}
     if(['redirect','html'].includes(optionsFailure))assert.match(msg,/ray-123/);
     if(optionsFailure==='body')assert.match(msg,/body-123/);
     assert.deepEqual(r.requests,['/api/widget/v1/session','/api/widget/v1/order-options']);
     assert.equal(r.rpcCalls.length,0);assert.equal(r.payloads.length,0);
     assert.equal(dryRun?r.result.ok:r.result,dryRun?false:'manual');
   }
 }
});
test('unrecognized quote schema is reported distinctly and does not spend credits',async()=>{
 const r=await mockSubmit({supplierQuote:{credits:1},dryRun:true});
 assert.equal(r.result.ok,false);assert.match(r.result.message,/response could not be validated/);assert.match(r.result.message,/No paid order submitted/);
 assert.equal(r.rpcCalls.length,0);assert.equal(r.payloads.length,0);
});
