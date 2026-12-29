import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SERVICES,SERVICE_PRICES,formatServicePrice,toLatinDigits,escapeHTML,baghdadToday,addDays,validDate,validAppointment,normalizePhone,validateStep} from '../dist/booking-model.mjs';
import {translations} from '../dist/translations.mjs';
const root=fileURLToPath(new URL('../dist',import.meta.url));
const now=new Date('2026-11-07T18:30:00Z'); // 21:30 Baghdad
const base={service:'hair',date:'2026-11-08',time:'14:00',name:'أنس العراقي',phone:'٠٧٧٠٠٠٠٠٠٠٠',notes:'تدرّج خفيف & ترتيب <اللحية>'};
test('Baghdad calendar follows UTC+3 at midnight, date limits and leap days',()=>{
 assert.equal(baghdadToday(new Date('2026-11-07T21:00:00Z')),'2026-11-08');
 assert.equal(baghdadToday(new Date('2026-11-07T20:59:59Z')),'2026-11-07');
 assert.equal(validDate('2026-11-06',now),false);
 assert.equal(validDate('2026-11-31',now),false);
 assert.equal(validDate('2026-13-01',now),false);
 assert.equal(validDate('2026-02-29',new Date('2026-02-01Z')),false);
 assert.equal(validDate('2028-02-29',new Date('2028-02-01Z')),true);
 assert.equal(validDate(addDays('2026-11-07',90),now),true);
 assert.equal(validDate(addDays('2026-11-07',91),now),false);
});
test('Same-day past and exact-now appointments rejected; future preferences accepted',()=>{
 assert.equal(validAppointment('2026-11-07','21:29',now),false);
 assert.equal(validAppointment('2026-11-07','21:30',now),false);
 assert.equal(validAppointment('2026-11-07','21:31',now),false);
 assert.equal(validAppointment('2026-11-07','22:00',now),true);
 assert.equal(validAppointment('2026-11-08','13:00',now),true);
 assert.equal(validAppointment('2026-11-08','24:00',now),false);
 assert.equal(validAppointment('2026-11-08','12:60',now),false);
 assert.equal(validAppointment('2026-11-08','9:00',now),false);
 assert.equal(validateStep(1,{...base,date:'2026-11-07',time:'20:00'},now),'invalidDate');
});
test('Appointment selections fit opening hours and all visits end by midnight',()=>{
 for(const time of ['00:00','00:01','12:00','12:59','13:01','13:15','23:30','23:59']){
  assert.equal(validAppointment(base.date,time,now),false,time);
  assert.equal(validateStep(1,{...base,time},now),'hoursRequired',time);
 }
 for(const time of ['13:00','13:30','14:00','22:30','23:00']){
  assert.equal(validAppointment(base.date,time,now),true,time);
  assert.equal(validateStep(1,{...base,time},now),'',time);
 }
 assert.equal(validateStep(1,{...base,time:'24:00'},now),'invalidDate');
 assert.equal(validAppointment(base.date,'24:00',now),false);
 assert.equal(validateStep(1,{...base,date:'2026-11-07',time:'12:59'},now),'invalidDate');
 assert.equal(validateStep(1,{...base,date:'2026-11-06',time:'13:00'},now),'dateRequired');
});
test('Service identifiers and all published IQD prices match the barber menu',()=>{
 assert.deepEqual(SERVICES,['vvip','vip','hair','styling']);
 assert.deepEqual(SERVICE_PRICES,{vvip:100000,vip:75000,hair:15000,styling:10000});
 for(const [service,number] of [['vvip','100,000'],['vip','75,000'],['hair','15,000'],['styling','10,000']]){
  assert.equal(formatServicePrice(service),`${number} د.ع.`);
  assert.equal(formatServicePrice(service,'en'),`${number} IQD`);
 }
 assert.equal(formatServicePrice('unknown'),'');
 assert.equal(validateStep(0,{...base,service:'beard'},now),'serviceRequired');
 assert.equal(validateStep(0,{...base,service:'complete'},now),'serviceRequired');
});
test('Arabic and Persian digits and Iraqi mobile formats normalize without corrupting phone',()=>{
 assert.equal(toLatinDigits('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'),'01234567890123456789');
 for(const phone of ['07700000000','٠٧٧٠٠٠٠٠٠٠٠','۰۷۷۰۰۰۰۰۰۰۰','9647700000000','+964 770 000 0000','00964 770 000 0000','(0770) 000-0000']) assert.equal(normalizePhone(phone),'+9647700000000');
 for(const phone of ['0772abc2358','077','+0123456789','+9647;alert(1)','+964770000000012345','07700000000<script>']) assert.equal(normalizePhone(phone),'');
 assert.equal(normalizePhone('+44 7700 900123'),'+447700900123');
});
test('Step validation reports missing data and accepts complete form',()=>{
 assert.equal(validateStep(0,{...base,service:'unknown'},now),'serviceRequired');
 assert.equal(validateStep(1,{...base,date:''},now),'dateRequired');
 assert.equal(validateStep(1,{...base,time:''},now),'timeRequired');
 assert.equal(validateStep(2,{...base,name:' '},now),'nameRequired');
 assert.equal(validateStep(2,{...base,name:'x'.repeat(61)},now),'nameRequired');
 assert.equal(validateStep(2,{...base,phone:'bad'},now),'phoneRequired');
 for(const step of [0,1,2]) assert.equal(validateStep(step,base,now),'');
});
test('Public contact shortcuts and barber number are removed; private portal remains',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 assert.doesNotMatch(html,/tel:|wa\.me|api\.whatsapp\.com|770\s*000\s*0000|من شغل أنس|إطلالتك<br>/);
 assert.doesNotMatch(html,/instagram[.]com/);
 assert.match(html,/href="\/admin\.html"/);
 for(const file of ['main.mjs','booking-model.mjs','translations.mjs'])assert.doesNotMatch(fs.readFileSync(path.join(root,file),'utf8'),/9647700000000|07700000000/);
 assert.doesNotMatch(html,/ما نخزّنها|لا نخزّنها/);
 for(const lang of ['ar','en']){
  assert.doesNotMatch(translations[lang].vipDesc,/cupping|jacuzzi|حجامة|جاكوزي/i);
  assert.match(translations[lang].vvipDesc,/cupping|حجامة/i);
  assert.match(translations[lang].vvipDesc,/jacuzzi|جاكوزي/i);
 }
});
test('User values escaped before innerHTML rendering',()=>{
 assert.equal(escapeHTML('<img onerror="x">&\''),'&lt;img onerror=&quot;x&quot;&gt;&amp;&#39;');
});
test('Translation coverage, all local asset refs and module imports exist',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const keys=[...html.matchAll(/data-i18n="([^"]+)"/g)].map(m=>m[1]);
 for(const lang of ['ar','en'])for(const key of keys)assert.equal(typeof translations[lang][key],'string',`${lang}:${key}`);
 assert.deepEqual(Object.keys(translations.ar).sort(),Object.keys(translations.en).sort());
 for(const m of html.matchAll(/(?:src|href|data-image)="(\/[^"#]+)"/g)) assert.ok(fs.existsSync(path.join(root,m[1])),m[1]);
 const css=fs.readFileSync(path.join(root,'style.css'),'utf8')+fs.readFileSync(path.join(root,'admin.css'),'utf8');
 for(const m of css.matchAll(/url\(['"]?(\/[^)'"#]+)['"]?\)/g)) assert.ok(fs.existsSync(path.join(root,m[1])),m[1]);
 const main=fs.readFileSync(path.join(root,'main.mjs'),'utf8')+fs.readFileSync(path.join(root,'admin.mjs'),'utf8');
 for(const m of main.matchAll(/from\s+'([^']+)'/g))assert.ok(fs.existsSync(path.join(root,m[1])),m[1]);
});
