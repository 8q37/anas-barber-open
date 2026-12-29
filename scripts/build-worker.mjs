import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, mkdir, cp, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const assetMap = {};
const scriptHashes = new Set();
async function collect(dir, prefix = '') {
  for (const item of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name.startsWith('.') || (!prefix && item.name === 'server')) continue;
    const key = `${prefix}/${item.name}`;
    if (item.isDirectory()) { await collect(path.join(dir, item.name), key); continue; }
    const buffer = await readFile(path.join(dir, item.name));
    if (item.name.endsWith('.html')) for (const match of buffer.toString().matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) if (match[1].trim()) scriptHashes.add(`'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
    assetMap[key] = { type: types[path.extname(item.name)] || 'application/octet-stream', etag: `"${createHash('sha256').update(buffer).digest('hex')}"`, base64: buffer.toString('base64') };
  }
}
await collect(dist);
const apiPath = path.join(root, 'server/api.mjs');
const api = await readFile(apiPath, 'utf8');
if (/^\s*import\s/m.test(api)) throw new Error('API must remain self-contained for the dependency-free bundle');
const app = await readFile(path.join(root, 'worker/app.mjs'), 'utf8');
await mkdir(path.join(dist, 'server'), { recursive: true });
await writeFile(path.join(dist, 'server/index.js'), `${api}\n${app}\nconst assets = ${JSON.stringify(assetMap)};\nexport default makeWorker(handleApi, assets, ${JSON.stringify([...scriptHashes])});\n`);
