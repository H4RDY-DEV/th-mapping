const messages={signup_disabled:'New registrations are disabled. Please contact support.',email_provider_disabled:'Email signup is disabled. Please contact support.',over_email_send_rate_limit:'Email sending limit reached. Please try again later.',over_request_rate_limit:'Too many requests. Please try again later.',weak_password:'Your password does not meet the account security requirements.',email_address_invalid:'Please enter a valid email address.',email_address_not_authorized:'Email delivery to this address is not enabled. Please contact support.',validation_failed:'Please check your email address and password.',captcha_failed:'Registration security check failed. Please contact support.',unexpected_failure:'Registration service failed. Please contact support.'};
module.exports=async(req,res)=>{
res.setHeader('Cache-Control','no-store');
if(req.method!=='POST')return res.status(405).end();
const b=req.body||{};const keys=['name','business','email','phone','address','password'];
if(keys.some(k=>typeof b[k]!=='string'||!b[k].trim()||b[k].length>500)||b.password.length<8)return res.status(400).json({message:'Complete all required fields; password must be at least 8 characters.'});
const url=process.env.SUPABASE_URL?.trim().replace(/\/+$/,'');const key=process.env.SUPABASE_ANON_KEY?.trim();
if(!url||!key)return res.status(503).json({message:'Registration is not configured yet.'});
try{
const r=await fetch(url+'/auth/v1/signup',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email:b.email.trim(),password:b.password,data:{first_name:String(b.firstName||'').slice(0,49),last_name:String(b.lastName||'').slice(0,50),name:b.name,business:b.business,phone:b.phone,address:b.address,website:String(b.website||'').slice(0,500)}})});
if(!r.ok){const d=await r.json().catch(()=>({}));const raw=d.error_code||d.code||'';const code=typeof raw==='string'&&/^[a-z0-9_]{1,80}$/.test(raw)?raw:'unknown';console.error('Supabase signup rejected',{status:r.status,code});
if(['user_already_exists','email_exists'].includes(code))return res.json({message:'If your application can be registered, check your email for next steps. Existing applicants can sign in or contact support.'});
const message=messages[code]||(r.status===401||r.status===403?'Registration authentication failed. Please contact support.':r.status===429?'Too many registration attempts. Please try again later.':'Registration failed. Please contact support.');
return res.status(r.status===429?429:r.status>=500||r.status===401?503:400).json({message,code});}
return res.json({message:'Application submitted. Check your email if confirmation is required. Dealer access remains locked until administrator approval.'});
}catch{console.error('Supabase signup connection failed');return res.status(502).json({message:'Registration service unavailable. Please try again later.'});}};
