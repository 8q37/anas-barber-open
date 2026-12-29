import {translations} from './translations.mjs';
import {SERVICES,formatServicePrice,escapeHTML as esc,baghdadToday,addDays,normalizePhone,validateStep,validAppointment,formatDate} from './booking-model.mjs';
const $=(selector,root=document)=>root.querySelector(selector);
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
let lang='ar';try{if(localStorage.getItem('anas-barber-language')==='en')lang='en';}catch{}
const t=key=>translations[lang][key]||translations.ar[key]||key;
const icon=id=>`<svg aria-hidden="true"><use href="#i-${id}"/></svg>`;
const dialog=$('#booking-dialog'),panel=$('#booking-panel'),error=$('#booking-error');
const themeButton=$('#themeBtn');
let lastFocus=null;
let step=0,saving=false,requestReady=false,savedRequest=null,holdTimer=null;
let details={service:'',date:'',time:'',name:'',phone:'',notes:''};
let availability={date:'',times:[],status:'idle'},availabilityController=null,availabilitySequence=0;
let requestKey='',requestSignature='',attemptedSave=false,lastStatusAt=0,statusInFlight=false,lastExpiryAsked='';
const serviceName=id=>t(`${id}Name`);
const serviceDescription=id=>['vvip','vip'].includes(id)?t(`${id}Desc`):'';
function syncTheme(){
 const dark=document.documentElement.dataset.theme!=='light';document.documentElement.dataset.theme=dark?'dark':'light';
 themeButton?.setAttribute('aria-pressed',String(dark));themeButton?.setAttribute('aria-label',t(dark?'themeLight':'themeDark'));
 $('meta[name="theme-color"]')?.setAttribute('content',dark?'#111112':'#f2efe8');
}
function initTheme(){syncTheme();themeButton?.addEventListener('click',()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='light'?'dark':'light';try{localStorage.setItem('anas-barber-theme',document.documentElement.dataset.theme);}catch{}syncTheme();});}
function applyLanguage(){
 document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';$$('[data-i18n]').forEach(el=>el.innerHTML=t(el.dataset.i18n));
 $('#language').textContent=lang==='ar'?'EN':'عربي';$('#language').setAttribute('aria-label',lang==='ar'?'Switch to English':'التبديل إلى العربية');
 $('#menu-toggle').setAttribute('aria-label',t($('#mobile-nav').hidden?'menuOpen':'menuClose'));$$('[data-close]').forEach(el=>el.setAttribute('aria-label',t('close')));
 document.title='Anas Barber';$$('.brand').forEach(el=>el.setAttribute('aria-label',lang==='ar'?'Anas Barber — الرئيسية':'Anas Barber — Home'));
 $('.desktop-nav')?.setAttribute('aria-label',lang==='ar'?'التنقل الرئيسي':'Main navigation');$('#mobile-nav').setAttribute('aria-label',lang==='ar'?'التنقل':'Navigation');
 $$('[data-price-key]').forEach(el=>el.textContent=formatServicePrice(el.dataset.priceKey,lang));$('.progress-track').setAttribute('aria-label',lang==='ar'?'خطوات طلب الحجز':'Booking request steps');
 $$('[data-alt-key]').forEach(el=>el.alt=t(el.dataset.altKey));syncTheme();if(dialog.open)renderBooking();
}
$('#language').addEventListener('click',()=>{captureFields();lang=lang==='ar'?'en':'ar';try{localStorage.setItem('anas-barber-language',lang);}catch{}applyLanguage();});
function toggleMenu(force){const nav=$('#mobile-nav'),open=force??nav.hidden;nav.hidden=!open;$('#menu-toggle').setAttribute('aria-expanded',String(open));$('#menu-toggle').setAttribute('aria-label',t(open?'menuClose':'menuOpen'));}
$('#menu-toggle').addEventListener('click',()=>toggleMenu());$$('#mobile-nav a').forEach(a=>a.addEventListener('click',()=>toggleMenu(false)));
 document.addEventListener('keydown',event=>{if(event.key==='Escape')toggleMenu(false);});document.addEventListener('click',event=>{if(!event.target.closest('.site-header'))toggleMenu(false);});
function openDialog(el){lastFocus=document.activeElement;el.showModal();document.body.classList.add('modal-open');}
function closeDialog(el){if(el===dialog)captureFields();el.close();document.body.classList.remove('modal-open');lastFocus?.focus();}
$$('dialog').forEach(el=>{ $$('[data-close]',el).forEach(button=>button.addEventListener('click',()=>closeDialog(el)));el.addEventListener('cancel',()=>{if(el===dialog)captureFields();});el.addEventListener('click',event=>{if(event.target===el){const box=el.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closeDialog(el);}});el.addEventListener('close',()=>{if(el===dialog)clearInterval(holdTimer);document.body.classList.remove('modal-open');lastFocus?.focus();});});
function resetRequest(){clearInterval(holdTimer);holdTimer=null;lastStatusAt=0;lastExpiryAsked='';requestReady=false;savedRequest=null;requestKey='';requestSignature='';attemptedSave=false;step=0;details={service:'',date:'',time:'',name:'',phone:'',notes:''};}
function openBooking(service){toggleMenu(false);if(requestReady){renderBooking();openDialog(dialog);refreshSavedStatus(true);return;}if(service){details.service=service;step=0;}renderBooking();openDialog(dialog);if(step===1&&details.date)loadAvailability(details.date);}
$$('[data-book]').forEach(button=>button.addEventListener('click',()=>openBooking()));$$('[data-service]').forEach(button=>button.addEventListener('click',()=>openBooking(button.dataset.service)));
function captureFields(){if(!dialog.open)return;if(step===1&&$('#appointment-date'))details.date=$('#appointment-date').value;if(step===2&&$('#customer-name')){details.name=$('#customer-name').value;details.phone=$('#customer-phone').value;details.notes=$('#customer-notes').value;}}
function field(label,id,type,value,extra=''){return `<label class="field" for="${id}"><span>${t(label)}</span><input id="${id}" type="${type}" value="${esc(value)}" ${extra}></label>`;}
async function requestJSON(url,options={}){
 const controller=new AbortController(),abort=()=>controller.abort();if(options.signal?.aborted)controller.abort();else options.signal?.addEventListener('abort',abort,{once:true});
 const timeout=setTimeout(()=>controller.abort(),15000);
 try{
  let response;try{response=await fetch(url,{credentials:'same-origin',...options,signal:controller.signal});}catch(cause){if(options.signal?.aborted)throw cause;throw Object.assign(new Error(t('networkError')),{code:'network_error'});}
  let result;try{result=await response.json();}catch{throw Object.assign(new Error(t('availabilityError')),{code:'invalid_response'});}
  if(!response.ok)throw Object.assign(new Error(result.message||t('serverError')),{code:result.error||'server_error',status:response.status});return result;
 }finally{clearTimeout(timeout);options.signal?.removeEventListener('abort',abort);}
}
function syncBookingButtons(){const next=$('#booking-next');next.disabled=saving||(step===1&&(!details.time||availability.status!=='ready'||availability.date!==details.date||!availability.times.includes(details.time)||!validAppointment(details.date,details.time)));$('#booking-back').disabled=saving;}
function renderAvailability(){
 const status=$('#availability-status'),grid=$('#availability-times'),retry=$('#availability-retry');if(!status||!grid)return;
 const state=availability.date===details.date?availability:{date:details.date,times:[],status:'idle'};
 status.textContent=t(!details.date?'selectDateFirst':state.status==='loading'?'availabilityLoading':state.status==='error'?'availabilityError':state.status==='ready'&&state.times.length===0?'availabilityEmpty':'availabilityHint');
 status.classList.toggle('availability-empty',state.status==='ready'&&state.times.length===0);retry.hidden=state.status!=='error';
 grid.innerHTML=state.times.map(time=>{const disabled=state.status!=='ready'||!validAppointment(details.date,time);return `<button type="button" class="time-option slot${details.time===time&&!disabled?' selected':''}" aria-pressed="${details.time===time&&!disabled}" data-time="${time}" ${disabled?'disabled':''}>${time}</button>`;}).join('');
 grid.setAttribute('aria-busy',String(state.status==='loading'));
 $$('[data-time]',grid).forEach(button=>button.addEventListener('click',()=>{details.time=button.dataset.time;error.textContent='';renderAvailability();loadAvailability(details.date);}));syncBookingButtons();
}
async function loadAvailability(date){
 availabilityController?.abort();const sequence=++availabilitySequence;
 if(!date){availability={date:'',times:[],status:'idle'};renderAvailability();return null;}
 availabilityController=new AbortController();const previous=availability.date===date?availability.times:[];availability={date,times:previous,status:'loading'};renderAvailability();
 try{
  const result=await requestJSON(`/api/availability?date=${encodeURIComponent(date)}`,{signal:availabilityController.signal,cache:'no-store'});
  if(sequence!==availabilitySequence)return null;if(result.date!==date||!Array.isArray(result.times))throw new Error('Invalid availability response');
  const times=[...new Set(result.times.filter(time=>typeof time==='string'&&validAppointment(date,time)))].sort();availability={date,times,status:'ready'};
  if(step===1&&details.date===date&&details.time&&!times.includes(details.time)){details.time='';error.textContent=t('slotChanged');}
  renderAvailability();return times;
 }catch(cause){if(cause.name==='AbortError'||sequence!==availabilitySequence)return null;availability={date,times:[],status:'error'};renderAvailability();return null;}
}
function renderBooking(){
 error.textContent='';$$('.progress-track>div').forEach((el,index)=>{el.classList.toggle('active',index===step);el.classList.toggle('complete',index<step);if(index===step)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
 const back=$('#booking-back'),next=$('#booking-next');back.hidden=step===0||requestReady;next.hidden=requestReady;next.innerHTML=`<span>${t(saving?'savingRequest':step===3?'sendRequest':'next')}</span>${icon(step===3?'check':'arrow')}`;
 if(requestReady){renderSavedRequest();return;}
 if(step===0){
  panel.innerHTML=`<h3 class="panel-heading">${t('chooseService')}</h3><div class="booking-services">${SERVICES.map(id=>`<label class="service-choice"><input type="radio" name="service" value="${id}" ${details.service===id?'checked':''} required><span class="service-choice-copy"><strong>${serviceName(id)}</strong>${serviceDescription(id)?`<small>${serviceDescription(id)}</small>`:''}</span><span class="booking-price">${formatServicePrice(id,lang)}</span></label>`).join('')}</div><div class="barber-note"><span class="barber-avatar"><img src="/assets/anas-profile.jpg" alt="${esc(t('profilePhotoAlt'))}" width="40" height="40"></span><strong>${t('barberName')}</strong><small>${t('openingHoursShort')}</small></div>`;
  $$('input[name=service]',panel).forEach(input=>input.addEventListener('change',()=>{details.service=input.value;error.textContent='';}));
 }else if(step===1){
  const today=baghdadToday(),locale=lang==='ar'?'ar-IQ':'en-GB';
  panel.innerHTML=`<h3 class="panel-heading">${t('chooseDate')}</h3><div class="date-grid">${Array.from({length:8},(_,index)=>{const iso=addDays(today,index),date=new Date(iso+'T12:00:00+03:00'),weekday=index===0?t('today'):index===1?t('tomorrow'):new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'Asia/Baghdad'}).format(date);return `<button type="button" class="date-option ${details.date===iso?'selected':''}" data-date="${iso}" aria-pressed="${details.date===iso}"><span>${weekday}</span><strong>${date.getUTCDate()}</strong><span>${new Intl.DateTimeFormat(locale,{month:'short',timeZone:'Asia/Baghdad'}).format(date)}</span></button>`;}).join('')}</div>${field('dateLabel','appointment-date','date',details.date,`min="${today}" max="${addDays(today,90)}" required`)}<p class="panel-note">${t('preferredTime')}</p><p class="availability-status" id="availability-status" aria-live="polite"></p><button type="button" class="availability-retry button button-outline" id="availability-retry" hidden>${t('retryAvailability')}</button><div class="time-grid" id="availability-times" role="group" aria-label="${esc(t('timeLabel'))}"></div>`;
  const chooseDate=date=>{details.date=date;details.time='';$('#appointment-date').value=date;$$('[data-date]',panel).forEach(button=>{button.classList.toggle('selected',button.dataset.date===date);button.setAttribute('aria-pressed',String(button.dataset.date===date));});error.textContent='';loadAvailability(date);};
  $$('[data-date]',panel).forEach(button=>button.addEventListener('click',()=>chooseDate(button.dataset.date)));$('#appointment-date').addEventListener('change',()=>chooseDate($('#appointment-date').value));$('#availability-retry').addEventListener('click',()=>loadAvailability(details.date));renderAvailability();
 }else if(step===2){
  panel.innerHTML=`<h3 class="panel-heading">${t('chooseDetails')}</h3>${field('nameLabel','customer-name','text',details.name,`autocomplete="name" placeholder="${esc(t('namePlaceholder'))}" maxlength="60" required`)}${field('phoneLabel','customer-phone','tel',details.phone,`autocomplete="tel" inputmode="tel" dir="ltr" placeholder="${esc(t('phonePlaceholder'))}" maxlength="24" required`)}<label class="field" for="customer-notes"><span>${t('notesLabel')} <small>(${t('optional')})</small></span><textarea id="customer-notes" maxlength="400" placeholder="${esc(t('notesPlaceholder'))}">${esc(details.notes)}</textarea></label>`;$$('input,textarea',panel).forEach(input=>input.addEventListener('input',()=>{error.textContent='';input.removeAttribute('aria-invalid');}));
 }else{
  const rows=[['summaryService',serviceName(details.service)],['summaryPrice',formatServicePrice(details.service,lang)],...(serviceDescription(details.service)?[['summaryIncludes',serviceDescription(details.service)]]:[]),['summaryBarber',t('barberName')],['summaryDate',formatDate(details.date,lang)],['summaryTime',`${details.time} · ${t('timeZone')}`],['summaryName',details.name.trim()],['summaryPhone',normalizePhone(details.phone)],...(details.notes.trim()?[['summaryNotes',details.notes.trim()]]:[])];
  panel.innerHTML=`<h3 class="panel-heading">${t('reviewTitle')}</h3><div class="summary">${rows.map(([key,value])=>`<div class="summary-row"><span>${t(key)}</span><strong class="${key==='summaryNotes'?'summary-notes':''}" ${key==='summaryPhone'?'dir="ltr"':''}>${esc(value)}</strong></div>`).join('')}</div><p class="summary-note">${t('requestNote')}</p>`;
 }syncBookingButtons();
}
function requestFollowup(){return savedRequest.whatsappUrl?`<a class="button receipt-whatsapp" href="${esc(savedRequest.whatsappUrl)}" target="_blank" rel="noopener noreferrer">${t('receiptFollowup')}${icon('wa')}</a>`:'';}
function renderSavedRequest(){
 clearInterval(holdTimer);holdTimer=null;
 const reference=`<p class="request-reference">${t('bookingReference')}: <strong dir="ltr">${esc(savedRequest.reference)}</strong></p>`;
 if(savedRequest.status!=='pending'){
  const confirmed=savedRequest.status==='confirmed',cancelled=savedRequest.status==='cancelled';
  panel.innerHTML=`<div class="ready-state"><h3 class="panel-heading">${t(confirmed?'bookingConfirmed':cancelled?'bookingCancelled':'holdExpired')}</h3>${reference}<p class="panel-note">${t(confirmed?'bookingConfirmedBody':cancelled?'bookingCancelledBody':'holdExpiredBody')}</p>${requestFollowup()}${!confirmed?`<button type="button" class="button button-outline" id="restart-booking">${t('restartBooking')}</button>`:''}</div>`;
  $('#restart-booking')?.addEventListener('click',()=>{resetRequest();renderBooking();focusPanel();});return;
 }
 const deposit=savedRequest.deposit,amount=`${new Intl.NumberFormat('en-US').format(deposit.amount)} ${lang==='ar'?'د.ع.':'IQD'}`;
 panel.innerHTML=`<div class="ready-state"><h3 class="panel-heading">${t('requestSaved')}</h3><p class="panel-note">${t('pendingConfirmation')}</p>${reference}<div class="payment-card"><div class="payment-card-head"><h4>${t('depositTitle')}</h4><strong>${esc(amount)}</strong></div><p class="hold-countdown"><span>${t('holdRemaining')}</span> <time id="hold-remaining" dir="ltr" aria-live="off"></time></p><div id="payment-details"><p class="panel-note">${t('paymentInstruction')}</p><label class="field" for="payment-account"><span>${t('paymentAccount')} · ${esc(deposit.provider)}</span><input id="payment-account" type="text" value="${esc(deposit.account)}" dir="ltr" readonly></label><button type="button" class="button button-outline copy-account" id="copy-account">${t('copyAccount')}</button><p class="copy-status" id="copy-status" role="status"></p><p class="panel-note">${t('depositManualNote')}</p>${savedRequest.whatsappUrl?`<a class="button receipt-whatsapp" href="${esc(savedRequest.whatsappUrl)}" target="_blank" rel="noopener noreferrer">${t('receiptWhatsapp')}${icon('wa')}</a>`:''}</div><div id="hold-expired" hidden><h4>${t('statusChecking')}</h4><p class="panel-note" id="hold-status-note">${t('statusCheckingBody')}</p><button type="button" class="button button-outline" id="retry-hold-status" hidden>${t('retryStatus')}</button>${requestFollowup()}</div></div></div>`;
 if (deposit.account === 'DEMO' && !savedRequest.whatsappUrl) {
   const message = document.createElement('p');
   message.className = 'panel-note';
   message.setAttribute('role', 'status');
   message.textContent = lang === 'ar'
     ? 'حجز تجريبي فقط. لا تُحوّل أي مبلغ. يمكنك تجربة تأكيد الحجز من لوحة الإدارة.'
     : 'Demo booking only. Do not transfer money. Try confirming this booking in the admin dashboard.';
   $('#payment-details').replaceChildren(message);
   $('.payment-card-head', panel).hidden = true;
 } else $('#copy-account').addEventListener('click',async()=>{if(Date.parse(savedRequest.expiresAt)<=Date.now())return;try{await navigator.clipboard.writeText(String(deposit.account));$('#copy-status').textContent=t('accountCopied');}catch{$('#payment-account').focus();$('#payment-account').select();$('#copy-status').textContent=t('copyFailed');}});
 $('#retry-hold-status').addEventListener('click',()=>refreshSavedStatus(true));
 updateHoldCountdown();holdTimer=setInterval(()=>{updateHoldCountdown();if(dialog.open&&!document.hidden&&Date.now()-lastStatusAt>=20000)refreshSavedStatus();},1000);
}
function updateHoldCountdown(){
 const output=$('#hold-remaining');if(!requestReady||!savedRequest||savedRequest.status!=='pending'||!output)return;
 const remaining=Math.max(0,Math.ceil((Date.parse(savedRequest.expiresAt)-Date.now())/1000)),ended=remaining===0;
 output.textContent=`${String(Math.floor(remaining/60)).padStart(2,'0')}:${String(remaining%60).padStart(2,'0')}`;
 $('#payment-details').hidden=ended;$('#hold-expired').hidden=!ended;
 if(ended){$('#hold-status-note').textContent=t(savedRequest.statusError?'statusUnavailable':'statusCheckingBody');$('#retry-hold-status').hidden=!savedRequest.statusError;if(lastExpiryAsked!==savedRequest.expiresAt&&dialog.open&&!document.hidden){lastExpiryAsked=savedRequest.expiresAt;refreshSavedStatus(true);}}
}
async function refreshSavedStatus(force=false){
 if(!requestReady||!savedRequest||!requestKey||statusInFlight||!dialog.open||document.hidden||(!force&&savedRequest.status!=='pending'))return;
 const id=savedRequest.id,key=requestKey;statusInFlight=true;lastStatusAt=Date.now();
 try{
  const result=await requestJSON(`/api/bookings/${encodeURIComponent(id)}/status`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestKey:key})});
  if(!requestReady||savedRequest?.id!==id||requestKey!==key)return;
  if(result.id!==id||!['pending','confirmed','cancelled','expired'].includes(result.status)||(result.status==='pending'&&!Number.isFinite(Date.parse(result.expiresAt))))throw new Error('Invalid booking status');
  const previous=savedRequest.status;savedRequest={...savedRequest,status:result.status,expiresAt:result.expiresAt,statusError:false};
  if(previous!==result.status)renderBooking();else updateHoldCountdown();
 }catch{if(requestReady&&savedRequest?.id===id){savedRequest.statusError=true;updateHoldCountdown();}}
 finally{statusInFlight=false;}
}
function focusPanel(){const heading=$('.panel-heading',panel);if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}dialog.scrollTo({top:0,behavior:'instant'});}
$('#booking-back').addEventListener('click',()=>{captureFields();if(step>0)step--;renderBooking();focusPanel();if(step===1&&details.date)loadAvailability(details.date);});
function bookingPayload(){return {service:details.service,date:details.date,time:details.time,name:details.name.trim(),phone:normalizePhone(details.phone),notes:details.notes.trim(),lang};}
function safeWhatsappUrl(value){try{const url=new URL(value);return url.protocol==='https:'&&['wa.me','api.whatsapp.com'].includes(url.hostname)?url.href:'';}catch{return '';}}
async function saveRequest(){
 const payload=bookingPayload(),signature=JSON.stringify({...payload,lang:undefined});if(signature!==requestSignature){requestSignature=signature;requestKey=crypto.randomUUID();attemptedSave=false;}
 saving=true;renderBooking();
 try{
  const times=await loadAvailability(details.date);if(!times)throw new Error(t('availabilityError'));
  if(!times.includes(details.time)&&!attemptedSave){step=1;details.time='';renderBooking();error.textContent=t('slotChanged');return;}
  attemptedSave=true;
  const result=await requestJSON('/api/bookings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,requestKey})});
  if(!result.id||!result.reference||!['pending','confirmed'].includes(result.status)||(result.status==='pending'&&(!result.deposit||result.deposit.amount!==5000||!result.deposit.account||!Number.isFinite(Date.parse(result.expiresAt)))))throw new Error(t('serverError'));
  savedRequest={...result,whatsappUrl:safeWhatsappUrl(result.whatsappUrl),statusError:false};lastStatusAt=Date.now();requestReady=true;renderBooking();focusPanel();
 }catch(cause){
  if(cause.status===409){step=1;details.time='';attemptedSave=false;renderBooking();await loadAvailability(details.date);error.textContent=t('slotChanged');}
  else if(cause.status===410){requestSignature='';requestKey='';attemptedSave=false;error.textContent=t('requestExpired');}
  else error.textContent=cause.code==='network_error'?t('networkError'):t('saveError');
 }finally{saving=false;if(!requestReady){$('#booking-next').innerHTML=`<span>${t(step===3?'sendRequest':'next')}</span>${icon(step===3?'check':'arrow')}`;syncBookingButtons();}}
}
$('#booking-form').addEventListener('submit',async event=>{
 event.preventDefault();if(saving||requestReady)return;captureFields();const failure=validateStep(step,details);
 if(failure){error.textContent=t(failure);const target={serviceRequired:'input[name=service]',dateRequired:'#appointment-date',timeRequired:'#availability-times',invalidDate:'#availability-times',hoursRequired:'#availability-times',nameRequired:'#customer-name',phoneRequired:'#customer-phone'}[failure],input=target?$(target,panel):null;if(input){input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby','booking-error');if(input.matches('input'))input.focus();}return;}
 if(step===1&&(availability.status!=='ready'||availability.date!==details.date||!availability.times.includes(details.time))){error.textContent=t('availabilityError');return;}
 if(step<3){step++;renderBooking();focusPanel();if(step===1&&details.date)loadAvailability(details.date);return;}
 for(let index=0;index<3;index++){const issue=validateStep(index,details);if(issue){step=index;renderBooking();error.textContent=t(issue);if(step===1&&details.date)loadAvailability(details.date);return;}}await saveRequest();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden||!dialog.open)return;if(requestReady)refreshSavedStatus(true);else if(step===1&&details.date&&!saving)loadAvailability(details.date);});
$$('.look-card').forEach(card=>card.addEventListener('click',()=>{const image=$('#lightbox-image');image.src=card.dataset.image;image.alt=t($('img',card).dataset.altKey);$('#lightbox-caption').textContent=t(card.dataset.look);openDialog($('#lightbox'));}));
$('#privacy-button').addEventListener('click',()=>openDialog($('#privacy-dialog')));$('#year').textContent=new Date().getFullYear();applyLanguage();initTheme();
