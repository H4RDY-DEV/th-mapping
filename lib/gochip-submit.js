const gc=require('./gochip');
const {route,selectedServices}=require('./gochip-services');
const trialMode=()=>process.env.GOCHIP_TRIAL_MODE!=='false';
const creditCodes=new Set(['INSUFFICIENT_CREDITS','NOT_ENOUGH_CREDITS','NO_CREDITS','CREDITS_INSUFFICIENT','INSUFFICIENT_BALANCE','CREDIT_BALANCE_INSUFFICIENT','CREDIT_REQUIRED','CREDITS_REQUIRED','INSUFFICIENT_CREDIT','CREDIT_EXHAUSTED']);
function isCreditCode(code){return typeof code==='string'&&(creditCodes.has(code)||/^(?:INSUFFICIENT|NOT_ENOUGH)_(?:[A-Z]+_){0,3}CREDITS?(?:_BALANCE)?$/.test(code)||/^CREDIT(?:S)?_(?:BALANCE_)?(?:TOO_LOW|INSUFFICIENT|EXHAUSTED|REQUIRED)$/.test(code));}
function isCreditRejection(e){
  return e?.structuredError===true&&!e.hasOrder&&[400,402,403,409,422].includes(e.status)&&(isCreditCode(e.providerCode)||e.status===402||e.explicitCreditMessage===true);
}
function ecuName(value){return String(value||'').trim().toUpperCase().replace(/^(BOSCH|SIEMENS\/CONTINENTAL|SIEMENS|CONTINENTAL)\s+/,'').replace(/[ _-]/g,'');}
function exactEcuMatch(scan,expected){if(scan.status!=='review'||scan.confidence!=='signature match'||!expected)return false;const a=ecuName(scan.controller),b=ecuName(expected);return !!a&&a===b&&!/[/,;+]/.test(b);}
// Catalogue reference is not proof of ECU fitment. Only a unique, exact
// signature match with no conflicting local correction may use auto matching.
function ecuRouting(scan,expected,corrected) {
  if(scan?.status!=='review')return {eligible:false,reason:'Invalid ECU read'};
  if(scan.confidence!=='signature match'&&scan.confidence!=='marker match'&&!(scan.software?.length||scan.hardware?.length||scan.oem?.length))return {eligible:false,reason:'No useful ECU identification markers; engineer verification required locally'};
  const localConflict=!!corrected&&!exactEcuMatch(scan,corrected);
  const review=!exactEcuMatch(scan,expected)||localConflict;
  return {eligible:true,review};
}
const short=v=>String(v??'not supplied').replace(/[\r\n\t]+/g,' ').slice(0,100);
function accepted(data,trial=false,review=false) {
  const f=data?.files?.[0],orderId=data?.orderId;
  if(!gc.validFileId(orderId)||!Array.isArray(data?.files)||data.files.length!==1||!gc.validFileId(f?.id))throw Error('Uncertain response');
  const raw=data.creditsCharged,charge=typeof raw==='number'&&Number.isInteger(raw)&&raw>=0?raw:null;
  const confirmed=(charge===1&&data.paid!==false)||(trial&&charge===0&&data.paid===true);
  return {gochip_order_id:String(orderId),gochip_file_id:String(f.id),gochip_status:typeof f.status==='string'?f.status:'unknown',gochip_credits_charged:charge,gochip_charge_verified:confirmed,gochip_state:data.paid===false?'manual_credit_review':confirmed?'submitted':'provider_update',gochip_delivery_state:confirmed&&!review?'waiting':'review',gochip_delivery_error:confirmed?(review?'Supplier engineer assessment requested; verify completed calibration before returning to dealer.':null):data.paid===false?'Supplier order exists but payment not confirmed; reconcile before manual processing.':'Unexpected or missing supplier credit charge; reconcile in portal.'};
}
function neverClaimed(o){
  return o?.status==='pending'&&o.gochip_state==='manual'&&o.revision===0&&!o.returned_at&&!o.result_path&&!o.gochip_engine_id&&!o.gochip_order_id&&!o.gochip_file_id&&o.gochip_services==null&&Array.isArray(o.support_history)&&o.support_history.length===0;
}
async function submit({o,sb,rpc,base,key,dryRun=false}){
  const trial=trialMode(),path='/rest/v1/file_orders?id=eq.'+o.id;
  let step='Order eligibility';
  const report=(ok,message,extra={})=>({ok,step,message,...extra});
  async function manual(reason){
    if(dryRun)return report(false,reason);
    await sb(path+'&gochip_state=eq.manual','PATCH',{gochip_delivery_error:reason});return 'manual';
  }
  if(!neverClaimed(o))return dryRun?report(false,'Order is not a fresh, unclaimed engineer request. Check supplier portal and chat history.'): 'manual';
  try{
  step='API configuration';
  if(process.env.GOCHIP_ENABLED!=='true')return manual('Automatic supplier submission is disabled in this deployment');
  step='Trial dealer';
  if(trial&&(!gc.validUuid(process.env.GOCHIP_TRIAL_DEALER_ID)||String(o.dealer).toLowerCase()!==process.env.GOCHIP_TRIAL_DEALER_ID.toLowerCase()))return manual('Trial restricted to the configured test dealer');
  step='Database supplier controls';
  const [control]=await sb('/rest/v1/gochip_control?id=eq.1&select=funding_blocked,trial_order_id');
  if(!control)throw Error('Supplier controls unavailable');
  if(control.funding_blocked){if(dryRun)return report(false,'Supplier funding paused. Check the credit alert and account balance.');await sb(path+'&gochip_state=eq.manual','PATCH',{gochip_state:'manual_credit',gochip_delivery_state:'review',gochip_delivery_error:'Supplier funding paused; assigned to engineers'});return 'manual-credit';}
  step='Trial reservation';
  if(trial&&control.trial_order_id)return manual('One-credit trial already reserved; assigned to engineers');
  step='Service mapping';
  if(!selectedServices(o))return manual('Custom or unsupported options; engineer review required');
  step='Catalogue engine ID';
  if(!Number.isSafeInteger(o.details.providerEngineId)||o.details.providerEngineId<=0)return manual('Verified catalogue engine ID unavailable');
  step='Catalogue record';
  const [row]=await sb('/rest/v1/th_catalogue?kind=eq.engines&id=eq.'+o.details.providerEngineId+'&select=data');const d=row?.data;
  if(!d)return manual('Engine ID is missing from the imported catalogue');
  if(d.autoEligible!==true)return manual('Imported engine is not marked autoEligible; check the catalogue import and duplicate IDs');
  if(d.id!==o.details.providerEngineId)return manual('Stored catalogue engine ID does not match the selected numeric ID');
  if(d.make_name!==o.details.make||d.model_name!==o.details.model||d.name!==o.details.displayEngine)return manual('Selected make, model or engine label does not match the saved catalogue record');
  step='Service compatibility';
  const plan=route(o,d);
  if(!plan.services)return manual(plan.reason);
  step='Published stage figures';
  if(['stage1','stage2'].includes(o.stage)&&plan.services[0]!=='eco_tuning'&&(!d[o.stage+'_hp']||!d[o.stage+'_tq']))return manual('Published stage performance not available');
  step='Original file storage';
  if(o.path!==o.dealer+'/'+o.id+'/original.bin')return manual('Original file path does not match the request');
  const r=await fetch(base()+'/storage/v1/object/ecu-private/'+o.path,{headers:{apikey:key(),Authorization:'Bearer '+key()},signal:AbortSignal.timeout(10000)});
  if(!r.ok)return manual('Original file not accessible (storage HTTP '+r.status+')');
  let bytes;try{bytes=await gc.readBytes(r,12*1024*1024);}catch{return manual('Original file outside supplier size limit');}
  step='ECU and original-file verification';
  const scan=require('./ecu-check').inspect(bytes);
  if(scan.sha256!==o.details.validation?.sha256||scan.size!==o.details.validation?.size)return manual('Original file hash or size differs from the upload validation');
  step='Local ECU reference';
  const [override]=await sb('/rest/v1/th_catalogue_ecu_overrides?engine_id=eq.'+d.id+'&select=source_ecu,corrected_ecu');
  const corrected=override&&override.source_ecu===(d.ecu_type??null)?override.corrected_ecu:null;
  step='ECU routing';
  const ecu=ecuRouting(scan,d.ecu_type,corrected);
  if(!ecu.eligible)return manual(ecu.reason);
  const review=ecu.review;
  const reviewInfo={catalogueEcu:d.ecu_type,localEcu:corrected,detectedEcu:scan.controller,confidence:scan.confidence,skipAutoReco:review};
  step='Supplier session authentication';
  let token;try{token=await gc.session();}catch(e){
    if(dryRun)return report(false,gc.sessionDiagnostic(e));
    if(isCreditRejection(e)){await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:'SESSION_PAYMENT_REJECTED',p_order:null,p_file:null,p_charge:null,p_status:null});return 'manual-credit';}
    return manual(gc.sessionDiagnostic(e));
  }
  step='Supplier service compatibility (order-options)';
  let options;
  const routingTrace=require('node:crypto').randomUUID();
  const ctx={routingTrace,engineId:d.id,dryRun,authorizationPresent:typeof token==='string'&&!!token,serviceCount:plan.services.length};
  let checkpoint='load_module';
  gc.runtimeLog('order_options_enter',ctx);
  try{
    // Static import allows Vercel to trace the module.
    const handler=require('./gochip-order-options');
    checkpoint='validate_export';
    gc.runtimeLog('order_options_module_loaded',{...ctx,checkPresent:typeof handler.check==='function'});
    if(typeof handler.check!=='function')throw new TypeError('Missing order options check export');
    checkpoint='invoke_check';
    options=await handler.check(d.id,token,plan.services);
    checkpoint='validate_result';
    if(!options||typeof options.ok!=='boolean'||(!options.ok&&(!Array.isArray(options.blocked)||!Array.isArray(options.unknown))))throw new TypeError('Invalid compatibility result');
    gc.runtimeLog('order_options_result',{...ctx,ok:options.ok});
  }
  catch(e){const failure=gc.checkpointError('order_options_exception',{...ctx,checkpoint},e);if(!dryRun&&isCreditRejection(e)){await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:'OPTIONS_PAYMENT_REJECTED',p_order:null,p_file:null,p_charge:null,p_status:null});return 'manual-credit';}return manual(gc.providerDiagnostic(e,'order-options?engineId='+d.id)+' · Backend checkpoint: '+checkpoint+' ('+failure+') · Routing trace: '+routingTrace);}
  if(!options.ok){
    const reason=['Supplier options did not confirm all selected services; no paid order submitted.',options.blocked.length?'Unavailable/incompatible: '+options.blocked.join(', '):'',options.unknown.length?'Unverified: '+options.unknown.join(', '):'',options.shape?'Response structure: '+options.shape:''].filter(Boolean).join(' ');
    return manual(reason);
  }
  step='Supplier credit quote';
  let quote;
  try{quote=await require('./gochip-quote').check(d.id,plan.services,token);}
  catch(e){if(!dryRun&&isCreditRejection(e)){await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:'QUOTE_PAYMENT_REJECTED',p_order:null,p_file:null,p_charge:null,p_status:null});return 'manual-credit';}return manual(gc.providerDiagnostic(e,'quote')+' · No paid order submitted.');}
  // Existing delivery and trial controls verify exactly one supplier credit.
  // Do not spend a multi-credit quote or a quote for a different credit class.
  if(quote.onRequest||quote.credits!==1)return manual(quote.onRequest?'Supplier quotation requires engineer review. No paid order submitted.':'Supplier quoted '+quote.credits+' credits; current automatic flow is limited to one-credit orders. No paid order submitted.');
  if(trial&&quote.greenCredits>0)return manual('Trial credit class is not verified for green-credit orders; engineer review required. No paid order submitted.');
  if(dryRun)return report(true,review?'Eligible for supplier engineer assessment (ECU discrepancy). All selected service keys are confirmed by order-options. Automatic matching and automatic dealer return disabled. Quote: 1 supplier credit. No file or credit used.':'All checks passed, including supplier service compatibility via order-options. Quote: 1 supplier credit. No file or credit used.',{engineId:d.id,services:plan.services,quote,trial,...reviewInfo});
  step='Atomic order reservation';
  const claim=await rpc('gochip_claim_v3285',{p_id:o.id,p_engine:d.id,p_services:plan.services,p_trial:trial,p_review:review});
  if(claim!=='claimed')return claim==='credit-blocked'?'manual-credit':manual(claim==='trial-used'?'One-credit trial already reserved':'Order reservation refused; request may have changed');
  step='Supplier file submission';
  try{
    const note=['TH-Mapping order '+o.id,review?'ENGINEER REVIEW ONLY. Verify actual ECU and engine before calibration; supplier catalogue ECU: '+short(d.ecu_type)+'; original read: '+short(scan.controller)+'; local ECU reference: '+short(corrected)+'. Do not auto-match.':'',o.details.termsVersion?'Customer accepted lawful-use terms on submission.':o.details.intendedUse&&o.details.legalUseConfirmed?'Intended use: '+o.details.intendedUse:'',typeof o.details.serviceNote==='string'?o.details.serviceNote.trim():''].filter(Boolean).join('\n').slice(0,2000);
    const payload={engineId:d.id,services:plan.services,fileB64:bytes.toString('base64'),fileName:'original.bin',vehicleLabel:[d.make_name,d.model_name,d.name].join(' ').slice(0,160),note,skipAutoReco:review};
    const {data}=await gc.request('files',payload,token);
    let patch;
    try{patch=accepted(data,trial,review);}catch(e){
      if(data?.paid===false){await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:'UNPAID_ORDER_UNVERIFIED',p_order:null,p_file:null,p_charge:null,p_status:null});return 'manual-credit-review';}
      throw e;
    }
    if(patch.gochip_state==='manual_credit_review'){
      // Unpaid accepted order is visible in engineer queue but locked until
      // admin reconciles the vendor order; never assume no order exists.
      await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:'UNPAID_ORDER',p_order:patch.gochip_order_id,p_file:patch.gochip_file_id,p_charge:patch.gochip_credits_charged,p_status:patch.gochip_status});
      return 'manual-credit-review';
    }
    await sb(path+'&gochip_state=eq.submitting','PATCH',patch);
    // One immediate status check after acceptance closes the race where a
    // completed webhook arrived before the local supplier ID was saved.
    if(patch.gochip_state==='submitted'&&process.env.GOCHIP_AUTO_RETURN==='true'){
      try{await require('./gochip-return').syncOrder(o.id);}catch{console.error('Supplier accepted; status check deferred to webhook/poller');}
    }
    return patch.gochip_state==='submitted'?(review?'supplier-review':'submitted'):'review';
  }catch(e){
    if(isCreditRejection(e)){
      await rpc('gochip_credit_failure_v328',{p_id:o.id,p_code:isCreditCode(e.providerCode)?e.providerCode:e.status===402?'HTTP_402':'CREDIT_REJECTION',p_order:null,p_file:null,p_charge:null,p_status:null});
      return 'manual-credit';
    }
    // A paid POST could have succeeded. Never retry an ambiguous order.
    await sb(path+'&gochip_state=eq.submitting','PATCH',{gochip_state:'uncertain',gochip_delivery_state:'review',gochip_delivery_error:'Submission outcome uncertain. Reconcile in supplier portal; do not resubmit. '+gc.providerDiagnostic(e,'files')});
    return 'uncertain';
  }
  }catch(e){
    const detail=step+(Number.isInteger(e.status)?' (HTTP '+e.status+')':'')+': check server/database configuration or deployed migration; no automatic retry';
    if(dryRun)return report(false,detail);
    console.error('GoChip routing checkpoint',o.id,step,Number.isInteger(e.status)?e.status:'');
    try{await sb(path+'&gochip_state=eq.manual','PATCH',{gochip_delivery_error:detail});}catch{console.error('Unable to save routing note',o.id);}
    return 'review';
  }
}
module.exports=submit;
module.exports.servicesFor=selectedServices;
module.exports.exactEcuMatch=exactEcuMatch;
module.exports.ecuRouting=ecuRouting;
module.exports.accepted=accepted;
module.exports.isCreditRejection=isCreditRejection;
module.exports.trialMode=trialMode;

module.exports.neverClaimed=neverClaimed;
