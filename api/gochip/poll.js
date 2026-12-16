// Optional scheduled fallback for missed webhooks. A GET with CRON_SECRET
// can be triggered by Vercel Cron or a trusted external scheduler.
const crypto=require('node:crypto'),delivery=require('../../lib/gochip-return');
function allowed(h,secret) {
  if(typeof secret!=='string'||secret.length<24)return false;
  const a=Buffer.from(String(h||'')),b=Buffer.from('Bearer '+secret);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).end();
  if(!allowed(req.headers.authorization,process.env.CRON_SECRET))return res.status(401).end();
  if(!delivery.enabled())return res.json({state:'disabled'});
  try{return res.json(await delivery.syncNext());}catch(e){return res.status(503).json({state:'retry-later'});}
};
module.exports.config={maxDuration:60};
module.exports.allowed=allowed;
