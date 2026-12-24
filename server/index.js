// Serves the site, the city data and the live vehicle stream.
import http from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync, watchFile } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createGzip, gzipSync, constants } from 'node:zlib';
import { Feed } from './feed.js';

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT) || 5180;
const DIST = resolve('dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

const feed = new Feed(); feed.start();
// pick up better corrections as soon as the nightly learning saves them, without a restart
watchFile('server/data/learned.json', { interval: 10000 }, () => { try { feed.predictor.learned = JSON.parse(readFileSync('server/data/learned.json')).weights; console.log('Loaded new corrections'); } catch (e) { console.warn('Corrections not loaded:', e.message); } });
const clients = new Set();
let frame = null; const encode = (s) => `event: vehicles\ndata: ${JSON.stringify(s)}\n\n`;
feed.listeners.add((s) => { frame = null; const f = (frame = encode(s)); for (const c of clients) c.write(f); });
setInterval(() => { for (const c of clients) c.write(': keep-alive\n\n'); }, 20000).unref();

function sendJson(req, res, data, status = 200) {
  let body = Buffer.from(JSON.stringify(data)); const h = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (/gzip/.test(req.headers['accept-encoding'] || '') && body.length > 1000) { body = gzipSync(body); h['content-encoding'] = 'gzip'; }
  res.writeHead(status, h).end(body);
}

function stream(req, res) {
  const gz = /gzip/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', ...(gz && { 'content-encoding': 'gzip' }) });
  let out = res;
  if (gz) { out = createGzip({ flush: constants.Z_SYNC_FLUSH }); out.pipe(res); }
  out.write(`retry: 4000\n\nevent: clock\ndata: ${Date.now()}\n\n`); if (feed.snapshot.feedTime) out.write((frame ??= encode(feed.snapshot)));
  clients.add(out); req.on('close', () => { clients.delete(out); out.destroy?.(); });
}

function file(req, res, base, path) {
  const f = normalize(join(base, path)); if (!f.startsWith(base + sep) || !existsSync(f) || !statSync(f).isFile()) return false;
  const st = statSync(f), ext = extname(f), tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  const h = { 'content-type': TYPES[ext] || 'application/octet-stream', etag: tag, 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600' };
  if (req.headers['if-none-match'] === tag) { res.writeHead(304, h).end(); return true; }
  const gz = /gzip/.test(req.headers['accept-encoding'] || '') && !['.woff2', '.png'].includes(ext);
  if (gz) h['content-encoding'] = 'gzip'; else h['content-length'] = st.size;
  h.vary = 'accept-encoding'; res.writeHead(200, h); if (req.method === 'HEAD') { res.end(); return true; }
  const s = createReadStream(f); if (gz) s.pipe(createGzip({ level: 5 })).pipe(res); else s.pipe(res); return true;
}

let vite = null;
const server = http.createServer((req, res) => {
  let path; try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return res.writeHead(400).end(); }
  if (path === '/api/stream') return stream(req, res);
  if (path === '/api/vehicles') return sendJson(req, res, feed.snapshot);
  if (path.startsWith('/api/vehicle/')) return sendJson(req, res, { next: feed.nextStops(path.slice(13)) });
  if (path.startsWith('/api/stop/')) return sendJson(req, res, { arrivals: feed.arrivals(path.slice(10)) });
  if (path === '/api/health') {
    const age = Math.round(Date.now() / 1000 - feed.snapshot.feedTime), ok = age < 180;
    return sendJson(req, res, { ok, feedAgeSeconds: age, vehicles: feed.snapshot.vehicles.length, clients: clients.size, scheduleValidUntil: feed.net.validUntil, error: feed.error }, ok ? 200 : 503);
  }
  if (path.startsWith('/data/') && file(req, res, resolve(dev ? 'public' : 'dist'), path)) return;
  if (vite) return vite.middlewares(req, res);
  if (file(req, res, DIST, path === '/' ? '/index.html' : path)) return;
  res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
});
if (dev) vite = await (await import('vite')).createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
server.listen(port, () => console.log(`Toronto Live 3D  http://localhost:${port}`));
