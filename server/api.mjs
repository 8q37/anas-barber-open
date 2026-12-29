// Shared booking authority. Cloudflare D1 executes each batch atomically; the
// slot_locks primary key arbitrates simultaneous requests across all devices.
const HALF_HOUR = 30 * 60_000;
const VISIT_LENGTH = 2 * HALF_HOUR;
const HOLD_LENGTH = 30 * 60_000;
const SESSION_LENGTH = 8 * 60 * 60_000;
const SESSION_COOKIE = '__Host-anas-admin';
const PRICES = Object.freeze({vvip:100000,vip:75000,hair:15000,styling:10000});
const NAMES = Object.freeze({vvip:'حلاقة VVIP',vip:'حلاقة VIP',hair:'حلاقة عادية',styling:'تحديد وتسريحة شعر'});
const EN_NAMES = Object.freeze({vvip:'VVIP haircut',vip:'VIP haircut',hair:'Regular haircut',styling:'Line-up & hairstyling'});
const encoder = new TextEncoder();
class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status=status; this.code=code; }
}
const fail = (status, code, message) => { throw new ApiError(status,code,message); };
const json = (value, status=200, extra={}) => new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...extra}});
const iso = value => value == null ? null : new Date(value).toISOString();
const uuid = () => crypto.randomUUID();
const bind = (db,sql,...values) => db.prepare(sql).bind(...values);
const pad = n => String(n).padStart(2,'0');
const dayOf = now => new Date(now + 3*60*60_000).toISOString().slice(0,10);
const addDays = (date,days) => new Date(Date.parse(`${date}T12:00:00Z`)+days*86400_000).toISOString().slice(0,10);
function isDate(date) {
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
  const parsed=Date.parse(`${date}T12:00:00Z`);
  return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===date;
}
function requireDate(date,now) {
  if(!isDate(date)||date<dayOf(now)||date>addDays(dayOf(now),90))fail(400,'invalid_date','اختر تاريخاً متاحاً خلال التسعين يوماً القادمة.');
  return date;
}
function instant(date,time) {
  if(time==='24:00')return Date.parse(`${date}T00:00:00+03:00`)+86400_000;
  return Date.parse(`${date}T${time}:00+03:00`);
}
function requireVisit(date,time,now) {
  requireDate(date,now);
  if(typeof time!=='string'||!/^([01]\d|2[0-3]):[03]0$/.test(time)||time<'13:00'||time>'23:00')fail(400,'invalid_time','اختر أحد المواعيد المتاحة.');
  const startsAt=instant(date,time);
  if(startsAt<=now)fail(400,'invalid_time','اختر موعداً قادماً بتوقيت بغداد.');
  return {startsAt,endsAt:startsAt+VISIT_LENGTH};
}
function latin(value) {return String(value??'').replace(/[٠-٩۰-۹]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.includes(c)?'٠١٢٣٤٥٦٧٨٩'.indexOf(c):'۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));}
function phone(value) {
  let number=latin(value).replace(/[\s()\-.]/g,'');
  if(number.startsWith('00'))number='+'+number.slice(2);
  if(/^07\d{9}$/.test(number))number='+964'+number.slice(1);
  if(/^9647\d{9}$/.test(number))number='+'+number;
  if(!/^\+[1-9]\d{7,14}$/.test(number))fail(400,'invalid_booking','يرجى كتابة رقم واتساب صحيح.');
  return number;
}
function plain(value,max,min=0) {
  if(typeof value!=='string')fail(400,'invalid_booking','يرجى مراجعة البيانات.');
  const result=value.trim();
  if(result.length<min||result.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result))fail(400,'invalid_booking','يرجى مراجعة البيانات.');
  return result;
}
function slots(startsAt,endsAt) {
  const result=[];
  for(let value=Math.floor(startsAt/HALF_HOUR)*HALF_HOUR;value<endsAt;value+=HALF_HOUR)result.push(value);
  return result;
}
function sweep(db,now) {return bind(db,'DELETE FROM slot_locks WHERE expires_at IS NOT NULL AND expires_at <= ?',now);}
function insertLocks(db,ownerType,ownerId,points,expiresAt,mutationToken=null) {
  const restriction=mutationToken?' WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ? AND mutation_token = ?)':'';
  const values=[ownerType,ownerId,expiresAt,JSON.stringify(points),...(mutationToken?[ownerId,mutationToken]:[])];
  return bind(db,`INSERT INTO slot_locks(slot_start,owner_type,owner_id,expires_at) SELECT CAST(value AS INTEGER),?,?,? FROM json_each(?)${restriction}`,...values);
}
function isCollision(error) {return /UNIQUE constraint failed: (?:slot_locks\.slot_start|bookings\.request_key)|PRIMARY KEY constraint failed.*slot_locks/i.test(String(error?.message??error));}
async function atomic(db,statements) {
  try{return await db.batch(statements);}catch(error){if(isCollision(error))fail(409,'slot_taken','هذا الموعد لم يعد متاحاً. يرجى اختيار وقت آخر.');throw error;}
}
async function sha256(value) {return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');}
function secretEqual(a,b) {
  if(typeof a!=='string'||typeof b!=='string')return false;
  const x=encoder.encode(a),y=encoder.encode(b);let diff=x.length^y.length;
  for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]??0)^(y[i]??0);
  return diff===0;
}
function randomSecret() {return [...crypto.getRandomValues(new Uint8Array(32))].map(v=>v.toString(16).padStart(2,'0')).join('');}
async function passwordHash(password,salt) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:100_000,hash:'SHA-256'},key,256);
  return [...new Uint8Array(bits)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
function requirePassword(value) {
  if(typeof value!=='string'||value.length<12||value.length>200)fail(400,'invalid_password','اختر كلمة مرور بين ١٢ و٢٠٠ حرف.');
  return value;
}
function cookieValue(request) {
  const entry=(request.headers.get('Cookie')??'').split(';').map(v=>v.trim()).find(v=>v.startsWith(`${SESSION_COOKIE}=`));
  return entry?.slice(SESSION_COOKIE.length+1)??'';
}
const sessionCookie = token => `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_LENGTH/1000}`;
const logoutCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
function mode(env) {return env.ADMIN_AUTH_MODE==='sites'?'sites':'password';}
async function authenticated(request,env,now) {
  if(mode(env)==='sites') {
    const owner=String(env.ADMIN_OWNER_EMAIL??'').trim().toLowerCase();
    const identity=String(request.headers.get('oai-authenticated-user-email')??'').trim().toLowerCase();
    return !!owner&&!!identity&&secretEqual(owner,identity);
  }
  const token=cookieValue(request);
  if(!/^[a-f0-9]{64}$/.test(token))return false;
  return !!await bind(env.DB,'SELECT 1 AS ok FROM admin_sessions WHERE token_hash = ? AND expires_at > ?',await sha256(token),now).first();
}
async function requireAdmin(request,env,now) {if(!await authenticated(request,env,now))fail(401,'not_authenticated','يرجى تسجيل الدخول إلى بوابة الإدارة.');}
async function rateLimit(request,env,group,limit,windowMs,now) {
  const ip=request.headers.get('CF-Connecting-IP')??'unknown';
  const bucket=`${group}:${Math.floor(now/windowMs)}:${await sha256(ip)}`;
  await bind(env.DB,'DELETE FROM rate_limits WHERE expires_at <= ?',now).run();
  const row=await bind(env.DB,'INSERT INTO rate_limits(bucket_key,hits,expires_at) VALUES (?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET hits = hits + 1 RETURNING hits',bucket,now+windowMs).first();
  if(row.hits>limit){const error=new ApiError(429,'rate_limited','طلبات كثيرة. يرجى الانتظار قليلاً والمحاولة مجدداً.');error.retryAfter=Math.max(1,Math.ceil(((Math.floor(now/windowMs)+1)*windowMs-now)/1000));throw error;}
}
async function body(request) {
  const declared=Number(request.headers.get('Content-Length')??0);
  if(declared>8192)fail(413,'invalid_booking','الطلب أكبر من المسموح.');
  const reader=request.body?.getReader();
  if(!reader)fail(400,'invalid_booking','يرجى مراجعة البيانات.');
  const chunks=[];let size=0;
  while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>8192){await reader.cancel();fail(413,'invalid_booking','الطلب أكبر من المسموح.');}chunks.push(next.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  try {const parsed=JSON.parse(new TextDecoder().decode(bytes));if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();return parsed;}catch{fail(400,'invalid_booking','يرجى مراجعة البيانات.');}
}
function requireSameOrigin(request) {
  const origin=request.headers.get('Origin');
  if(origin!==new URL(request.url).origin||request.headers.get('Sec-Fetch-Site')==='cross-site')fail(403,'forbidden','الطلب غير مسموح.');
  if(request.method!=='DELETE'&&!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')??''))fail(415,'invalid_booking','صيغة الطلب غير مدعومة.');
}
function publicBooking(row,lang,env) {
  const PHONE=env.SHOP_WHATSAPP;
  const DEPOSIT={amount:5000,currency:'IQD',provider:'SuperQi',account:env.DEPOSIT_ACCOUNT || 'DEMO'};
  const arabic=lang!=='en';
  const rows=arabic?[
    'مرحباً أنس، أرسلت طلب حجز عبر Anas Barber.',`رقم الطلب: ${row.reference}`,`الخدمة: ${NAMES[row.service]}`,`السعر: ${new Intl.NumberFormat('en-US').format(row.price)} د.ع.`,
    `التاريخ: ${row.appointment_date}`,`الوقت: ${row.appointment_time} (توقيت بغداد)`,`الاسم: ${row.customer_name}`,`رقم واتساب: ${row.customer_phone}`,
    ...(row.notes?[`ملاحظات: ${row.notes}`]:[]),`العربون المطلوب: ٥٬٠٠٠ دينار عبر سوبر كي إلى ${DEPOSIT.account}.`,'سأرسل إثبات التحويل للمراجعة. أعلم أن الحجز يتأكد بعد تحقق أنس من استلام العربون.'
  ]:[
    'Hi Anas, I submitted a booking request through Anas Barber.',`Booking reference: ${row.reference}`,`Service: ${EN_NAMES[row.service]}`,`Price: ${new Intl.NumberFormat('en-US').format(row.price)} IQD`,
    `Date: ${row.appointment_date}`,`Time: ${row.appointment_time} (Baghdad time)`,`Name: ${row.customer_name}`,`WhatsApp: ${row.customer_phone}`,
    ...(row.notes?[`Notes: ${row.notes}`]:[]),`Deposit required: 5,000 IQD via SuperQi to ${DEPOSIT.account}.`,'I will send the transfer receipt for review. I understand the booking is confirmed after Anas verifies receipt of the deposit.'
  ];
  return {id:row.id,reference:row.reference,status:row.status,expiresAt:iso(row.expires_at),deposit:DEPOSIT,whatsappUrl:!PHONE ? "" : `https://wa.me/${PHONE}?text=${encodeURIComponent(rows.join('\n'))}`};
}
function adminBooking(row) {
  return {id:row.id,reference:row.reference,service:row.service,price:row.price,date:row.appointment_date,time:row.appointment_time,name:row.customer_name,phone:row.customer_phone,notes:row.notes,status:row.status,expiresAt:iso(row.expires_at),depositVerifiedAt:iso(row.deposit_verified_at),createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)};
}
function adminBlock(row) {return {id:row.id,startDate:row.start_date,startTime:row.start_time,endDate:row.end_date,endTime:row.end_time,reason:row.reason,createdAt:iso(row.created_at)};}
async function availability(url,env,now) {
  const date=requireDate(url.searchParams.get('date'),now);
  const first=instant(date,'13:00'),last=instant(date,'24:00');
  const result=await bind(env.DB,'SELECT slot_start FROM slot_locks WHERE slot_start >= ? AND slot_start < ? AND (expires_at IS NULL OR expires_at > ?)',first,last,now).all();
  const taken=new Set(result.results.map(row=>row.slot_start));const times=[];
  for(let start=first;start+VISIT_LENGTH<=last;start+=HALF_HOUR){if(start<=now||taken.has(start)||taken.has(start+HALF_HOUR))continue;const minutes=(start-first)/60_000+13*60;times.push(`${pad(Math.floor(minutes/60))}:${pad(minutes%60)}`);}
  return json({date,times,timezone:'Asia/Baghdad'});
}
async function createBooking(request,env,now) {
  if (!env.DEMO && (!/^[1-9][0-9]{7,14}$/.test(env.SHOP_WHATSAPP||'') || !env.DEPOSIT_ACCOUNT)) fail(503,'setup_required','الحجز غير مفعّل');
  await rateLimit(request,env,'booking',12,10*60_000,now);
  const input=await body(request);
  if(!Object.hasOwn(PRICES,input.service))fail(400,'invalid_booking','اختر الخدمة المطلوبة.');
  const {startsAt,endsAt}=requireVisit(input.date,input.time,now);
  const name=plain(input.name,60,2),number=phone(input.phone),notes=plain(input.notes??'',400);
  const key=plain(input.requestKey,100,16);
  if(!/^[A-Za-z0-9_-]+$/.test(key))fail(400,'invalid_booking','يرجى إعادة فتح نموذج الحجز.');
  const fingerprint=await sha256(JSON.stringify([input.service,input.date,input.time,name,number,notes]));
  const prior=await bind(env.DB,'SELECT * FROM bookings WHERE request_key = ?',key).first();
  if(prior){if(prior.request_hash!==fingerprint)fail(409,'request_changed','تغيّرت بيانات الطلب. يرجى إعادة إرساله.');if(prior.status==='cancelled'||(prior.status==='pending'&&prior.expires_at<=now))fail(410,'request_expired','انتهت مهلة الطلب. يرجى اختيار الموعد مجدداً.');return json(publicBooking(prior,input.lang,env));}
  const row={id:uuid(),reference:`AB-${uuid().replaceAll('-','').slice(0,10).toUpperCase()}`,request_key:key,request_hash:fingerprint,service:input.service,price:PRICES[input.service],appointment_date:input.date,appointment_time:input.time,starts_at:startsAt,ends_at:endsAt,customer_name:name,customer_phone:number,notes,status:'pending',expires_at:now+HOLD_LENGTH,deposit_verified_at:null,version:1,mutation_token:uuid(),created_at:now,updated_at:now};
  try {
    await atomic(env.DB,[sweep(env.DB,now),bind(env.DB,'INSERT INTO bookings(id,reference,request_key,request_hash,service,price,appointment_date,appointment_time,starts_at,ends_at,customer_name,customer_phone,notes,status,expires_at,deposit_verified_at,version,mutation_token,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',...Object.values(row)),insertLocks(env.DB,'booking',row.id,slots(startsAt,endsAt),row.expires_at)]);
  }catch(error){
    // An identical retry may race its original request. Return the committed
    // result rather than creating another booking or extending its hold.
    if(error instanceof ApiError&&error.code==='slot_taken'){
      const existing=await bind(env.DB,'SELECT * FROM bookings WHERE request_key = ?',key).first();
      if(existing&&existing.request_hash===fingerprint&&existing.status==='pending'&&existing.expires_at>now)return json(publicBooking(existing,input.lang,env));
    }
    throw error;
  }
  return json(publicBooking(row,input.lang,env),201);
}
async function adminSession(request,env,now) {
  const authMode=mode(env),loggedIn=await authenticated(request,env,now);
  const account=authMode==='password'?await bind(env.DB,'SELECT id FROM admin_account WHERE id = 1').first():true;
  return json({authenticated:loggedIn,authMode,setupRequired:authMode==='password'&&!account});
}
async function login(request,env,now,setup=false) {
  if(mode(env)!=='password')fail(403,'forbidden','الدخول يتم عبر حساب الموقع.');
  await rateLimit(request,env,'admin-auth',5,15*60_000,now);
  const input=await body(request);
  const password=requirePassword(input.password);
  const account=await bind(env.DB,'SELECT * FROM admin_account WHERE id = 1').first();
  if(setup){
    if(account)fail(409,'setup_unavailable','تم إعداد حساب الإدارة مسبقاً.');
    const expected=String(env.ADMIN_SETUP_TOKEN??'');
    if(expected.length<32||!secretEqual(expected,input.token))fail(403,'setup_unavailable','رابط إعداد الإدارة غير صالح.');
    const salt=randomSecret(),hash=await passwordHash(password,salt);
    try{await bind(env.DB,'INSERT INTO admin_account(id,salt,password_hash,created_at) VALUES (1,?,?,?)',salt,hash,now).run();}catch(error){if(/UNIQUE|PRIMARY KEY/.test(String(error?.message)))fail(409,'setup_unavailable','تم إعداد حساب الإدارة مسبقاً.');throw error;}
  }else{
    // Perform equivalent PBKDF2 work when the account has not been initialized.
    const computed=await passwordHash(password,account?.salt??'unconfigured-account-salt');
    if(!account||!secretEqual(account.password_hash,computed))fail(401,'invalid_credentials','كلمة المرور غير صحيحة.');
  }
  const token=randomSecret();
  await env.DB.batch([bind(env.DB,'DELETE FROM admin_sessions WHERE expires_at <= ?',now),bind(env.DB,'INSERT INTO admin_sessions(token_hash,expires_at,created_at) VALUES (?,?,?)',await sha256(token),now+SESSION_LENGTH,now)]);
  return json({authenticated:true,authMode:'password'},200,{'Set-Cookie':sessionCookie(token)});
}
async function logout(request,env) {
  const token=cookieValue(request);
  if(token)await bind(env.DB,'DELETE FROM admin_sessions WHERE token_hash = ?',await sha256(token)).run();
  return json({authenticated:false},200,{'Set-Cookie':logoutCookie});
}
async function listBookings(url,env,now) {
  const date=requireDate(url.searchParams.get('date'),now);
  const result=await bind(env.DB,'SELECT * FROM bookings WHERE appointment_date = ? ORDER BY starts_at, created_at',date).all();
  return json({bookings:result.results.map(adminBooking),timezone:'Asia/Baghdad'});
}
async function bookingAction(request,env,id,action,now) {
  const row=await bind(env.DB,'SELECT * FROM bookings WHERE id = ?',id).first();
  if(!row)fail(404,'not_found','الحجز غير موجود.');
  if(action==='cancel'&&row.status==='cancelled')return json({booking:adminBooking(row)});
  if(row.status==='cancelled')fail(409,'booking_cancelled','هذا الحجز ملغى.');
  if(action==='confirm'&&row.status==='confirmed')return json({booking:adminBooking(row)});
  if(action==='confirm'){
    const input=await body(request);
    if(input.depositVerified!==true)fail(400,'deposit_verification_required','تحقق من استلام العربون في حساب سوبر كي أولاً، ثم فعّل تأكيد الاستلام.');
  }
  let date=row.appointment_date,time=row.appointment_time;
  if(action==='reschedule'){const input=await body(request);date=input.date;time=input.time;}
  const status=action==='cancel'?'cancelled':action==='confirm'?'confirmed':row.status;
  const range=action==='cancel'?{startsAt:row.starts_at,endsAt:row.ends_at}:requireVisit(date,time,now);
  const expiresAt=status==='pending'?now+HOLD_LENGTH:null,mutation=uuid(),verifiedAt=action==='confirm'?now:row.deposit_verified_at;
  const statements=[sweep(env.DB,now),bind(env.DB,"DELETE FROM slot_locks WHERE owner_type = 'booking' AND owner_id = ? AND EXISTS (SELECT 1 FROM bookings WHERE id = ? AND version = ?)",id,id,row.version),bind(env.DB,'UPDATE bookings SET appointment_date = ?, appointment_time = ?, starts_at = ?, ends_at = ?, status = ?, expires_at = ?, deposit_verified_at = ?, version = version + 1, mutation_token = ?, updated_at = ? WHERE id = ? AND version = ?',date,time,range.startsAt,range.endsAt,status,expiresAt,verifiedAt,mutation,now,id,row.version)];
  if(status!=='cancelled')statements.push(insertLocks(env.DB,'booking',id,slots(range.startsAt,range.endsAt),expiresAt,mutation));
  const result=await atomic(env.DB,statements);
  if(result[2].meta.changes!==1)fail(409,'booking_changed','تم تعديل الحجز. يرجى تحديث القائمة.');
  return json({booking:adminBooking(await bind(env.DB,'SELECT * FROM bookings WHERE id = ?',id).first())});
}
function blockInput(input,now) {
  let startDate=input.startDate,startTime=input.startTime,endDate=input.endDate,endTime=input.endTime;
  if(input.allDay===true){startDate=input.date;startTime='13:00';endDate=input.date;endTime='24:00';}
  requireDate(startDate,now);requireDate(endDate,now);
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime??'')||!(/^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/.test(endTime??'')))fail(400,'invalid_block','يرجى تحديد بداية ونهاية فترة الإيقاف.');
  const startsAt=instant(startDate,startTime),endsAt=instant(endDate,endTime);
  if(endsAt<=startsAt||endsAt-startsAt>31*86400_000)fail(400,'invalid_block','مدة الإيقاف يجب أن تكون بين وقتين صحيحين وبحد أقصى ٣١ يوماً.');
  return {startDate,startTime,endDate,endTime,startsAt,endsAt,reason:plain(input.reason??'',200)};
}
async function listBlocks(url,env,now) {
  const date=requireDate(url.searchParams.get('date'),now);
  const result=await bind(env.DB,'SELECT * FROM availability_blocks WHERE starts_at < ? AND ends_at > ? ORDER BY starts_at',instant(date,'24:00'),instant(date,'00:00')).all();
  return json({blocks:result.results.map(adminBlock)});
}
async function createBlock(request,env,now) {
  const value=blockInput(await body(request),now),id=uuid();
  const row={id,start_date:value.startDate,start_time:value.startTime,end_date:value.endDate,end_time:value.endTime,starts_at:value.startsAt,ends_at:value.endsAt,reason:value.reason,created_at:now};
  await atomic(env.DB,[sweep(env.DB,now),bind(env.DB,'INSERT INTO availability_blocks(id,start_date,start_time,end_date,end_time,starts_at,ends_at,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?)',...Object.values(row)),insertLocks(env.DB,'block',id,slots(value.startsAt,value.endsAt),null)]);
  return json({block:adminBlock(row)},201);
}
async function deleteBlock(env,id) {
  await env.DB.batch([bind(env.DB,"DELETE FROM slot_locks WHERE owner_type = 'block' AND owner_id = ?",id),bind(env.DB,'DELETE FROM availability_blocks WHERE id = ?',id)]);
  return json({deleted:true});
}
async function bookingStatus(request,env,id,now) {
  const input=await body(request);
  const row=await bind(env.DB,'SELECT id,reference,request_key,status,expires_at FROM bookings WHERE id = ?',id).first();
  if(!row||typeof input.requestKey!=='string'||!secretEqual(row.request_key,input.requestKey))fail(404,'not_found','الطلب غير موجود.');
  const status=row.status==='pending'&&row.expires_at<=now?'expired':row.status;
  return json({id:row.id,reference:row.reference,status,expiresAt:iso(row.expires_at)});
}
/** Handle /api routes; return null for static routes owned by the caller. */
export async function handleApi(request,env,options={}) {
  const url=new URL(request.url);
  if(!url.pathname.startsWith('/api/'))return null;
  const now=options.now instanceof Date?options.now.getTime():Date.now();
  try {
    if(!env.DB?.prepare||!env.DB?.batch)fail(503,'storage_unavailable','الحجوزات غير متاحة مؤقتاً. يرجى المحاولة لاحقاً.');
    if(['POST','PATCH','PUT','DELETE'].includes(request.method))requireSameOrigin(request);
    if(request.method==='GET'&&url.pathname==='/api/availability')return await availability(url,env,now);
    if(request.method==='POST'&&url.pathname==='/api/bookings')return await createBooking(request,env,now);
    const statusMatch=url.pathname.match(/^\/api\/bookings\/([a-f0-9-]{36})\/status$/);
    if(request.method==='POST'&&statusMatch)return await bookingStatus(request,env,statusMatch[1],now);
    if(request.method==='GET'&&url.pathname==='/api/admin/session')return await adminSession(request,env,now);
    if(request.method==='POST'&&url.pathname==='/api/admin/setup')return await login(request,env,now,true);
    if(request.method==='POST'&&url.pathname==='/api/admin/login')return await login(request,env,now);
    if(url.pathname.startsWith('/api/admin/')){
      await requireAdmin(request,env,now);
      if(request.method==='POST'&&url.pathname==='/api/admin/logout')return await logout(request,env);
      if(request.method==='GET'&&url.pathname==='/api/admin/bookings')return await listBookings(url,env,now);
      if(request.method==='GET'&&url.pathname==='/api/admin/blocks')return await listBlocks(url,env,now);
      if(request.method==='POST'&&url.pathname==='/api/admin/blocks')return await createBlock(request,env,now);
      const bookingMatch=url.pathname.match(/^\/api\/admin\/bookings\/([a-f0-9-]{36})\/(confirm|cancel|reschedule)$/);
      if(request.method==='POST'&&bookingMatch)return await bookingAction(request,env,bookingMatch[1],bookingMatch[2],now);
      const blockMatch=url.pathname.match(/^\/api\/admin\/blocks\/([a-f0-9-]{36})$/);
      if(request.method==='DELETE'&&blockMatch)return await deleteBlock(env,blockMatch[1]);
    }
    return json({error:'not_found',message:'الطلب غير موجود.'},404);
  }catch(error){
    if(error instanceof ApiError)return json({error:error.code,message:error.message},error.status,error.status===429?{'Retry-After':String(error.retryAfter??900)}:{});
    // Never log request bodies, phone numbers, password material, or D1 errors.
    // Missing migrations and unavailable bindings fail closed; no fake slots.
    return json({error:'storage_unavailable',message:'الحجوزات غير متاحة مؤقتاً. يرجى المحاولة لاحقاً.'},503);
  }
}
