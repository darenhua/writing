#!/usr/bin/env node
// The web frontend's server: static files only, no app logic. It serves
// index.html for every page, dist/app.js and /health. In production Caddy
// sends /api/* on the same hostname to the backend; in dev set API_ORIGIN
// (npm run dev does) and this server forwards /api/* there itself, so the
// session cookie stays same-origin either way.
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || Number(process.env.WEB_PORT) || 4112;
const host = process.env.HOST || '127.0.0.1';
const apiOrigin = process.env.API_ORIGIN ? new URL(process.env.API_ORIGIN) : null;
const appJs = join(root, 'dist', 'app.js');
// Read per request in dev (no API_ORIGIN means production: cache it).
const page = () => readFileSync(join(root, 'index.html'));
const cached = apiOrigin ? null : page();

createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  if (path === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  } else if (apiOrigin && path.startsWith('/api/')) {
    const upstream = request(
      { host: apiOrigin.hostname, port: apiOrigin.port, method: req.method, path: req.url, headers: { ...req.headers, host: apiOrigin.host } },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => res.headersSent || res.writeHead(502, { 'content-type': 'application/json' }).end('{"error":"Backend unreachable"}'));
    req.pipe(upstream);
  } else if (path === '/app.js') {
    if (!existsSync(appJs)) return res.writeHead(503).end('web/dist/app.js is missing: run npm run build:web');
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    createReadStream(appJs).pipe(res);
  } else if (req.method === 'GET' && (path === '/' || path === '/login' || /^\/(dashboard|stories|research|evals)(\/|$)/.test(path))) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }).end(cached ?? page());
  } else {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}).listen(port, host, () => console.log(`writing web on http://${host}:${port}${apiOrigin ? ` (API ${apiOrigin.origin})` : ''}`));
