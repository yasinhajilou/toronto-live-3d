// Turns the TTC schedule (GTFS) into compact files:
//   public/data/shapes.bin + shapes.json : route geometry shared by browser and server
//   public/data/network.json             : routes and stops for the interface
//   server/data/trips.json               : trip -> shape / stop pattern lookup (server only)
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import { toLocal } from '../src/geo.js';
import { cumulative, project } from '../src/path.js';

const DIR = process.env.GTFS_DIR || 'data/raw/cg/x';
const read = (f) => parse(readFileSync(`${DIR}/${f}.txt`), { columns: true, bom: true });
mkdirSync('public/data', { recursive: true });
mkdirSync('server/data', { recursive: true });

const routes = read('routes');
const stopsRaw = read('stops').filter((s) => s.stop_lat && s.stop_lon);
const trips = read('trips');
const surface = new Set(routes.filter((r) => r.route_type === '0' || r.route_type === '3').map((r) => r.route_id));

// --- shapes, thinned to within 0.4 m of the original line
function simplify(p, tol) {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const st = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let m = 0, k = -1;
    const [ax, ay] = p[a], dx = p[b][0] - ax, dy = p[b][1] - ay, L = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const t = L ? Math.max(0, Math.min(1, ((p[i][0] - ax) * dx + (p[i][1] - ay) * dy) / L)) : 0;
      const d = Math.hypot(p[i][0] - ax - t * dx, p[i][1] - ay - t * dy);
      if (d > m) { m = d; k = i; }
    }
    if (m > tol) { keep[k] = 1; st.push([a, k], [k, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
const wanted = new Map();
for (const t of trips) if (surface.has(t.route_id) && t.shape_id) wanted.set(t.shape_id, t.route_id);
const raw = new Map();
for (const line of readFileSync(`${DIR}/shapes.txt`, 'utf8').split('\n').slice(1)) {
  const c = line.split(','); if (!wanted.has(c[0])) continue;
  if (!raw.has(c[0])) raw.set(c[0], []);
  raw.get(c[0]).push([+c[3], ...toLocal(+c[2], +c[1])]);
}
const shapeIds = [...raw.keys()].sort();
const shapeIndex = new Map(shapeIds.map((s, i) => [s, i]));
const lines = shapeIds.map((id) => {
  const p = raw.get(id).sort((a, b) => a[0] - b[0]).map((q) => [Math.round(q[1] * 10) / 10, Math.round(q[2] * 10) / 10]);
  return simplify(p.filter((q, i) => !i || q[0] !== p[i - 1][0] || q[1] !== p[i - 1][1]), 0.4);
});
const total = lines.reduce((n, l) => n + l.length, 0);
const bin = new Float32Array(total * 2); let o = 0; const offsets = [0];
for (const l of lines) { for (const [x, y] of l) { bin[o++] = x; bin[o++] = y; } offsets.push(o / 2); }
writeFileSync('public/data/shapes.bin', Buffer.from(bin.buffer));

// --- stop patterns, streamed because stop_times is ~550 MB
const stopIdx = new Map(stopsRaw.map((s, i) => [s.stop_id, i]));
const tripInfo = new Map(trips.map((t) => [t.trip_id, t]));
const patterns = new Map(); const patList = []; const tripsOut = {}; const heads = new Map(); const paces = new Map();
const secs = (hms) => { const [h, m, s] = hms.split(':'); return h * 3600 + m * 60 + +s; };
const flush = (id, stops) => {
  const t = tripInfo.get(id); if (!t || !surface.has(t.route_id)) return;
  stops.sort((a, b) => a[0] - b[0]);
  const s = shapeIndex.get(t.shape_id) ?? -1;
  const key = s + '|' + stops.map((x) => x[1]).join(',');
  let p = patterns.get(key);
  if (p === undefined) { p = patList.length; patterns.set(key, p); patList.push({ s, r: t.route_id, st: stops.map((x) => x[1]), sq: stops.map((x) => x[0]) }); }
  if (!heads.has(t.trip_headsign)) heads.set(t.trip_headsign, heads.size);
  // planned seconds between stops: every trip has its own, so rush hour and late evening differ
  const pace = stops.slice(1).map((x, i) => Math.max(1, x[2] - stops[i][2])).join(' '); if (!paces.has(pace)) paces.set(pace, paces.size);
  tripsOut[id] = [p, heads.get(t.trip_headsign), paces.get(pace)];
};
let rest = '', cur = null, buf = [], first = true;
for await (const chunk of createReadStream(`${DIR}/stop_times.txt`, { highWaterMark: 1 << 22, encoding: 'utf8' })) {
  const text = rest + chunk; const end = text.lastIndexOf('\n'); rest = text.slice(end + 1);
  let i = first ? text.indexOf('\n') + 1 : 0; first = false;
  while (i <= end) {
    const e = text.indexOf('\n', i); if (e < 0) break;
    const a = text.indexOf(',', i), b = text.indexOf(',', a + 1), c = text.indexOf(',', b + 1), d = text.indexOf(',', c + 1), f = text.indexOf(',', d + 1);
    const id = text.slice(i, a);
    if (id !== cur) { if (cur) flush(cur, buf); cur = id; buf = []; }
    buf.push([+text.slice(d + 1, f), text.slice(c + 1, d), secs(text.slice(a + 1, b))]);
    i = e + 1;
  }
}
if (cur) flush(cur, buf);

// distance of every stop along its shape, found by walking forward along the line
const cum = lines.map(cumulative); const usedStops = new Map();
for (const p of patList) {
  const line = lines[p.s]; let at = 0;
  p.d = p.st.map((id) => {
    const s = stopsRaw[stopIdx.get(id)];
    if (!s || !line) return Math.round(at);
    const [x, y] = toLocal(+s.stop_lon, +s.stop_lat);
    const q = project(line, cum[p.s], x, y, { from: at - 5, to: at + 4000 }) ?? { d: at };
    at = Math.max(at, q.d); return Math.round(at);
  });
  for (const id of p.st) { if (!usedStops.has(id)) usedStops.set(id, new Set()); usedStops.get(id).add(p.r); }
}
const info = parse(readFileSync(`${DIR}/feed_info.txt`), { columns: true, bom: true })[0];
writeFileSync('server/data/trips.json', JSON.stringify({ patterns: patList, heads: [...heads.keys()], paces: [...paces.keys()], trips: tripsOut, validUntil: info.feed_end_date }));
writeFileSync('public/data/shapes.json', JSON.stringify({ offsets, routes: shapeIds.map((s) => wanted.get(s)) }));
writeFileSync('public/data/network.json', JSON.stringify({
  validUntil: info.feed_end_date,
  routes: routes.filter((r) => surface.has(r.route_id)).map((r) => ({ id: r.route_id, name: r.route_long_name, kind: r.route_type === '0' ? 'streetcar' : 'bus', color: '#' + r.route_color })),
  stops: stopsRaw.filter((s) => usedStops.has(s.stop_id)).map((s) => {
    const [x, y] = toLocal(+s.stop_lon, +s.stop_lat);
    return [s.stop_id, s.stop_name, Math.round(x * 10) / 10, Math.round(y * 10) / 10, [...usedStops.get(s.stop_id)].join(' '), s.stop_code];
  }),
}));
console.log({ shapes: lines.length, points: total, patterns: patList.length, trips: Object.keys(tripsOut).length, stops: usedStops.size, paces: paces.size });
