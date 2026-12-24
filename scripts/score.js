// Scores the prediction against what vehicles really did, in metres, by replaying recordings in order.
//   node scripts/score.js [file or folder ...] [--name=value]   e.g. --arrivals=0.3
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gunzipSync, constants } from 'node:zlib';
import { loadNetwork } from '../server/feed.js';
import { Predictor, TUNING } from '../server/predict.js';
import { advance, reach } from '../src/scene/motion.js';

/** Groups recorded lines into feed updates: [{ at, v: [report], eta: Map(id -> [[d, t]]) }]. */
export function readRecording(paths) {
  const files = paths.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith('.jsonl.gz')).sort().map((f) => `${p}/${f}`) : [p])), out = [];
  for (const f of files) for (const line of gunzipSync(readFileSync(f), { finishFlush: constants.Z_SYNC_FLUSH }).toString().split('\n')) {
    let r; try { r = JSON.parse(line); } catch { continue; } // blank or cut-off last line
    out.push({ at: r.at, v: r.v.map(([id, trip, t, s, p, d, v, x, y, b, eta]) => ({ id, trip, t, s, p, d, v, x, y, b, eta })) });
  }
  return out.sort((a, b) => a.at - b.at);
}
const q = (a, p) => Math.round(a[Math.floor(a.length * p)] ?? NaN);
export const summary = (a) => { a = Float64Array.from(a).sort(); return { n: a.length, median: q(a, 0.5), p75: q(a, 0.75), p90: q(a, 0.9), mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) }; };

/** Where a vehicle really was, between the reports either side: [line, metres], or null when that is unclear. */
export function truth(l, now, from) {
  let j = from; while (j < l.length - 1 && l[j + 1].t < now) j++; const a = l[j], b = l[j + 1]; if (!b || a.s < 0 || a.s !== b.s || a.t > now || b.t - a.t > 60 || b.d < a.d - 40 || b.d - a.d > 1500) return null;
  return [a.s, a.d + ((b.d - a.d) * (now - a.t)) / (b.t - a.t)];
}

/** Replays snapshots with the given tuning. Every estimate uses only what had arrived by then. */
export function score(net, snaps, tuning = {}) {
  const saved = { ...TUNING }; Object.assign(TUNING, tuning); const hist = new Map();
  for (const s of snaps) for (const v of s.v) { if (!hist.has(v.id)) hist.set(v.id, []); const l = hist.get(v.id); if (!l.length || v.t > l[l.length - 1].t) l.push(v); }
  const pr = new Predictor(net, net.learned), last = new Map(), state = new Map(), pos = new Map(), raw = [], shown = [[], []], warm = Math.min(200, (snaps.at(-1).at - snaps[0].at) * 0.35); let fades = 0, updates = 0;
  snaps.forEach((s, k) => {
    const next = snaps[k + 1]?.at; if (!next || next - s.at > 120) { state.clear(); return; } // gap in the recording
    for (const v of s.v) {
      const p = last.get(v.id); if (p?.t === v.t) { v.own = p.own; v.before = p.before; } else pr.observe(p, v); last.set(v.id, v);
      if (v.s < 0) { state.delete(v.id); continue; } const f = pr.ahead(v, v.eta), rep = { ...v, f }, l = hist.get(v.id); let i = pos.get(v.id) ?? 0; while (i < l.length - 1 && l[i + 1].t <= v.t) i++; pos.set(v.id, i);
      const st = state.get(v.id) ?? {}, known = st.s === v.s; state.set(v.id, st); let m = 0; const marks = [0.1, 0.4, 0.7, 0.95].map((u) => s.at + (next - s.at) * u); updates++;
      for (let t = s.at; t < next; t += 0.5) {
        advance(st, rep, t, 0.5); if (known && t === s.at && st.moved) fades++;
        if (m < 4 && t >= marks[m]) { m++; const tr = s.at - snaps[0].at >= warm && t - v.t <= 130 && truth(l, t, i); if (tr && tr[0] === v.s) { shown[+(v.id % 2)].push(Math.abs(st.d - tr[1])); raw.push(Math.abs(v.d + reach(f, t - v.t) - tr[1])); } }
      }
    }
  });
  Object.assign(TUNING, saved); return { errors: shown.flat(), raw: summary(raw), shown: summary(shown.flat()), evenMean: summary(shown[0]).mean, oddMean: summary(shown[1]).mean, fades: `${((fades / updates) * 100).toFixed(1)}%` };
}

if (process.argv[1]?.endsWith('score.js')) {
  const args = process.argv.slice(2), tuning = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, +v]; })), paths = args.filter((a) => !a.startsWith('--'));
  const snaps = readRecording(paths.length ? paths : ['data/recordings']); if (snaps.length < 5) { console.log('Not enough recorded yet.'); process.exit(1); }
  const r = score(loadNetwork(), snaps, tuning); console.log(`${snaps.length} updates, ${new Date(snaps[0].at * 1000).toLocaleString()} to ${new Date(snaps.at(-1).at * 1000).toLocaleString()}`); console.table({ 'raw estimate': r.raw, 'as shown on the map': r.shown }); console.log('needed a fade:', r.fades);
}
