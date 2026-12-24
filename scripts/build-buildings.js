// City 3D Massing (true roof shapes) -> streamed binary chunks.
//   public/data/b/<cx>_<cy>.bin   detailed chunk
//   public/data/b/far.bin         simplified skyline for the distance
// Work is split by survey tile across worker processes, then merged per chunk.
import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import gdal from 'gdal-async';
import earcut from 'earcut';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mercToLocal, CHUNK } from '../src/geo.js';

const DIR = 'data/raw/mp/x', GDB = `${DIR}/${readdirSync(DIR).find((f) => f.endsWith('.gdb'))}`;
const TMP = 'data/work/b', OUT = 'public/data/b';
const Q = 50; // 2 cm steps
const PAD = 400; // metres a building may stick out of its chunk


function rings(buf, visit) { // walks any WKB geometry and reports each polygon's rings
  let o = 0;
  const geom = () => {
    const le = buf[o] === 1; o += 1;
    const t = le ? buf.readUInt32LE(o) : buf.readUInt32BE(o); o += 4;
    let base = (t & 0xffff) % 1000; const z = (t & 0x80000000) !== 0 || Math.floor((t & 0xffff) / 1000) % 2 === 1;
    const u = () => { const v = buf.readUInt32LE(o); o += 4; return v; };
    if (base === 3 || base === 17) {
      const nr = u(), out = [];
      for (let r = 0; r < nr; r++) {
        const n = u(), p = new Array(n);
        for (let i = 0; i < n; i++) { p[i] = [buf.readDoubleLE(o), buf.readDoubleLE(o + 8), z ? buf.readDoubleLE(o + 16) : 0]; o += z ? 24 : 16; }
        out.push(p);
      }
      visit(out);
    } else if ([4, 5, 6, 7, 15, 16].includes(base)) { const n = u(); for (let i = 0; i < n; i++) geom(); }
    else throw new Error('unexpected geometry ' + t);
  };
  geom();
}

function mesh(blob) {
  // GeoPackage header, then WKB
  const env = [0, 32, 48, 48, 64][(blob[3] >> 1) & 7]; const tris = []; let zmin = Infinity;
  rings(Buffer.from(blob.buffer, blob.byteOffset + 8 + env, blob.length - 8 - env), (rs) => {
    const polys = rs.map((r) => { const q = r.map(([x, y, z]) => [...mercToLocal(x, y), z]); q.pop(); return q; }).filter((q) => q.length > 2);
    if (!polys.length) return;
    for (const p of polys[0]) if (p[2] < zmin) zmin = p[2];
    if (polys.length === 1 && polys[0].length === 3) { tris.push(...polys[0]); return; }
    // triangulate on the axis plane the polygon faces most
    let nx = 0, ny = 0, nz = 0; const a = polys[0];
    for (let i = 0; i < a.length; i++) { const p = a[i], q = a[(i + 1) % a.length]; nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]); }
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz); const [u, v, s] = az >= ax && az >= ay ? [0, 1, nz] : ax >= ay ? [1, 2, nx] : [2, 0, ny];
    const flat = [], holes = [], all = polys.flat(); let c = 0;
    polys.forEach((q, i) => { if (i) holes.push(c); c += q.length; }); for (const p of all) flat.push(p[u], p[v]);
    const id = earcut(flat, holes);
    for (let i = 0; i < id.length; i += 3) {
      const A = all[id[i]], B = all[id[i + 1]], C = all[id[i + 2]];
      const w = (B[u] - A[u]) * (C[v] - A[v]) - (B[v] - A[v]) * (C[u] - A[u]);
      if (w * s >= 0) tris.push(A, B, C); else tris.push(A, C, B);
    }
  });
  if (!tris.length) return null;
  const map = new Map(), pos = [], idx = []; const seen = new Set(); let cx = 0, cy = 0, zmax = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const f = [0, 1, 2].map((k) => {
      const p = tris[i + k], x = Math.round(p[0] * Q), y = Math.round(p[1] * Q), z = Math.round((p[2] - zmin) * Q), key = x + ',' + y + ',' + z;
      let v = map.get(key); if (v === undefined) { v = pos.length / 3; map.set(key, v); pos.push(x / Q, y / Q, z / Q); if (z / Q > zmax) zmax = z / Q; } return v;
    });
    if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) continue;
    if (f.every((v) => pos[v * 3 + 2] < 0.05)) continue; // underside
    const key = [...f].sort((a, b) => a - b).join(); if (seen.has(key)) continue; seen.add(key); idx.push(...f);
  }
  if (!idx.length || zmax < 1.5) return null;
  const n = pos.length / 3; for (let i = 0; i < n; i++) { cx += pos[i * 3] / n; cy += pos[i * 3 + 1] / n; }
  return { pos: Float32Array.from(pos), idx: Uint32Array.from(idx), cx, cy, zmax };
}

function reduce(m, target, error) {
  // work around the building's own centre to keep full float precision
  const p = m.pos.slice(); for (let i = 0; i < p.length; i += 3) { p[i] -= m.cx; p[i + 1] -= m.cy; }
  const [idx] = MeshoptSimplifier.simplify(m.idx, p, 3, Math.min(m.idx.length, Math.max(12, Math.floor(target / 3) * 3)), error, ['ErrorAbsolute', 'Prune']);
  return idx.length ? idx : null;
}
function sloppy(m, target) {
  const p = m.pos.slice(); for (let i = 0; i < p.length; i += 3) { p[i] -= m.cx; p[i + 1] -= m.cy; }
  const [idx] = MeshoptSimplifier.simplifySloppy(m.idx, p, 3, null, Math.floor(target / 3) * 3, 1);
  return idx.length ? idx : m.idx;
}
function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const h = [];
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  for (const dir of [pts, pts.slice().reverse()]) { const s = h.length; for (const p of dir) { while (h.length - s > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 0.5) h.pop(); h.push(p); } h.pop(); }
  return h;
}
const areaOf = (h) => { let a = 0; for (let i = 0; i < h.length; i++) { const p = h[i], q = h[(i + 1) % h.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
/** Distant stand-in: the outline of the real model at several heights, stacked. */
function slabs(m) {
  const n = Math.max(3, Math.min(16, Math.round(m.zmax / 11))), out = [];
  for (let i = 0; i < n; i++) {
    const z = ((i + 0.5) / n) * m.zmax, pts = [];
    for (let t = 0; t < m.idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = m.idx[t + e] * 3, b = m.idx[t + ((e + 1) % 3)] * 3, za = m.pos[a + 2], zb = m.pos[b + 2];
      if (za > z === zb > z) continue; const f = (z - za) / (zb - za);
      pts.push([m.pos[a] + (m.pos[b] - m.pos[a]) * f, m.pos[a + 1] + (m.pos[b + 1] - m.pos[a + 1]) * f]);
    }
    if (pts.length < 3) continue; const h = hull(pts); if (h.length < 3) continue;
    const A = areaOf(h), last = out[out.length - 1], top = ((i + 1) / n) * m.zmax;
    if (last && Math.abs(A - last.A) < last.A * 0.08) last.top = top; else out.push({ h, A, bot: (i / n) * m.zmax, top });
  }
  const pos = [], idx = [];
  for (const s of out) {
    const b = pos.length / 3, k = s.h.length; for (const z of [s.bot, s.top]) for (const p of s.h) pos.push(p[0], p[1], z);
    for (let i = 0; i < k; i++) { const j = (i + 1) % k; idx.push(b + i, b + j, b + k + j, b + i, b + k + j, b + k + i); }
    for (let i = 2; i < k; i++) idx.push(b + k, b + k + i - 1, b + k + i);
  }
  return { pos, idx: Uint32Array.from(idx) };
}
function compact(m, idx) {
  const re = new Map(), pos = []; const out = new Uint32Array(idx.length);
  idx.forEach((v, i) => { let k = re.get(v); if (k === undefined) { k = re.size; re.set(v, k); pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]); } out[i] = k; });
  return { pos, idx: out };
}

async function worker(names) {
  await MeshoptSimplifier.ready;
  const src = gdal.open(GDB);
  for (const name of names) {
    const file = `${TMP}/${name}.gpkg`; if (existsSync(file)) rmSync(file);
    gdal.vectorTranslate(file, src, ['-f', 'GPKG', '-nlt', 'GEOMETRY', '-lco', 'SPATIAL_INDEX=NO', name]).close();
    const db = new DatabaseSync(file, { readOnly: true }); const table = db.prepare('select table_name t, column_name c from gpkg_geometry_columns').get();
    const near = new Map(), far = []; const stat = { n: 0, skip: 0, t0: 0, t1: 0 };
    for (const row of db.prepare(`select "${table.c}" g, buildingid id, bldheight h from "${table.t}"`).iterate()) {
      const m = row.g && mesh(row.g); if (!m) { stat.skip++; continue; }
      stat.n++; stat.t0 += m.idx.length / 3;
      let idx = m.idx; if (idx.length > 90) idx = reduce(m, 0, idx.length > 6000 ? 0.3 : 0.12) || idx;
      const cap = 3 * Math.min(14000, 5000 + m.zmax * 45); // a few surveyed towers carry 100k+ triangles of balcony detail
      for (const e of [0.5, 0.8, 1.2]) if (idx.length > cap) idx = reduce(m, cap, e) || idx;
      if (idx.length > cap * 1.3) idx = sloppy(m, cap);
      const a = compact(m, idx); stat.t1 += a.idx.length / 3;
      const seed = (Number(row.id) * 2654435761) >>> 0; const rec = { h: m.zmax, seed: seed & 1023, ...a };
      const k = `${Math.floor(m.cx / CHUNK)}_${Math.floor(m.cy / CHUNK)}`; if (!near.has(k)) near.set(k, []); near.get(k).push(rec);
      if (m.zmax > 22) far.push({ h: m.zmax, seed: seed & 1023, chunk: k, ...slabs(m) });
    }
    db.close(); rmSync(file);
    const ser = (l) => l.map((r) => [r.h, r.seed, r.pos.map((v) => Math.round(v * Q) / Q), [...r.idx], r.chunk]);
    writeFileSync(`${TMP}/${name}.json`, [...near].map(([k, l]) => JSON.stringify([k, ser(l)])).join('\n'));
    writeFileSync(`${TMP}/${name}.far.json`, JSON.stringify(ser(far)));
    process.send(stat);
  }
  process.disconnect();
}

// layout: u32 vertexCount, u32 indexCount, u32 indexBytes(2|4), f32 ox, oy, step, zstep ;
//         u16 x, y, z, meta per vertex ; indices.   meta = seed(10 bits) << 6 | height class
function pack(list, ox, oy, step, zstep) {
  let nv = 0, ni = 0; for (const r of list) { nv += r[2].length / 3; ni += r[3].length; }
  const wide = nv > 65535 ? 4 : 2; const b = Buffer.alloc(28 + nv * 8 + ni * wide);
  b.writeUInt32LE(nv, 0); b.writeUInt32LE(ni, 4); b.writeUInt32LE(wide, 8); b.writeFloatLE(ox, 12); b.writeFloatLE(oy, 16); b.writeFloatLE(step, 20); b.writeFloatLE(zstep, 24);
  let v = 0, i = 28 + nv * 8; const q = (n) => Math.max(0, Math.min(65535, Math.round(n)));
  for (const [h, seed, pos, idx] of list) {
    const meta = (seed << 6) | Math.min(63, Math.round(h / 4)); const base = v;
    for (let k = 0; k < pos.length; k += 3) { const o = 28 + v++ * 8; b.writeUInt16LE(q((pos[k] - ox) / step), o); b.writeUInt16LE(q((pos[k + 1] - oy) / step), o + 2); b.writeUInt16LE(q(pos[k + 2] / zstep), o + 4); b.writeUInt16LE(meta, o + 6); }
    for (const t of idx) { if (wide === 4) b.writeUInt32LE(base + t, i); else b.writeUInt16LE(base + t, i); i += wide; }
  }
  return b;
}

async function main() {
  mkdirSync(TMP, { recursive: true }); mkdirSync(OUT, { recursive: true });
  const src = gdal.open(GDB); const names = src.layers.map((l) => [l.name, l.features.count()]).filter(([n]) => n.startsWith('Multipatch_')).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const n = Math.max(2, Math.min(6, os.cpus().length - 2)); const groups = Array.from({ length: n }, () => []); names.forEach((x, i) => groups[i % n].push(x));
  const sum = { n: 0, skip: 0, t0: 0, t1: 0 };
  const codes = await Promise.all(groups.map((g) => new Promise((done) => { const c = fork(process.argv[1], g); c.on('message', (s) => { for (const k in s) sum[k] += s[k]; }); c.on('exit', done); })));
  if (codes.some(Boolean)) { console.error('worker failed', codes); process.exit(1); }
  const chunks = new Map(); let far = [];
  for (const name of names) {
    const t = readFileSync(`${TMP}/${name}.json`, 'utf8'); if (t) for (const line of t.split('\n')) { const [k, l] = JSON.parse(line); if (!chunks.has(k)) chunks.set(k, []); const c = chunks.get(k); for (const r of l) c.push(r); }
    for (const r of JSON.parse(readFileSync(`${TMP}/${name}.far.json`))) far.push(r);
  }
  let bytes = 0; const index = {};
  for (const [k, l] of chunks) { const [cx, cy] = k.split('_').map(Number); const b = pack(l, cx * CHUNK - PAD, cy * CHUNK - PAD, 0.02, 0.02); writeFileSync(`${OUT}/${k}.bin`, b); bytes += b.length; let top = 0; for (const r of l) if (r[0] > top) top = r[0]; index[k] = Math.round(top); }
  // the skyline file also stores, per vertex, which chunk it belongs to, so the browser can
  // hide a stand-in the moment its detailed chunk has loaded
  const order = Object.keys(index), at = new Map(order.map((k, i) => [k, i])); const ids = [];
  for (const r of far) for (let i = 0; i < r[2].length; i += 3) ids.push(at.get(r[4]));
  const fb = Buffer.concat([pack(far, -32000, -32000, 1, 0.02), Buffer.from(Uint16Array.from(ids).buffer)]); writeFileSync(`${OUT}/far.bin`, fb);
  writeFileSync(`${OUT}/index.json`, JSON.stringify(index)); rmSync(TMP, { recursive: true });
  console.log({ ...sum, chunks: chunks.size, MB: +(bytes / 1e6).toFixed(1), farBuildings: far.length, farMB: +(fb.length / 1e6).toFixed(1) });
}

if (process.argv[2]) await worker(process.argv.slice(2)); else await main();
