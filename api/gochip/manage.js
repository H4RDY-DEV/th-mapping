const gc=require('../../lib/gochip'),submit=require('../../lib/gochip-submit'),delivery=require('../../lib/gochip-return'),{db}=require('../../lib/site-settings');
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    const r=await fetch(process.env.SUPABASE_URL+'/auth/v1/user',{headers:{apikey:process.env.SUPABASE_ANON_KEY,Authorization:req.headers.authorization||''}});
    if(!r.ok)return res.status(401).end();
    const u=await r.json();
    if(!u.email_confirmed_at||u.app_metadata?.role!=='admin')return res.status(403).end();
    if(req.method==='GET'){
      const orders=await db('/rest/v1/file_orders?gochip_state=in.(submitting,submitted,uncertain,provider_update,manual_credit_review,manual_credit,delivered)&select=id,stage,details,gochip_state,gochip_services,gochip_trial,gochip_review_required,gochip_file_id,gochip_status,gochip_credits_charged,gochip_delivery_state,gochip_delivery_error,gochip_sha256,gochip_delivered_at,gochip_delivery_started_at,created_at&order=created_at.desc&limit=100');
      const counts={};
      for(const kind of ['makes','models','generations','engines']){
        const k=process.env.SUPABASE_SERVICE_ROLE_KEY;
        const a=await fetch(process.env.SUPABASE_URL+'/rest/v1/th_catalogue?select=id&kind=eq.'+kind,{method:'HEAD',headers:{apikey:k,Authorization:'Bearer '+k,Prefer:'count=exact'}});
        counts[kind]=a.ok?a.headers.get('content-range')?.split('/').pop():null;
      }
      const [control]=await db('/rest/v1/gochip_control?id=eq.1');return res.json({orders,counts,control,trialMode:submit.trialMode(),trialDealerConfigured:gc.validUuid(process.env.GOCHIP_TRIAL_DEALER_ID),enabled:process.env.GOCHIP_ENABLED==='true',autoReturn:delivery.enabled()});
    }
    if(req.method!=='POST')return res.status(405).end();
    const {id,action}=req.body||{};
    if(action==='resume-funding'){
      if(req.body.confirm!=='credits-replenished')return res.status(400).json({message:'Confirmation required'});
      await delivery.rpc('gochip_resume_v328',{});
      return res.json({message:'Funding pause cleared for future requests. Existing engineer requests will not be resubmitted.'});
    }
    if(action==='catalogue-ecu'||action==='correct-ecu'){
      const engineId=req.body.engineId;
      if(!Number.isSafeInteger(engineId)||engineId<=0)return res.status(400).json({message:'Enter a valid numeric catalogue engine ID'});
      const [row]=await db('/rest/v1/th_catalogue?kind=eq.engines&id=eq.'+engineId+'&select=data');
      const d=row?.data;
      if(!d||d.id!==engineId||d.autoEligible!==true)return res.status(404).json({message:'Engine ID missing or ambiguous in the imported catalogue'});
      if(action==='correct-ecu'){
        const raw=req.body.ecu,reason=req.body.reason;
        const clear=raw===null;
        if(req.body.confirm!==engineId||(!clear&&(typeof raw!=='string'||!raw.trim()||raw.trim().length>120||/[\x00-\x1f]/.test(raw)||typeof reason!=='string'||!reason.trim()||reason.trim().length>500)))return res.status(400).json({message:'Confirm the exact engine and enter a verified ECU reference and reason'});
        const ok=await delivery.rpc('gochip_correct_ecu_v3282',{p_engine:engineId,p_ecu:clear?null:raw.trim(),p_reason:clear?'Removed by administrator':reason.trim(),p_actor:u.id});
        if(!ok)return res.status(409).json({message:'Catalogue correction not saved; refresh'});
      }
      const [override]=await db('/rest/v1/th_catalogue_ecu_overrides?engine_id=eq.'+engineId+'&select=source_ecu,corrected_ecu,reason,updated_at');
      return res.json({engineId,vehicle:[d.make_name,d.model_name,d.generation_name,d.name,d.engine_code].filter(Boolean).join(' · '),supplierEcu:d.ecu_type??null,correction:override??null,stale:!!override&&override.source_ecu!==(d.ecu_type??null)});
    }
    if(!gc.validUuid(id))return res.status(400).end();
    const [o]=await db('/rest/v1/file_orders?id=eq.'+id);
    if(!o)return res.status(404).end();
    if(action==='diagnose'||action==='submit-existing'){
      const dryRun=action==='diagnose';
      if(!dryRun&&(req.body.confirm!==id||!submit.neverClaimed(o)))return res.status(409).json({message:'Only a fresh, never-submitted order can be sent. Confirm the supplier portal has no order first.'});
      const result=await submit({o,dryRun,sb:(path,method,body)=>delivery.db(path.replace(/^\/rest\/v1\//,''),method,body),rpc:delivery.rpc,base:()=>process.env.SUPABASE_URL.replace(/\/+$/,''),key:()=>process.env.SUPABASE_SERVICE_ROLE_KEY});
      return res.json(dryRun?result:{message:result==='supplier-review'?'Supplier accepted the file for engineer assessment. Review the completed calibration before returning it.':result==='submitted'?'Supplier accepted the order. Check its assessment and delivery status.':result==='uncertain'?'Supplier outcome uncertain. Do not resubmit. Check supplier portal.':'Routing result: '+result+'. Refresh Routing note.',routing:result});
    }
    if(!gc.active(o))return res.status(404).end();
    if(['download-review','approve-review'].includes(action)){
      if(req.body.confirm!==id)return res.status(400).end();
      return res.json(await delivery.reviewAction(o,action));
    }
    if(action==='poll'){
      if(!o.gochip_file_id)return res.status(409).json({message:'No supplier ID; reconcile in portal'});
      return res.json(await delivery.syncOrder(id,{allowReview:true}));
    }
    if(action==='manual'&&req.body.confirm===id&&o.gochip_state!=='submitting'){
      const ok=await delivery.rpc('gochip_reconcile_v327',{p_id:id});
      if(!ok)return res.status(409).json({message:'Download is in progress or order is no longer eligible; wait and refresh.'});
      return res.json({message:'Manual return enabled'});
    }
    return res.status(400).end();
  }catch(e){console.error('[GCF DELIVERY] management failed',e.message);return res.status(503).json({message:'Supplier management unavailable; check Vercel delivery logs'});}
};
module.exports.config={maxDuration:60};
