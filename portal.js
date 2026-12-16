let token=sessionStorage.getItem('thDealerToken')||'';const login=document.querySelector('#login'),priv=document.querySelector('#private');login.onsubmit=async e=>{e.preventDefault();const s=document.querySelector('#status');try{const r=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(login)))});const d=await r.json();if(!r.ok)throw Error(d.message);if(d.role==='admin'){sessionStorage.setItem('thAdminToken',d.token);location.href='/tools.html';return;}token=d.token;sessionStorage.setItem("thDealerToken",token);login.reset();await activate()}catch(e){s.textContent=e.message}};document.querySelector('#logout').onclick=()=>{token='';lastFiles='';pricing=null;sessionStorage.removeItem("thDealerToken");sessionStorage.removeItem("thDraft");sessionStorage.removeItem("thCart");priv.hidden=true;document.body.classList.remove("dealer-active");login.hidden=false;document.querySelector('#upload')?.reset()};async function credit(action,body={}){const r=await fetch('/api/credits',{method:action==='summary'?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(action==='summary'?{}:{body:JSON.stringify({action,...body})})});const d=await r.json();if(!r.ok){const e=Error(d.message||'Request failed');e.status=r.status;if((r.status===401||r.status===403)&&token)sessionFailure(e);throw e;}return d;}
const w=id=>document.getElementById(id);let balance=0,lastFiles="",pricing=null;function line(root,text){const p=document.createElement('p');p.textContent=text;root.append(p);return p;}async function refreshWallet(){if(w('stat-balance')){const d=await credit('dealer-stats');for(const k of ['balance','submitted','returned','pending','purchased','used'])w('stat-'+k).textContent=Number(d[k]).toLocaleString('en-GB',{maximumFractionDigits:2});w('dashboard-status').textContent='Updated '+new Date().toLocaleTimeString();return;}const d=await credit('summary');if(!pricing||w('package-grid'))pricing=await credit('pricing');if(w('package-grid'))await loadPackages();balance=d.balance;if(w('balance'))w('balance').textContent=balance+' credits';if(w('ledger')){w('ledger').replaceChildren();for(const l of d.ledger)line(w('ledger'),l.delta+' · '+l.reason+' · '+new Date(l.created_at).toLocaleString());}if(w('file-list')&&JSON.stringify(d.orders)!==lastFiles){lastFiles=JSON.stringify(d.orders);renderFiles(d.orders);}}

async function loadPackages(){const root=w('package-grid');root.replaceChildren();const d=await credit('packages');renderBanners(d.promotions);w('credit-price').textContent=`Standard price £${(d.unit_pence/100).toFixed(2)} per credit ${d.vat_enabled?'including VAT':'— no VAT charged'}`;for(const p of d.packages.sort((a,b)=>a.quantity-b.quantity)){const card=document.createElement('article');card.className='package-card';root.append(card);line(card,p.quantity+' credits');line(card,p.discount?'Bulk saving '+p.discount+'%':'Standard package');const amount=Math.round(d.unit_pence*p.quantity*(1-p.discount/100));line(card,'£'+(amount/100).toFixed(2)).className='package-price';const btn=document.createElement('button');btn.textContent='Add to Cart';btn.className='cart-add';card.append(btn);btn.onclick=()=>{const items=readCart();if(items.length>=30||items.reduce((a,b)=>a+b,0)+p.quantity>1000){w('wallet-status').textContent='Cart limit: 1000 credits / 30 packages.';return;}writeCart([...items,p.quantity]);updateCart();w('wallet-status').textContent=p.quantity+' credits added to cart.';};const buy=document.createElement('button');buy.textContent='Buy Now';buy.onclick=()=>location.href='/checkout.html?items='+p.quantity;card.append(buy);}updateCart();}if(w('package-grid'))w('reload').onclick=()=>refreshWallet().catch(e=>w('wallet-status').textContent=e.message);
function showWorkspace(){w('session-loading').hidden=true;login.hidden=true;priv.hidden=false;document.body.classList.add('dealer-active');}
function sessionFailure(e){if(e.status===401||e.status===403){w('logout').click();w('status').textContent=e.message;return;}const status=w('dashboard-status')||w('wallet-status')||w('checkout-status')||w('config-status')||w('result');if(status)status.textContent='Unable to load account data. Retry or refresh the page.';}
async function activate(){showWorkspace();const status=w('dashboard-status')||w('wallet-status')||w('checkout-status')||w('config-status');if(status)status.textContent='Loading account data…';try{await refreshWallet();if(!token)return;await configurePricing();if(w('checkout-form'))await initCheckout();if(status&&status.textContent==='Loading account data…')status.textContent='';}catch(e){sessionFailure(e);}}
function restore(){w('session-loading').hidden=true;w('session-retry').hidden=true;if(!token){priv.hidden=true;login.hidden=false;return;}activate();}
w('session-retry').onclick=restore;restore();
if(w('upload')){
 const zone=w('dropzone'),fi=w('file'),form=w('upload'),btn=w('submit-request');
 let generation=0,ready=null,busy=false;
 function display(state,title,message,retry=false){const panel=w('ecu-result');panel.hidden=false;panel.dataset.state=state;w('ecu-detected').textContent=title;w('ecu-message').textContent=message;w('ecu-retry').hidden=!retry;w('ecu-details').replaceChildren();}
 function reset(){generation++;ready=null;busy=false;btn.disabled=true;w('ecu-result').hidden=true;w('filename').textContent='Drag and drop your original file here';w('filesize').textContent='or click to browse · Maximum 16 MB';w('result').textContent='';}
 async function show(){reset();const f=fi.files[0];if(!f)return;const current=generation;const active=()=>current===generation&&fi.files[0]===f;w('filename').textContent=f.name;w('filesize').textContent=(f.size/1048576).toFixed(2)+' MB';
 if(!f.size||f.size>16777216){display('error','Invalid BIN file','Choose a non-empty ECU file up to 16 MB.');return;}
 busy=true;display('pending','Uploading BIN…','Your original file is being uploaded privately.');
 try{const p=await credit('prepare');if(!active())return;const r=await fetch(p.url,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:f});if(!active())return;if(!r.ok)throw Error('Upload failed');display('pending','Detecting ECU…','Scanning the uploaded binary for ECU identification markers.');const check=await credit('validate-file',{order:p.order});if(!active())return;if(check.status!=='review'){display('error','BIN validation failed',check.message||'File could not be validated.');return;}
 ready={file:f,order:p.order,check};const known=check.confidence!=='unknown'&&check.controller&&!check.controller.startsWith('Unknown');display(known?'detected':'review',known?(check.confidence==='marker match'?'ECU markers matched: '+check.markers.join(', '):'Detected ECU: '+check.controller):'Detected ECU: Unknown',check.message);const rows=[['File size',check.size?.toLocaleString()+' bytes'],['ECU matched markers',check.markers?.join(', ')||'None found'],['Software identifiers',check.software?.join(', ')||'None found']];for(const [label,value] of rows){if(!value)continue;const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;w('ecu-details').append(dt,dd);}btn.disabled=false;
 }catch(e){if(active())display('error','ECU check unavailable',e.message||'Upload or detection failed.',true);}finally{if(active())busy=false;}}
 fi.onchange=show;w('ecu-retry').onclick=show;zone.ondragover=e=>e.preventDefault();zone.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length===1){fi.files=e.dataTransfer.files;show()}};form.addEventListener('reset',reset);reset();
 w('regform').addEventListener('submit',()=>form.elements.registration.value=w('regform').elements.registration.value);
 form.onsubmit=async e=>{e.preventDefault();if(busy||!ready||ready.file!==fi.files[0]){w('result').textContent='Wait for the BIN upload and ECU check to finish.';return;}btn.disabled=true;try{const vehicle=vehicleDetails();const d=new FormData(form);d.delete('file');sessionStorage.setItem('thDraft',JSON.stringify({order:ready.order,details:{...Object.fromEntries(d),...vehicle,controller:ready.check.controller,transmission:d.get('transmission'),filename:ready.file.name}}));location.href='/configure.html'}catch(e){w('result').textContent=e.message;btn.disabled=false}};
}
async function configurePricing(){
 if(!w('stages')||!pricing)return;
 w('extras').replaceChildren();
 const draft=JSON.parse(sessionStorage.getItem('thDraft')||'null');
 if(!draft){w('config-status').textContent='Upload an original file first.';return;}
 const [opts,targets,apiOptions]=await Promise.all(['/extras.json','/performance.json','/gochip-options.json?v=328'].map(u=>fetch(u).then(r=>{if(!r.ok)throw Error('Configuration unavailable');return r.json();})));
 w('vehicle-summary').textContent=[draft.details.make,draft.details.model,draft.details.engine,draft.details.controller,draft.details.filename].join(' · ');
 for(const [group,items] of Object.entries(opts.groups)){
  const h=document.createElement('h4');h.textContent=group;w('extras').append(h);
  const grid=document.createElement('div');grid.className='extra-grid';
  for(const [id,name] of Object.entries(items)){
   const l=document.createElement('label'),c=document.createElement('input'),s=document.createElement('small');c.type='checkbox';c.value=id;
   s.textContent=(pricing.services[id]===0?'Included':'+'+pricing.services[id]+' credits')+(Object.hasOwn(apiOptions.map,id)?' · automatic if eligible':' · engineer review');
   l.append(c,document.createTextNode(name),s);grid.append(l);
  }
  w('extras').append(grid);
 }
 for(const k of ['stage1','stage2'])w('stages').querySelector('[value='+k+']').parentElement.querySelector('small').textContent=pricing.services[k]+' credits';
 function selected(){return [...w('extras').querySelectorAll('input:checked')].map(x=>x.value);}
 function priceFor(pkg,extras){return pkg==='stage3'||!pkg?0:pricing.services[pkg]+extras.reduce((a,k)=>a+pricing.services[k],0);}
 function render(){
  const pkg=document.querySelector('[name=package]:checked')?.value,economy=w('extras').querySelector('[value=economy]');
  economy.disabled=pkg!=='stage1';if(economy.disabled)economy.checked=false;
  const extras=selected(),cost=priceFor(pkg,extras),restricted=extras.some(k=>apiOptions.restrictedUse.includes(k));
  w('legal-use-box').hidden=!restricted;
  const confirmed=!restricted||(apiOptions.legalUses.includes(w('intended-use').value)&&w('confirm-use').checked);
  const fuel=String(draft.details.fuel||'').toLowerCase();
  const unsupported=extras.some(k=>!Object.hasOwn(apiOptions.map,k)), incompatible=(extras.some(k=>apiOptions.dieselOnly.includes(k))&&fuel!=='diesel')||(extras.some(k=>apiOptions.petrolOnly.includes(k))&&fuel!=='petrol');
  const needsNote=extras.includes('dtc')&&!/\b[PCBU][0-3][0-9A-F]{3}\b/i.test(w('service-note').value);
  w('routing-preview').textContent=!pkg?'Select a calibration.':pkg==='stage3'||unsupported||incompatible||needsNote||!draft.details.providerEngineId?'Engineer review required. No partial automatic order.':'Eligible for automatic processing, subject to verified ECU, vehicle and service compatibility.';
  w('summary').dataset.cost=cost;
  w('summary').textContent=!pkg?'Select a package':pkg==='stage3'?'Custom quotation · no credits deducted':`${cost} credits · £${(cost*pricing.unit_pence/120).toFixed(2)} ${pricing.vat_enabled?'excl. VAT':'— no VAT charged'}`;
  w('place-order').disabled=!pkg||!confirmed;
  const p=w('performance');p.hidden=!pkg||pkg==='stage3'||extras.includes('economy');
  if(!p.hidden){const stage=pkg==='stage1'?1:2,e=THPerformance.estimate(draft.details,targets,stage);p.innerHTML=e?THPerformance.rows(e):'<p>Contact us for performance figures.</p>';}
 }
 w('stages').onchange=render;w('extras').onchange=render;w('intended-use').onchange=()=>{w('confirm-use').checked=false;render()};w('confirm-use').onchange=render;w('service-note').oninput=render;
 w('place-order').onclick=async()=>{
  const btn=w('place-order');btn.disabled=true;
  try{
   const pkg=document.querySelector('[name=package]:checked')?.value,extras=selected(),restricted=extras.some(k=>apiOptions.restrictedUse.includes(k));
   const intendedUse=restricted?w('intended-use').value:null,legalUseConfirmed=restricted&&w('confirm-use').checked&&apiOptions.legalUses.includes(intendedUse);
   if(!pkg||restricted&&!legalUseConfirmed)throw Error('Confirm lawful intended use before submitting.');
   if(!await uiConfirm('Submit this file request?'))return;
   await credit('submit',{order:draft.order,stage:pkg,expected_credits:priceFor(pkg,extras),details:{...draft.details,extras,intendedUse,legalUseConfirmed,serviceNote:w('service-note').value.trim()}});
   sessionStorage.removeItem('thDraft');location.href='/files.html';
  }catch(e){w('config-status').textContent=e.message;}finally{render();}
 };
 render();
}

let walletPolling=false;async function pollFiles(){if(!token||priv.hidden||document.hidden||walletPolling||!w('file-list'))return;walletPolling=true;try{await refreshWallet();}catch(e){w('wallet-status').textContent='Automatic updates paused; retrying.';}finally{walletPolling=false;}}setInterval(pollFiles,10000);document.addEventListener('visibilitychange',pollFiles);

if(w('refresh-dashboard')){w('refresh-dashboard').onclick=()=>refreshWallet().catch(e=>w('dashboard-status').textContent=e.message);setInterval(()=>{if(token&&!priv.hidden&&!document.hidden)refreshWallet().catch(()=>w('dashboard-status').textContent='Updates paused; retrying.');},30000);}
