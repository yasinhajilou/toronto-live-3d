// Learns from recordings how vehicles really behave in each situation (held up, at a stop, moving fast ...)
// and writes the corrections the server applies. The background recorder does this every night, with a
// check that the result really is better (scripts/nightly.js). By hand, without that check: npm run learn
//   node scripts/learn.js [file or folder ...] [--out=file]
import { writeFileSync } from 'node:fs';
import { loadNetwork } from '../server/feed.js';
import { Predictor } from '../server/predict.js';
import { readRecording, truth } from './score.js';

const MAX = 60000; // examples kept per situation, a fair sample of all of them

/** Corrections learned from these recordings, read one at a time to keep memory low. */
export function learnFrom(net, paths) {
  const groups = {}, counts = {}; let updates = 0;
  for (const path of paths) { // one source at a time, each with a fresh view of traffic
    const snaps = readRecording([path]), pr = new Predictor(net), last = new Map(), hist = new Map(), pos = new Map(); updates += snaps.length;
    for (const s of snaps) for (const v of s.v) { if (!hist.has(v.id)) hist.set(v.id, []); const l = hist.get(v.id); if (!l.length || v.t > l[l.length - 1].t) l.push(v); }
    snaps.forEach((s, k) => {
      const next = snaps[k + 1]?.at, use = next && next - s.at < 120 && s.at - snaps[0].at > 120;
      for (const v of s.v) {
        const p = last.get(v.id); if (p?.t === v.t) { v.own = p.own; v.before = p.before; } else pr.observe(p, v); last.set(v.id, v); if (!use || v.s < 0) continue;
        const l = hist.get(v.id); let i = pos.get(v.id) ?? 0; while (i < l.length - 1 && l[i + 1].t <= v.t) i++; pos.set(v.id, i);
        const hs = [0.1, 0.4, 0.7, 0.95].map((u) => s.at + (next - s.at) * u - v.t).filter((h) => h > 0 && h <= 110); if (!hs.length) continue; const key = pr.situation(v), g = (groups[key] ??= []);
        pr.estimate(v, v.eta, hs).forEach(({ go, x }, n) => { const tr = truth(l, v.t + hs[n], i); if (!tr || tr[0] !== v.s) return; const row = [[1, ...x], tr[1] - v.d - go], seen = (counts[key] = (counts[key] || 0) + 1); if (g.length < MAX) g.push(row); else { const at = Math.floor(Math.random() * seen); if (at < MAX) g[at] = row; } });
      }
    });
  }
  const weights = {}; for (const [k, rows] of Object.entries(groups)) if (rows.length >= 1000) weights[k] = fit(rows);
  return { updates, counts, weights };
}

/** Weights with the least absolute error (robust to odd vehicles), pulled slightly towards no correction. */
function fit(rows) {
  const n = rows[0][0].length, sc = Array.from({ length: n }, (_, j) => Math.sqrt(rows.reduce((s, [x]) => s + x[j] * x[j], 0) / rows.length) || 1); let w = new Array(n).fill(0);
  for (let it = 0; it < 25; it++) {
    const M = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (const [x, y] of rows) { let p = 0; for (let j = 0; j < n; j++) p += (w[j] * x[j]) / sc[j]; const k = 1 / Math.max(4, Math.abs(y - p)); for (let a = 0; a < n; a++) { const q = (k * x[a]) / sc[a]; for (let b = 0; b < n; b++) M[a][b] += (q * x[b]) / sc[b]; M[a][n] += q * y; } }
    let tr = 0; for (let a = 0; a < n; a++) tr += M[a][a]; for (let a = 0; a < n; a++) M[a][a] += (tr / n) * 0.01;
    for (let a = 0; a < n; a++) { let p = a; for (let b = a + 1; b < n; b++) if (Math.abs(M[b][a]) > Math.abs(M[p][a])) p = b; [M[a], M[p]] = [M[p], M[a]]; for (let b = 0; b < n; b++) if (b !== a) { const t = M[b][a] / M[a][a]; for (let c = a; c <= n; c++) M[b][c] -= t * M[a][c]; } }
    w = M.map((r, a) => r[n] / r[a]);
  }
  return w.map((x, j) => +(x / sc[j]).toFixed(4));
}
if (process.argv[1]?.endsWith('learn.js')) {
  const args = process.argv.slice(2), out = args.find((a) => a.startsWith('--out='))?.slice(6) || 'server/data/learned.json', paths = args.filter((a) => !a.startsWith('--'));
  const { updates, counts, weights } = learnFrom(loadNetwork(), paths.length ? paths : ['data/recordings']);
  writeFileSync(out, JSON.stringify({ learnedFrom: `${updates} updates`, weights }, null, 1) + '\n'); console.table(counts);
}
