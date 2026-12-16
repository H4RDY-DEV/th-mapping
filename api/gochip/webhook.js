const gc=require('../../lib/gochip'), {db}=require('../../lib/site-settings'), delivery=require('../../lib/gochip-return'),crypto=require('node:crypto');
function eventReference(p) {
  // The documented envelope includes event, file_id and changed_at. An
  // explicitly nested data envelope is also recognised, but never used as
  // authority for status, file bytes, credits, or a new order.
  const event=p?.event;
  const id=p?.file_id??p?.data?.file_id;
  const changed=p?.changed_at??p?.data?.changed_at;
  if(!['file.created','file.status'].includes(event)||!gc.validFileId(id))return null;
  return {event,fileId:String(id),changed:typeof changed==='string'&&changed.length<=128?changed:null};
}
module.exports=async(req,res)=>{
  if(req.method!=='POST')return res.status(405).end();
  try{
    const chunks=[];let n=0;
    for await(const c of req){const b=Buffer.from(c);n+=b.length;if(n>262144)return res.status(413).end();chunks.push(b);}
    const raw=Buffer.concat(chunks);
    if(!gc.verify(raw,req.headers['x-gcf-signature'],process.env.GOCHIP_WEBHOOK_SECRET))return res.status(401).end();
    let payload;try{payload=JSON.parse(raw);}catch{return res.status(400).end();}
    const ref=eventReference(payload);
    const digest=crypto.createHash('sha256').update(ref?.changed?JSON.stringify([ref.event,ref.fileId,ref.changed]):raw).digest('hex');
    const existing=await db('/rest/v1/gochip_events?digest=eq.'+digest+'&select=digest');
    if(!existing.length){try{await db('/rest/v1/gochip_events','POST',{digest,payload});}catch(e){if(!(await db('/rest/v1/gochip_events?digest=eq.'+digest+'&select=digest')).length)throw e;}}
    if(ref&&delivery.enabled()){
      const [o]=await db('/rest/v1/file_orders?gochip_file_id=eq.'+encodeURIComponent(ref.fileId)+'&gochip_state=eq.submitted&or=(gochip_delivery_state.eq.waiting,and(gochip_review_required.eq.true,gochip_delivery_state.eq.review))&select=id');
      // Query the authenticated status API; never act on webhook status alone.
      if(o)await delivery.syncOrder(o.id);
    }
    return res.status(200).json({received:true});
  }catch(e){console.error('Go Chiptuning webhook requires retry');return res.status(503).end();}
};
module.exports.config={api:{bodyParser:false},maxDuration:60};
module.exports.eventReference=eventReference;
