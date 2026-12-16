const gc=require('../../lib/gochip'),submit=require('../../lib/gochip-submit'),delivery=require('../../lib/gochip-return'),{db}=require('../../lib/site-settings');
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    const r=await fetch(process.env.SUPABASE_URL+'/auth/v1/user',{headers:{apikey:process.env.SUPABASE_ANON_KEY,Authorization:req.headers.authorization||''}});
    if(!r.ok)return res.status(401).end();
    const u=await r.json();
    if(!u.email_confirmed_at||u.app_metadata?.role!=='admin')return res.status(403).end();
    if(req.method==='GET'){
      const orders=await db('/rest/v1/file_orders?gochip_state=in.(submitting,submitted,uncertain,provider_update,manual_credit_review,manual_credit,delivered)&select=id,stage,details,gochip_state,gochip_services,gochip_trial,gochip_file_id,gochip_status,gochip_credits_charged,gochip_delivery_state,gochip_delivery_error,gochip_sha256,gochip_delivered_at,gochip_delivery_started_at,created_at&order=created_at.desc&limit=100');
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
    if(!gc.validUuid(id))return res.status(400).end();
    const [o]=await db('/rest/v1/file_orders?id=eq.'+id);
    if(!o)return res.status(404).end();
    if(action==='diagnose'||action==='submit-existing'){
      const dryRun=action==='diagnose';
      if(!dryRun&&(req.body.confirm!==id||!submit.neverClaimed(o)))return res.status(409).json({message:'Only a fresh, never-submitted order can be sent. Confirm the supplier portal has no order first.'});
      const result=await submit({o,dryRun,sb:(path,method,body)=>delivery.db(path.replace(/^\/rest\/v1\//,''),method,body),rpc:delivery.rpc,base:()=>process.env.SUPABASE_URL.replace(/\/+$/,''),key:()=>process.env.SUPABASE_SERVICE_ROLE_KEY});
      return res.json(dryRun?result:{message:result==='submitted'?'Supplier accepted the order.':result==='uncertain'?'Supplier outcome uncertain. Do not resubmit. Check supplier portal.':'Routing result: '+result+'. Refresh Routing note.',routing:result});
    }
    if(!gc.active(o))return res.status(404).end();
    if(action==='poll'){
      if(!o.gochip_file_id)return res.status(409).json({message:'No supplier ID; reconcile in portal'});
      return res.json(await delivery.syncOrder(id));
    }
    if(action==='manual'&&req.body.confirm===id&&o.gochip_state!=='submitting'){
      const ok=await delivery.rpc('gochip_reconcile_v327',{p_id:id});
      if(!ok)return res.status(409).json({message:'Download is in progress or order is no longer eligible; wait and refresh.'});
      return res.json({message:'Manual return enabled'});
    }
    return res.status(400).end();
  }catch{return res.status(503).json({message:'Supplier management unavailable'});}
};
module.exports.config={maxDuration:60};
