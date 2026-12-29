import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleApi} from '../server/api.mjs';

// Exercise the production SQL against SQLite, including constraints and atomic
// batch rollback, rather than substituting a second booking implementation.
class D1 {
  constructor(){this.sqlite=new DatabaseSync(':memory:');this.sqlite.exec(readFileSync(new URL('../migrations/0001_booking.sql',import.meta.url),'utf8'));}
  prepare(sql){return new Prepared(this,sql,[]);}
  async batch(statements){
    this.sqlite.exec('BEGIN IMMEDIATE');
    try{const result=statements.map(statement=>statement.execute());this.sqlite.exec('COMMIT');return result;}
    catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  }
  close(){this.sqlite.close();}
}
class Prepared {
  constructor(db,sql,args){this.db=db;this.sql=sql;this.args=args;}
  bind(...args){return new Prepared(this.db,this.sql,args);}
  async first(){return this.db.sqlite.prepare(this.sql).get(...this.args)??null;}
  async all(){return {results:this.db.sqlite.prepare(this.sql).all(...this.args),success:true};}
  execute(){const result=this.db.sqlite.prepare(this.sql).run(...this.args);return {success:true,meta:{changes:Number(result.changes)}};}
  async run(){return this.execute();}
}
const NOW=new Date('2030-04-03T08:00:00Z');
const DATE='2030-04-04';
const BASE='https://barber.example';
const ADMIN='owner@example.test';
function context(){return {DB:new D1(),SHOP_WHATSAPP:'12025550123',DEPOSIT_ACCOUNT:'DEMO',ADMIN_AUTH_MODE:'sites',ADMIN_OWNER_EMAIL:ADMIN};}
async function call(env,path,{method='GET',data,admin=false,cookie,now=NOW,headers={}}={}){
  const request=new Request(BASE+path,{method,headers:{...(method==='GET'?{}:{Origin:BASE,'Content-Type':'application/json'}),...(admin?{'oai-authenticated-user-email':ADMIN}:{}),...(cookie?{Cookie:cookie}:{}),'CF-Connecting-IP':'203.0.113.7',...headers},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const response=await handleApi(request,env,{now});
  return {status:response.status,body:await response.json(),headers:response.headers};
}
function booking(time='13:00',overrides={}){return {service:'hair',date:DATE,time,name:'اسم الزبون',phone:'07712345678',notes:'',requestKey:crypto.randomUUID(),...overrides};}
async function save(env,time='13:00',overrides={},options={}){const result=await call(env,'/api/bookings',{method:'POST',data:booking(time,overrides),...options});assert.equal(result.status,201,JSON.stringify(result.body));return result.body;}
async function times(env,date=DATE,now=NOW){const result=await call(env,`/api/availability?date=${date}`,{now});assert.equal(result.status,200,JSON.stringify(result.body));return result.body.times;}
const action=(env,id,what,data={},options={})=>call(env,`/api/admin/bookings/${id}/${what}`,{method:'POST',data,admin:true,...options});

test('opening hours end at midnight; slot duration stays server-only',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const result=await call(env,`/api/availability?date=${DATE}`);
  assert.equal(result.status,200);assert.equal(result.body.timezone,'Asia/Baghdad');
  assert.equal(result.body.times.length,21);assert.equal(result.body.times[0],'13:00');assert.equal(result.body.times.at(-1),'23:00');
  assert.equal('duration' in result.body,false);
  for(const invalid of ['12:30','23:30','13:15','24:00'])assert.equal((await call(env,'/api/bookings',{method:'POST',data:booking(invalid)})).status,400);
  assert.deepEqual(await times(env,'2030-04-03',new Date('2030-04-03T20:01:00Z')),[]);
});
test('validated calendar dates, Baghdad future boundary and horizon',async t=>{
  const env=context();t.after(()=>env.DB.close());
  for(const date of ['2030-02-30','2030-04-02','2030-07-03','../../admin',''])assert.equal((await call(env,`/api/availability?date=${encodeURIComponent(date)}`)).status,400);
  const started=await call(env,'/api/bookings',{method:'POST',data:booking('13:00',{date:'2030-04-03'}),now:new Date('2030-04-03T10:00:00Z')});assert.equal(started.status,400);
});
test('server controls service prices, normalizes Arabic phone and issues deposit details only after save',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const row=await save(env,'13:00',{service:'vvip',price:1,phone:'٠٧٧١٢٣٤٥٦٧٨',name:'أنس <script>alert(1)</script>'});
  assert.equal(row.status,'pending');assert.deepEqual(row.deposit,{amount:5000,currency:'IQD',provider:'SuperQi',account:'DEMO'});
  assert.equal(Date.parse(row.expiresAt)-NOW.getTime(),30*60_000);
  const message=new URL(row.whatsappUrl).searchParams.get('text');assert.match(message,/100,000/);assert.match(message,/AB-/);assert.match(message,/تحقق أنس/);assert.match(message,/\+9647712345678/);
  assert.equal('phone' in row,false);assert.equal('duration' in row,false);
  const list=await call(env,`/api/admin/bookings?date=${DATE}`,{admin:true});assert.equal(list.body.bookings[0].price,100000);assert.equal(list.body.bookings[0].depositVerifiedAt,null);
  const available=await call(env,`/api/availability?date=${DATE}`);assert.equal('deposit' in available.body,false);assert.equal('bookings' in available.body,false);
});
test('simultaneous overlapping requests result in exactly one booking; failed batch rolls back',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const results=await Promise.all(['13:00','13:30'].map(time=>call(env,'/api/bookings',{method:'POST',data:booking(time)})));
  assert.deepEqual(results.map(result=>result.status).sort(),[201,409]);
  assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM bookings').get().n,1);
  assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM slot_locks').get().n,2);
  const available=await times(env);assert.equal(available.includes('13:00'),false);assert.equal(available.includes('13:30'),false);
});
test('pending hold expiry frees availability across clients; request replay cannot prolong or leak it',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const input=booking(),first=await call(env,'/api/bookings',{method:'POST',data:input});assert.equal(first.status,201);
  const replay=await call(env,'/api/bookings',{method:'POST',data:input,now:new Date(NOW.getTime()+1000)});assert.equal(replay.status,200);assert.equal(replay.body.id,first.body.id);assert.equal(replay.body.expiresAt,first.body.expiresAt);
  const mismatch=await call(env,'/api/bookings',{method:'POST',data:{...input,name:'شخص آخر'}});assert.equal(mismatch.status,409);assert.equal(mismatch.body.error,'request_changed');assert.equal('whatsappUrl' in mismatch.body,false);
  const later=new Date(NOW.getTime()+31*60_000);assert.equal((await times(env,DATE,later)).includes('13:00'),true);
  assert.equal((await call(env,'/api/bookings',{method:'POST',data:input,now:later})).status,410);
  const next=await save(env,'13:30',{}, {now:later});assert.ok(next.id);
  const oldConfirm=await action(env,first.body.id,'confirm',{depositVerified:true},{now:later});assert.equal(oldConfirm.status,409);
  assert.equal(env.DB.sqlite.prepare('SELECT status FROM bookings WHERE id = ?').get(first.body.id).status,'pending');
});
test('matching simultaneous request keys return one reservation and reference',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const input=booking();const result=await Promise.all([call(env,'/api/bookings',{method:'POST',data:input}),call(env,'/api/bookings',{method:'POST',data:input})]);
  assert.deepEqual(result.map(value=>value.status).sort(),[200,201]);assert.equal(result[0].body.id,result[1].body.id);
  assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM bookings').get().n,1);
});
test('confirmation requires actual owner acknowledgement, keeps time blocked, cancellation releases it',async t=>{
  const env=context();t.after(()=>env.DB.close());const saved=await save(env);
  assert.equal((await action(env,saved.id,'confirm')).body.error,'deposit_verification_required');
  const confirmed=await action(env,saved.id,'confirm',{depositVerified:true});assert.equal(confirmed.status,200);assert.equal(confirmed.body.booking.status,'confirmed');assert.equal(confirmed.body.booking.depositVerifiedAt,NOW.toISOString());assert.equal(confirmed.body.booking.expiresAt,null);
  const later=new Date(NOW.getTime()+2*60*60_000);assert.equal((await times(env,DATE,later)).includes('13:00'),false);
  const cancelled=await action(env,saved.id,'cancel');assert.equal(cancelled.status,200);assert.equal(cancelled.body.booking.status,'cancelled');assert.equal((await times(env)).includes('13:00'),true);
  assert.equal((await action(env,saved.id,'confirm',{depositVerified:true})).status,409);
});
test('customer status uses its secret request key and reflects confirmation beyond the original hold',async t=>{
  const env=context();t.after(()=>env.DB.close());const input=booking();
  const saved=await call(env,'/api/bookings',{method:'POST',data:input});assert.equal(saved.status,201);
  const path=`/api/bookings/${saved.body.id}/status`,data={requestKey:input.requestKey};
  const pending=await call(env,path,{method:'POST',data});assert.deepEqual(pending.body,{id:saved.body.id,reference:saved.body.reference,status:'pending',expiresAt:saved.body.expiresAt});
  const later=new Date(NOW.getTime()+31*60_000);
  const expired=await call(env,path,{method:'POST',data,now:later});assert.equal(expired.body.status,'expired');
  await action(env,saved.body.id,'confirm',{depositVerified:true});
  const confirmed=await call(env,path,{method:'POST',data,now:later});assert.equal(confirmed.body.status,'confirmed');assert.equal(confirmed.body.expiresAt,null);
  const wrong=await call(env,path,{method:'POST',data:{requestKey:crypto.randomUUID()}});assert.equal(wrong.status,404);assert.deepEqual(Object.keys(wrong.body).sort(),['error','message']);
  const missing=await call(env,`/api/bookings/${crypto.randomUUID()}/status`,{method:'POST',data});assert.equal(missing.status,404);assert.deepEqual(missing.body,wrong.body);
  const cross=await call(env,path,{method:'POST',data,headers:{Origin:'https://evil.example'}});assert.equal(cross.status,403);
  await action(env,saved.body.id,'cancel');const cancelled=await call(env,path,{method:'POST',data});assert.equal(cancelled.body.status,'cancelled');
  assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM bookings').get().n,1);
});
test('rescheduling is atomic: new conflict retains old confirmed interval',async t=>{
  const env=context();t.after(()=>env.DB.close());const first=await save(env);const second=await save(env,'15:00');
  await action(env,first.id,'confirm',{depositVerified:true});await action(env,second.id,'confirm',{depositVerified:true});
  const blocked=await action(env,first.id,'reschedule',{date:DATE,time:'14:30'});assert.equal(blocked.status,409);
  const list=await call(env,`/api/admin/bookings?date=${DATE}`,{admin:true});assert.equal(list.body.bookings.find(value=>value.id===first.id).time,'13:00');assert.equal((await times(env)).includes('13:00'),false);
  const moved=await action(env,first.id,'reschedule',{date:DATE,time:'17:30'});assert.equal(moved.status,200);assert.equal(moved.body.booking.status,'confirmed');assert.equal(moved.body.booking.depositVerifiedAt,NOW.toISOString());
  const available=await times(env);assert.equal(available.includes('13:00'),true);assert.equal(available.includes('17:00'),false);assert.equal(available.includes('17:30'),false);assert.equal(available.includes('18:00'),false);assert.equal(available.includes('18:30'),true);
});
test('simultaneous owner edits cannot remove the winning reschedule locks',async t=>{
  const env=context();t.after(()=>env.DB.close());const first=await save(env);await action(env,first.id,'confirm',{depositVerified:true});
  const result=await Promise.all([action(env,first.id,'reschedule',{date:DATE,time:'16:00'}),action(env,first.id,'reschedule',{date:DATE,time:'18:00'})]);
  assert.deepEqual(result.map(value=>value.status).sort(),[200,409]);
  const winner=result.find(value=>value.status===200).body.booking;
  const locks=env.DB.sqlite.prepare('SELECT slot_start FROM slot_locks WHERE owner_id = ? ORDER BY slot_start').all(first.id);
  assert.equal(locks.length,2);assert.equal(locks[0].slot_start,Date.parse(`${DATE}T${winner.time}:00+03:00`));
});
test('day closure, arbitrary time off, reopen, and conflicts preserve confirmed bookings',async t=>{
  const env=context();t.after(()=>env.DB.close());const saved=await save(env);await action(env,saved.id,'confirm',{depositVerified:true});
  const closure=await call(env,'/api/admin/blocks',{method:'POST',data:{date:DATE,allDay:true},admin:true});assert.equal(closure.status,409);assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM availability_blocks').get().n,0);
  const blocked=await call(env,'/api/admin/blocks',{method:'POST',data:{startDate:DATE,startTime:'15:45',endDate:DATE,endTime:'16:10',reason:'غياب'},admin:true});assert.equal(blocked.status,201);
  const available=await times(env);for(const time of ['15:00','15:30','16:00'])assert.equal(available.includes(time),false);assert.equal(available.includes('14:30'),true);assert.equal(available.includes('16:30'),true);
  assert.equal((await call(env,`/api/admin/blocks/${blocked.body.block.id}`,{method:'DELETE',admin:true})).status,200);assert.equal((await times(env)).includes('15:00'),true);
  await action(env,saved.id,'cancel');const day=await call(env,'/api/admin/blocks',{method:'POST',data:{date:DATE,allDay:true},admin:true});assert.equal(day.status,201);assert.deepEqual(await times(env),[]);
  const list=await call(env,`/api/admin/blocks?date=${DATE}`,{admin:true});assert.equal(list.body.blocks.length,1);assert.equal(list.body.blocks[0].endTime,'24:00');
});
test('admin requests fail closed without identity; Sites owner identity is explicit',async t=>{
  const env=context();t.after(()=>env.DB.close());
  const session=await call(env,'/api/admin/session');assert.deepEqual(session.body,{authenticated:false,authMode:'sites',setupRequired:false});
  assert.equal((await call(env,`/api/admin/bookings?date=${DATE}`)).status,401);
  assert.equal((await call(env,`/api/admin/bookings?date=${DATE}`,{headers:{'oai-authenticated-user-email':'other@example.test'}})).status,401);
  assert.equal((await call(env,`/api/admin/bookings?date=${DATE}`,{admin:true})).status,200);
  assert.equal((await call({...env,ADMIN_OWNER_EMAIL:''},`/api/admin/bookings?date=${DATE}`,{admin:true})).status,401);
});
test('standalone ignores spoofed Sites identity; setup is one-time and session cookie protected',async t=>{
  const env={DB:new D1(),SHOP_WHATSAPP:'12025550123',DEPOSIT_ACCOUNT:'DEMO',ADMIN_SETUP_TOKEN:'a'.repeat(64)};t.after(()=>env.DB.close());
  assert.equal((await call(env,`/api/admin/bookings?date=${DATE}`,{admin:true})).status,401);
  assert.equal((await call(env,'/api/admin/setup',{method:'POST',data:{token:'wrong',password:'a long password'}})).status,403);
  const setup=await call(env,'/api/admin/setup',{method:'POST',data:{token:env.ADMIN_SETUP_TOKEN,password:'a long password'}});assert.equal(setup.status,200);
  const setCookie=setup.headers.get('set-cookie');assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);assert.match(setCookie,/SameSite=Strict/);const cookie=setCookie.split(';')[0];
  assert.equal((await call(env,`/api/admin/bookings?date=${DATE}`,{cookie})).status,200);
  const stored=env.DB.sqlite.prepare('SELECT * FROM admin_sessions').get();assert.equal(cookie.includes(stored.token_hash),false);
  assert.equal((await call(env,'/api/admin/setup',{method:'POST',data:{token:env.ADMIN_SETUP_TOKEN,password:'another password'}})).status,409);
  assert.equal((await call(env,'/api/admin/login',{method:'POST',data:{password:'wrong password'}})).status,401);
  const login=await call(env,'/api/admin/login',{method:'POST',data:{password:'a long password'}});assert.equal(login.status,200);
  assert.equal((await call(env,'/api/admin/logout',{method:'POST',data:{},cookie})).status,200);
  assert.equal((await call(env,'/api/admin/session',{cookie})).body.authenticated,false);
});
test('cross-origin and oversized submissions rejected; no fallback availability without database',async t=>{
  const env=context();t.after(()=>env.DB.close());
  assert.equal((await call(env,'/api/bookings',{method:'POST',data:booking(),headers:{Origin:'https://evil.example'}})).status,403);
  assert.equal((await call(env,'/api/bookings',{method:'POST',data:booking('13:00',{notes:'x'.repeat(9000)})})).status,413);
  const missing=await call({},`/api/availability?date=${DATE}`);assert.equal(missing.status,503);assert.equal('times' in missing.body,false);
  assert.equal(await handleApi(new Request(BASE+'/'),env),null);
});
test('invalid services, malformed identifiers and excessive absence ranges are rejected',async t=>{
  const env=context();t.after(()=>env.DB.close());
  for(const overrides of [{service:'toString'},{requestKey:'short'},{requestKey:'<script>invalid-key</script>'},{name:'x'},{phone:'not-a-phone'},{notes:'x'.repeat(401)}])assert.equal((await call(env,'/api/bookings',{method:'POST',data:booking('13:00',overrides)})).status,400);
  const badBlock=await call(env,'/api/admin/blocks',{method:'POST',data:{startDate:DATE,startTime:'00:00',endDate:'2030-05-10',endTime:'24:00'},admin:true});assert.equal(badBlock.status,400);
  assert.equal(env.DB.sqlite.prepare('SELECT count(*) AS n FROM bookings').get().n,0);
});
test('persistent login rate limit blocks repeated attempts without leaking account existence',async t=>{
  const env={DB:new D1()};t.after(()=>env.DB.close());
  for(let index=0;index<5;index++){const failed=await call(env,'/api/admin/login',{method:'POST',data:{password:'wrong password'}});assert.equal(failed.status,401);}
  const limited=await call(env,'/api/admin/login',{method:'POST',data:{password:'wrong password'}});assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'900');
});

test('Demo bookings omit contact links and unconfigured deployments reject writes',async t=>{
 const env=context(); t.after(()=>env.DB.close());
 delete env.SHOP_WHATSAPP; delete env.DEPOSIT_ACCOUNT;
 assert.equal((await call(env,'/api/bookings',{method:'POST',data:{}})).status,503);
 env.DEMO=true;
 const row=await save(env,'13:00');
 assert.equal(row.whatsappUrl,'');
 assert.equal(row.deposit.account,'DEMO');
});
