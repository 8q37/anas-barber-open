// This entry is bundled with the shared API and public assets by build-worker.mjs.
// Asset bytes are embedded for Sites; ordinary Cloudflare static assets may also be used.
export function makeWorker(handleApi, assets, scriptHashes = []) {
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(' ')}`,
    "style-src 'self'",
    "img-src 'self' data:",
    "media-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; ');
  const headersFor = (asset) => ({
    'Content-Type': asset.type,
    'Cache-Control': asset.type.startsWith('text/html') ? 'no-cache' : 'public, max-age=300',
    'ETag': asset.etag,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(asset.type.startsWith('text/html') ? { 'Content-Security-Policy': csp } : {}),
  });
  function serveStatic(request) {
    const url = new URL(request.url);
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Bad request', { status: 400 }); }
    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';
    const asset = assets[pathname];
    if (!asset) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    const headers = headersFor(asset);
    if (request.headers.get('If-None-Match') === asset.etag) return new Response(null, { status: 304, headers });
    const bytes = Uint8Array.from(atob(asset.base64), c => c.charCodeAt(0));
    headers['Content-Length'] = String(bytes.length);
    headers['Accept-Ranges'] = 'bytes';
    const range = request.headers.get('Range');
    // MP4 byte ranges keep playback/seeking working on Safari and iPhone.
    if (range && (!request.headers.has('If-Range') || request.headers.get('If-Range') === asset.etag)) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match && (match[1] || match[2])) {
        const start = match[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match[2]));
        const end = match[1] ? (match[2] ? Math.min(bytes.length - 1, Number(match[2])) : bytes.length - 1) : bytes.length - 1;
        if (start >= bytes.length || start > end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${bytes.length}`, 'Content-Length': '0' } });
        headers['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`;
        headers['Content-Length'] = String(end - start + 1);
        return new Response(request.method === 'HEAD' ? null : bytes.slice(start, end + 1), { status: 206, headers });
      }
    }
    return new Response(request.method === 'HEAD' ? null : bytes, { headers });
  }
  return {
    async fetch(request, env = {}, ctx) {
      if (new URL(request.url).pathname.startsWith('/api/')) return handleApi(request, env, ctx);
      return serveStatic(request);
    }
  };
}
