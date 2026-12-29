import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../dist/server/index.js';
const base='https://barber.example';
const fetchAsset=(url,options)=>worker.fetch(new Request(base+url,options),{});
test('Generated Worker serves real UI, admin entrypoint, fonts and modules',async()=>{
 for(const url of ['/','/admin.html','/admin','/main.mjs','/admin.mjs','/assets/fonts/ibm-plex-arabic-regular.woff2'])assert.equal((await fetchAsset(url)).status,200,url);
 const page=await fetchAsset('/');const html=await page.text();assert.match(html,/أعمال أنس/);assert.doesNotMatch(html,/tel:|wa\.me/);
 assert.equal(page.headers.get('cache-control'),'no-cache');assert.equal(page.headers.get('x-content-type-options'),'nosniff');
 const csp=page.headers.get('content-security-policy');assert.match(csp,/script-src 'self' 'sha256-/);assert.doesNotMatch(csp,/unsafe-inline/);
});
test('Hidden source and deployment metadata stay inaccessible to visitors',async()=>{
 for(const url of ['/server/index.js','/.openai/hosting.json','/.openai/drizzle/0000_booking.sql','/server/api.mjs','/missing'])assert.equal((await fetchAsset(url)).status,404,url);
 assert.equal((await fetchAsset('/style.css',{method:'POST'})).status,405);
});
test('Static assets support byte ranges and conditional requests',async()=>{
 const bytes=readFileSync(new URL('../dist/assets/fonts/noto-naskh-arabic.woff2',import.meta.url));
 const range=await fetchAsset('/assets/fonts/noto-naskh-arabic.woff2',{headers:{Range:'bytes=0-127'}});
 assert.equal(range.status,206);assert.equal(range.headers.get('content-length'),'128');assert.equal(range.headers.get('content-range'),`bytes 0-127/${bytes.length}`);assert.deepEqual(Buffer.from(await range.arrayBuffer()),bytes.subarray(0,128));
 const tail=await fetchAsset('/assets/fonts/noto-naskh-arabic.woff2',{headers:{Range:'bytes=-64'}});assert.deepEqual(Buffer.from(await tail.arrayBuffer()),bytes.subarray(-64));
 const head=await fetchAsset('/assets/fonts/noto-naskh-arabic.woff2',{method:'HEAD'});assert.equal(head.headers.get('content-length'),String(bytes.length));assert.equal((await head.arrayBuffer()).byteLength,0);
 const cached=await fetchAsset('/assets/fonts/noto-naskh-arabic.woff2',{headers:{'If-None-Match':head.headers.get('etag')}});assert.equal(cached.status,304);
 const invalid=await fetchAsset('/assets/fonts/noto-naskh-arabic.woff2',{headers:{Range:`bytes=${bytes.length}-`}});assert.equal(invalid.status,416);
});
test('Unconfigured storage fails closed instead of inventing available slots',async()=>{
 const response=await fetchAsset('/api/availability?date=2030-01-01');assert.equal(response.status,503);const body=await response.json();assert.equal(body.error,'storage_unavailable');assert.equal('times' in body,false);
});
