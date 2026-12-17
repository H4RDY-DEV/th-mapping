(()=>{
 const $=id=>document.getElementById(id);
 function el(tag,text,parent,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;}
 async function call(body){
  const token=(sessionStorage.getItem('thDealerToken')?null:sessionStorage.getItem('thAdminToken'));
  if(!token)throw Error('Sign in to Administration first.');
  const r=await fetch('/api/gochip/manage',{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  const d=await r.json().catch(()=>null);if(!r.ok)throw Error(d?.message||'Supplier request failed: '+r.status);return d;
 }
 function tag(parent,text,cls){el('span',text,parent,'supplier-tag '+cls);}
 async function load(){
  $('refresh').disabled=true;
  try{
   const d=await call();$('flags').replaceChildren();tag($('flags'),'Paid submission: '+(d.enabled?'enabled':'disabled'),d.enabled?'ok':'warn');tag($('flags'),'Automatic return: '+(d.autoReturn?'enabled':'disabled'),d.autoReturn?'ok':'warn');tag($('flags'),d.trialMode?(d.control?.trial_order_id?'Trial order reserved':d.trialDealerConfigured?'One-credit trial ready':'Trial dealer not configured'):'Production mode',d.trialMode?'warn':'ok');
   const warning=$('funding-alert');warning.replaceChildren();warning.hidden=!d.control?.funding_blocked&&!(d.trialMode&&d.control?.trial_order_id);if(d.control?.funding_blocked){el('h3','Supplier credits / payment required',warning);el('p','Automatic submissions are paused. Requests are routed to engineers. Check or purchase supplier credits before resuming.',warning);el('p','Alert: '+(d.control.alert_code||'payment issue')+' · '+new Date(d.control.alert_at).toLocaleString('en-GB'),warning);const link=el('a','Open supplier account',warning);link.href='https://gochiptuningfiles.com/dashboard';link.target='_blank';link.rel='noopener noreferrer';const resume=el('button','Credits replenished — resume future requests',warning);resume.onclick=async()=>{if(!confirm('Confirm supplier funding has been checked or replenished. Existing requests remain with engineers.'))return;resume.disabled=true;try{const r=await call({action:'resume-funding',confirm:'credits-replenished'});await load();$('message').textContent=r.message;}catch(e){$('message').textContent=e.message;}finally{resume.disabled=false;}};}else if(d.trialMode&&d.control?.trial_order_id){el('h3','Trial order reserved',warning);el('p','Only one trial submission is permitted. Check its result, then purchase supplier credits if required and deliberately switch to production.',warning);const link=el('a','Open supplier account',warning);link.href='https://gochiptuningfiles.com/dashboard';link.target='_blank';link.rel='noopener noreferrer';}
   $('counts').replaceChildren();
   for(const [k,v] of Object.entries(d.counts)){const tile=el('article','',$('counts'),'supplier-stat');el('small',k[0].toUpperCase()+k.slice(1),tile);el('strong',v==null?'—':Number(v).toLocaleString('en-GB'),tile);}
   $('orders').replaceChildren();
   if(!d.orders.length)el('p','No Go Chiptuning requests yet.',$('orders'));
   for(const o of d.orders){
    const a=el('article','',$('orders'),'supplier-order');
    el('h3',[o.details?.make,o.details?.model,o.details?.displayEngine||o.details?.engine].filter(Boolean).join(' ')||o.id,a);
    if(o.gochip_review_required)tag(a,'Supplier engineer assessment','warn');
    tag(a,o.stage==='stage1'?'Stage 1':o.stage==='stage2'?'Stage 2':o.stage,'');
    tag(a,o.gochip_delivery_state==='delivered'?'Returned · hash verified':o.gochip_delivery_state||'Waiting',o.gochip_delivery_state==='delivered'?'ok':o.gochip_delivery_state==='review'?'warn':'');
    el('p','Supplier: '+(o.gochip_status||'unknown')+' · '+o.gochip_state,a);
    el('p','Supplier file ID: '+(o.gochip_file_id||'Awaiting confirmation'),a);
    el('p','Supplier credits charged: '+(o.gochip_credits_charged??'Unverified'),a);if(o.gochip_services?.length)el('p','Sent service keys: '+o.gochip_services.join(', '),a);
    if(o.gochip_sha256)el('p','SHA-256: '+o.gochip_sha256,a);
    if(o.gochip_delivered_at)el('p','Delivered: '+new Date(o.gochip_delivered_at).toLocaleString('en-GB'),a);
    if(o.gochip_delivery_error)el('p',o.gochip_delivery_error,a,'supplier-error');
    if(['delivered','manual_credit'].includes(o.gochip_state))continue;
    const actions=el('div','',a,'supplier-actions');
    for(const [action,label] of [...(o.gochip_review_required&&o.gochip_sha256&&o.gochip_delivery_state==='review'?[['download-review','Download supplier file'],['approve-review','Approve & return to dealer']]:[]),['poll',d.autoReturn&&!o.gochip_review_required?'Check & return if ready':'Check supplier status'],['manual','Enable manual handling']]){
      if(action==='poll'&&!o.gochip_file_id)continue;
      if(action==='manual'&&(o.gochip_state==='submitting'||(o.gochip_delivery_state==='downloading'&&Date.now()-new Date(o.gochip_delivery_started_at).getTime()<300000)))continue;
      const b=el('button',label,actions);
      b.onclick=async()=>{
       if(action==='approve-review'&&!confirm('Confirm you have independently verified this calibration and approve release to the dealer.'))return;
       if(action==='manual'&&!confirm(o.gochip_review_required?'Confirm you have independently verified the returned calibration and reconciled it in the supplier portal. This enables manual handling but does not return a file.':'Confirm this supplier order has been reconciled in the portal. This does not cancel or refund the supplier order.'))return;
       b.disabled=true;try{const r=await call({id:o.id,action,confirm:o.id});if(r.url){location.href=r.url;return;}await load();$('message').textContent=r.message||(r.state==='delivered'?'Verified file returned to dealer.':'Supplier status: '+(r.status||r.state)+' · '+r.state);}catch(e){$('message').textContent=e.message;}finally{b.disabled=false;}
      };
    }
   }
  }catch(e){$('message').textContent=e.message;}finally{$('refresh').disabled=false;}
 }
 let correction=null,correctionBusy=false;
 const ecuStatus=$('ecu-lookup-status');
 function busy(on){correctionBusy=on;$('ecu-lookup').querySelector('button').disabled=on;$('ecu-engine-id').disabled=on;$('ecu-save').disabled=on;$('ecu-remove').disabled=on||!correction?.correction;}
 function showCorrection(d){
  correction=d;$('ecu-record').hidden=false;
  $('ecu-vehicle').textContent=d.vehicle+' · ID '+d.engineId;
  $('ecu-provider').textContent='Supplier ECU (unchanged): '+(d.supplierEcu||'Not supplied');
  $('ecu-local').textContent=d.correction?'Local ECU: '+d.correction.corrected_ecu+(d.stale?' (supplier changed; reverify before saving)':''):'No local correction';
  $('ecu-corrected').value=d.correction?.corrected_ecu||'';$('ecu-reason').value=d.correction?.reason||'';
 }
 $('ecu-engine-id').oninput=()=>{correction=null;$('ecu-record').hidden=true;};
 async function lookup(){if(correctionBusy)return;const engineId=Number($('ecu-engine-id').value);if(!Number.isSafeInteger(engineId)||engineId<=0){ecuStatus.textContent='Enter a numeric engine ID.';return;}correction=null;$('ecu-record').hidden=true;busy(true);ecuStatus.textContent='Looking up engine…';try{showCorrection(await call({action:'catalogue-ecu',engineId}));ecuStatus.textContent='Check the exact engine and ECU before changing the local reference.';}catch(e){ecuStatus.textContent=e.message;}finally{busy(false);}}
 $('ecu-lookup').onsubmit=e=>{e.preventDefault();lookup();};
 async function saveCorrection(clear=false){
  if(!correction||correctionBusy)return;
  const engineId=correction.engineId;
  const ecu=clear?null:$('ecu-corrected').value.trim(),reason=$('ecu-reason').value.trim();
  if(!clear&&(!ecu||!reason)){ecuStatus.textContent='Enter the independently verified ECU and reason.';return;}
  if(!confirm((clear?'Remove local correction for ':'Save local ECU correction for ')+correction.vehicle+'? Supplier ECU and engine ID stay unchanged.'))return;
  busy(true);try{showCorrection(await call({action:'correct-ecu',engineId,ecu,reason,confirm:engineId}));ecuStatus.textContent=clear?'Local correction removed.':'Local ECU reference saved. Supplier mismatches still require engineer assessment.';}catch(e){ecuStatus.textContent=e.message;}finally{busy(false);}
 }
 $('ecu-save-form').onsubmit=e=>{e.preventDefault();saveCorrection();};$('ecu-remove').onclick=()=>saveCorrection(true);
 const initialId=new URLSearchParams(location.search).get('engineId');if(initialId&&/^\d+$/.test(initialId)){$('ecu-engine-id').value=initialId;lookup();}
 $('refresh').onclick=load;load();
})();
