import {baghdadToday,addDays,escapeHTML as esc,formatServicePrice,formatDate} from './booking-model.mjs';
const $=(selector,root=document)=>root.querySelector(selector);
const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
const workspace=$('#workspace'),authPanel=$('#auth-panel'),sessionPanel=$('#session-panel');
const names={vvip:'حلاقة VVIP',vip:'حلاقة VIP',hair:'حلاقة عادية',styling:'تحديد وتسريحة شعر'};
const state={session:null,date:baghdadToday(),bookings:[],blocks:[],busy:false,loading:false};
let dayController=null,daySequence=0,rescheduleController=null,rescheduleSequence=0,rescheduleBooking=null,rescheduleBusy=false;
const fragment=new URLSearchParams(location.hash.slice(1));
let setupToken=fragment.get('setup')||fragment.get('token')||'';
if(setupToken)history.replaceState(null,'',location.pathname+location.search);
function notify(message,type='success'){const notice=$('#notice');notice.textContent=message;notice.className='notice '+type;notice.hidden=false;notice.setAttribute('role',type==='error'?'alert':'status');}
function clearNotice(){$('#notice').hidden=true;$('#notice').textContent='';}
async function api(path,options={}){
 const method=options.method||'GET',init={method,credentials:'same-origin',cache:'no-store',signal:options.signal};
 if(method!=='GET'){init.headers={'Content-Type':'application/json'};init.body=JSON.stringify(options.body??{});}
 let response;try{response=await fetch(path,init);}catch(cause){if(cause.name==='AbortError')throw cause;throw new Error('تعذر الاتصال بالخدمة. يرجى إعادة المحاولة.');}
 let value;try{value=await response.json();}catch{throw new Error('خدمة الإدارة غير متاحة مؤقتاً. يرجى إعادة المحاولة.');}
 if(!response.ok)throw Object.assign(new Error(value.message||'تعذر تنفيذ الطلب.'),{status:response.status,code:value.error});return value;
}
function busy(value){state.busy=value;workspace.setAttribute('aria-busy',String(value));$('#admin-date').disabled=value;$('#refresh-day').disabled=value;}
function setBounds(){const today=baghdadToday(),maximum=addDays(today,90);$$('input[type=date]').forEach(input=>{input.min=today;input.max=maximum;});$('#admin-date').value=state.date;$('#block-start-date').value=state.date;$('#block-end-date').value=state.date;}
function showSession(message,retry=true){sessionPanel.hidden=false;authPanel.hidden=true;workspace.hidden=true;$('#session-message').textContent=message;$('#session-retry').hidden=!retry;$('#logout-button').hidden=true;$('#sites-logout').hidden=true;$('#sites-login').hidden=true;}
async function initSession(){
 showSession('جارٍ التحقق من صلاحية الدخول…',false);
 try{
  const session=await api('/api/admin/session');state.session=session;
  if(session.authenticated){sessionPanel.hidden=true;authPanel.hidden=true;workspace.hidden=false;$('#logout-button').hidden=session.authMode!=='password';$('#sites-logout').hidden=session.authMode!=='sites';setupToken='';setBounds();await loadDay();return;}
  if(session.authMode==='sites'){showSession('هذه البوابة مخصصة لمالك الموقع. يرجى الدخول بحساب المالك.');$('#sites-login').hidden=false;return;}
  sessionPanel.hidden=true;authPanel.hidden=false;workspace.hidden=true;$('#auth-error').textContent='';
  const setup=session.setupRequired;$('#setup-token-field').hidden=!setup||!!setupToken;$('#auth-setup-token').required=setup&&!setupToken;$('#auth-title').textContent=setup?'إعداد حساب الإدارة':'تسجيل الدخول';$('#auth-description').textContent=setup?'أنشئ كلمة مرور خاصة بالإدارة من 12 إلى 200 حرف.':'أدخل كلمة المرور الخاصة بالإدارة.';$('#auth-submit').textContent=setup?'إنشاء الحساب':'دخول';$('#repeat-field').hidden=!setup;$('#auth-repeat').required=setup;$('#auth-password').autocomplete=setup?'new-password':'current-password';$('#auth-password').focus();
 }catch(cause){showSession(cause.message);}
}
$('#session-retry').addEventListener('click',initSession);
$('#auth-form').addEventListener('submit',async event=>{
 event.preventDefault();if(state.busy)return;const password=$('#auth-password').value,setup=state.session?.setupRequired;
 if(setup&&password!==$('#auth-repeat').value){$('#auth-error').textContent='كلمتا المرور غير متطابقتين.';return;}
 $('#auth-error').textContent='';$('#auth-submit').disabled=true;state.busy=true;
 try{await api(setup?'/api/admin/setup':'/api/admin/login',{method:'POST',body:{password,...(setup?{token:setupToken||$('#auth-setup-token').value.trim()}:{})}});$('#auth-password').value='';$('#auth-repeat').value='';$('#auth-setup-token').value='';setupToken='';state.busy=false;await initSession();}
 catch(cause){$('#auth-password').value='';$('#auth-repeat').value='';$('#auth-error').textContent=cause.message;}
 finally{state.busy=false;$('#auth-submit').disabled=false;}
});
$('#logout-button').addEventListener('click',async()=>{if(state.busy)return;try{await api('/api/admin/logout',{method:'POST'});state.bookings=[];state.blocks=[];$('#booking-list').innerHTML='';$('#block-list').innerHTML='';await initSession();}catch(cause){notify(cause.message,'error');}});
function expired(booking){return booking.status==='pending'&&(!booking.expiresAt||Date.parse(booking.expiresAt)<=Date.now());}
function clock(iso){return new Intl.DateTimeFormat('ar-IQ',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Baghdad'}).format(new Date(iso));}
function renderBookings(){
 $('#pending-count').textContent=String(state.bookings.filter(booking=>booking.status==='pending'&&!expired(booking)).length);$('#confirmed-count').textContent=String(state.bookings.filter(booking=>booking.status==='confirmed').length);
 $('#booking-list').innerHTML=state.bookings.length?state.bookings.map(booking=>{
  const isExpired=expired(booking),label=booking.status==='confirmed'?'مؤكد':booking.status==='cancelled'?'ملغى':isExpired?'انتهت المهلة':'بانتظار العربون والتأكيد',active=booking.status!=='cancelled';
  return `<article class="booking-card ${esc(booking.status)}" data-booking-id="${esc(booking.id)}"><div class="booking-top"><div class="booking-heading"><span class="booking-time">${esc(booking.time)}</span><div><h3>${esc(booking.name)}</h3><small>${esc(names[booking.service]||booking.service)}</small></div></div><span class="status-pill ${esc(booking.status)}">${label}</span></div><div class="booking-data"><span>رقم العميل: <strong dir="ltr">${esc(booking.phone)}</strong></span><span>السعر: <strong>${esc(formatServicePrice(booking.service))}</strong></span>${booking.status==='pending'&&booking.expiresAt?`<span>المهلة: <strong>${esc(clock(booking.expiresAt))}</strong></span>`:''}</div>${booking.notes?`<p class="booking-notes">${esc(booking.notes)}</p>`:''}<p class="booking-reference" dir="ltr">${esc(booking.reference)}</p>${booking.depositVerifiedAt?`<p class="verification-note">تم التحقق من وصول العربون · ${esc(clock(booking.depositVerifiedAt))}</p>`:''}${active?`<div class="booking-actions">${booking.status==='pending'?`<label class="deposit-check"><input type="checkbox" data-deposit-check="${esc(booking.id)}">تحققت من وصول العربون في سوبر كي</label><button type="button" class="button small" data-action="confirm" data-id="${esc(booking.id)}">تأكيد الحجز</button>`:''}<button type="button" class="button secondary small" data-action="reschedule" data-id="${esc(booking.id)}">تغيير الموعد</button><button type="button" class="button secondary danger small" data-action="cancel" data-id="${esc(booking.id)}">إلغاء الحجز</button>${isExpired?'<p class="field-help">يمكن التأكيد بعد التحقق من العربون إذا كان الوقت لا يزال متاحاً.</p>':''}</div>`:''}</article>`;
 }).join(''):'<p class="empty-state">لا توجد مواعيد لهذا اليوم.</p>';
}
function renderBlocks(){
 $('#blocked-count').textContent=String(state.blocks.length);
 $('#block-list').innerHTML=state.blocks.length?state.blocks.map(block=>`<article class="block-card"><div><div class="block-range">${esc(block.startDate)} <bdi>${esc(block.startTime)}</bdi> — ${esc(block.endDate)} <bdi>${esc(block.endTime)}</bdi></div>${block.reason?`<p>${esc(block.reason)}</p>`:''}</div><button class="button secondary small" type="button" data-reopen="${esc(block.id)}">إعادة الفتح</button></article>`).join(''):'<p class="empty-state">لا توجد فترات مغلقة لهذا اليوم.</p>';
}
async function loadDay(){
 dayController?.abort();dayController=new AbortController();const sequence=++daySequence,date=state.date;state.loading=true;$('#day-status').textContent='جارٍ تحميل المواعيد والإغلاقات…';workspace.setAttribute('aria-busy','true');
 try{
  const [appointments,closures]=await Promise.all([api(`/api/admin/bookings?date=${encodeURIComponent(date)}`,{signal:dayController.signal}),api(`/api/admin/blocks?date=${encodeURIComponent(date)}`,{signal:dayController.signal})]);
  if(sequence!==daySequence)return false;if(!Array.isArray(appointments.bookings)||!Array.isArray(closures.blocks))throw new Error('تعذر قراءة بيانات اليوم.');
  state.bookings=appointments.bookings;state.blocks=closures.blocks;renderBookings();renderBlocks();$('#day-status').textContent=`${formatDate(date)} · توقيت بغداد`;return true;
 }catch(cause){if(cause.name==='AbortError'||sequence!==daySequence)return false;state.bookings=[];state.blocks=[];$('#booking-list').innerHTML='';$('#block-list').innerHTML='';['pending-count','confirmed-count','blocked-count'].forEach(id=>$('#'+id).textContent='—');$('#day-status').textContent='تعذر تحميل البيانات. أعد المحاولة باستخدام «تحديث».';notify(cause.message,'error');if(cause.status===401||cause.status===403)await initSession();return false;}
 finally{if(sequence===daySequence){state.loading=false;workspace.setAttribute('aria-busy',String(state.busy));}}
}
$('#admin-date').addEventListener('change',()=>{if(state.busy||!$('#admin-date').validity.valid)return;state.date=$('#admin-date').value;$('#block-start-date').value=state.date;$('#block-end-date').value=state.date;clearNotice();loadDay();});
$('#refresh-day').addEventListener('click',()=>{if(!state.busy)loadDay();});
$$('[data-view]').forEach(button=>button.addEventListener('click',()=>{$$('[data-view]').forEach(tab=>{tab.classList.toggle('active',tab===button);tab.setAttribute('aria-pressed',String(tab===button));});$('#bookings-view').hidden=button.dataset.view!=='bookings';$('#blocks-view').hidden=button.dataset.view!=='blocks';}));
async function mutate(action,success){if(state.busy||state.loading)return false;busy(true);clearNotice();try{await action();const loaded=await loadDay();if(loaded)notify(success);return true;}catch(cause){notify(cause.message,'error');if(cause.status===409)await loadDay();if(cause.status===401||cause.status===403)await initSession();return false;}finally{busy(false);}}
$('#booking-list').addEventListener('click',event=>{
 const button=event.target.closest('[data-action]');if(!button||state.busy||state.loading)return;const booking=state.bookings.find(row=>row.id===button.dataset.id);if(!booking)return;
 if(button.dataset.action==='reschedule'){openReschedule(booking);return;}
 if(button.dataset.action==='confirm'){
  const checkbox=$$('[data-deposit-check]').find(input=>input.dataset.depositCheck===booking.id);if(!checkbox?.checked){notify('تحقق من وصول العربون في سوبر كي، ثم فعّل علامة التحقق قبل التأكيد.','error');checkbox?.focus();return;}
  if(!window.confirm('تأكيد الموعد بعد التحقق من وصول العربون؟'))return;
  mutate(()=>api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/confirm`,{method:'POST',body:{depositVerified:true}}),'تم تأكيد الحجز بعد التحقق من العربون.');
 }else if(button.dataset.action==='cancel'&&window.confirm('إلغاء هذا الحجز وإعادة فتح وقته؟'))mutate(()=>api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/cancel`,{method:'POST'}),'تم إلغاء الحجز.');
});
$('#close-day-form').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.loading)return;if(!window.confirm('إغلاق أوقات العمل لليوم المحدد؟ لا تُلغى المواعيد القائمة تلقائياً.'))return;mutate(()=>api('/api/admin/blocks',{method:'POST',body:{date:state.date,allDay:true,reason:$('#day-close-reason').value.trim()}}),'تم إغلاق أوقات العمل لهذا اليوم.');});
$('#interval-form').addEventListener('submit',event=>{event.preventDefault();if(state.busy||state.loading)return;const body={startDate:$('#block-start-date').value,startTime:$('#block-start-time').value,endDate:$('#block-end-date').value,endTime:$('#block-end-time').value.trim(),reason:$('#block-reason').value.trim()};mutate(()=>api('/api/admin/blocks',{method:'POST',body}),'تم حفظ فترة الإغلاق.');});
$('#block-list').addEventListener('click',event=>{const button=event.target.closest('[data-reopen]');if(!button||state.busy||state.loading)return;if(!window.confirm('إزالة هذا الإغلاق وإعادة فتح الفترة؟'))return;mutate(()=>api(`/api/admin/blocks/${encodeURIComponent(button.dataset.reopen)}`,{method:'DELETE'}),'تمت إزالة الإغلاق. المواعيد القائمة تبقى محفوظة.');});
const rescheduleDialog=$('#reschedule-dialog');
function closeReschedule(){if(rescheduleBusy)return;rescheduleController?.abort();rescheduleDialog.close();rescheduleBooking=null;}
$('#close-reschedule').addEventListener('click',closeReschedule);rescheduleDialog.addEventListener('cancel',event=>{if(rescheduleBusy)event.preventDefault();else{rescheduleController?.abort();rescheduleBooking=null;}});
function openReschedule(booking){rescheduleBooking=booking;$('#reschedule-customer').textContent=`${booking.name} · ${booking.date} · ${booking.time}`;$('#reschedule-date').value=booking.date;$('#reschedule-error').textContent='';rescheduleDialog.showModal();loadRescheduleTimes();}
async function loadRescheduleTimes(){
 rescheduleController?.abort();rescheduleController=new AbortController();const sequence=++rescheduleSequence,date=$('#reschedule-date').value,select=$('#reschedule-time');select.disabled=true;select.innerHTML='<option value="">جارٍ التحقق…</option>';$('#reschedule-submit').disabled=true;$('#reschedule-status').textContent='جارٍ تحميل الأوقات المتاحة.';
 if(!date){select.innerHTML='<option value="">اختر اليوم أولاً</option>';$('#reschedule-status').textContent='';return;}
 try{const result=await api(`/api/availability?date=${encodeURIComponent(date)}`,{signal:rescheduleController.signal});if(sequence!==rescheduleSequence||!rescheduleDialog.open)return;if(!Array.isArray(result.times)||result.date!==date)throw new Error('تعذر قراءة الأوقات.');select.innerHTML='<option value="">اختر وقتاً جديداً</option>'+result.times.map(time=>`<option value="${esc(time)}">${esc(time)}</option>`).join('');select.disabled=result.times.length===0;$('#reschedule-status').textContent=result.times.length?'الوقت بتوقيت بغداد. اختر وقتاً آخر؛ الوقت الحالي للحجز قد لا يظهر ضمن الأوقات المتاحة.':'لا توجد أوقات متاحة لهذا اليوم.';}
 catch(cause){if(cause.name==='AbortError'||sequence!==rescheduleSequence)return;select.innerHTML='<option value="">غير متاح</option>';$('#reschedule-status').textContent=cause.message;}
}
$('#reschedule-date').addEventListener('change',()=>{$('#reschedule-error').textContent='';loadRescheduleTimes();});$('#reschedule-time').addEventListener('change',()=>{$('#reschedule-submit').disabled=!$('#reschedule-time').value||rescheduleBusy;});
$('#reschedule-form').addEventListener('submit',async event=>{
 event.preventDefault();if(!rescheduleBooking||rescheduleBusy||state.busy)return;const booking=rescheduleBooking,date=$('#reschedule-date').value,time=$('#reschedule-time').value;if(!time)return;rescheduleBusy=true;$('#reschedule-submit').disabled=true;$('#reschedule-error').textContent='';
 try{await api(`/api/admin/bookings/${encodeURIComponent(booking.id)}/reschedule`,{method:'POST',body:{date,time}});rescheduleBusy=false;closeReschedule();state.date=date;setBounds();await loadDay();notify('تم حفظ الموعد الجديد.');}
 catch(cause){$('#reschedule-error').textContent=cause.message;if(cause.status===409)await loadRescheduleTimes();}
 finally{rescheduleBusy=false;$('#reschedule-submit').disabled=!$('#reschedule-time').value;}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.session?.authenticated&&!state.busy&&!rescheduleBusy&&!rescheduleDialog.open)loadDay();});
setBounds();initSession();
