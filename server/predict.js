// Estimates where a vehicle is right now. A TTC position is already ~30 s old when it is
// published, so each vehicle is walked forward along its route from its last report, using
//   1. the planned pace of its own trip, which differs by hour and day,
//   2. live traffic: how fast vehicles have just been moving on the same stretch, and
//   3. the speed it reported, which matters for the first few seconds,
// and averaged with the TTC's own arrival estimates where there are any.
import { pointAt } from '../src/path.js';
import { HORIZON } from '../src/scene/motion.js';

const CELL = 250, HALF_LIFE = 600; // metres, seconds
const FALLBACK = 4.5; // m/s including stops, for trips missing from the schedule

// Chosen by replaying a recorded evening of the live feed. Seconds; higher prior/own = trust recent evidence less.
export const TUNING = { prior: 150, own: 240, tau: 12, traffic: true, arrivals: 0.6 };

export class Traffic {
  constructor() { this.cells = new Map(); this.city = { o: 0, p: 0, t: 0 }; }
  #fade(c, t) { if (t > c.t) { const k = 0.5 ** ((t - c.t) / HALF_LIFE); c.o *= k; c.p *= k; c.t = t; } return c; }
  /** `took` real seconds were needed for a stretch planned at `planned` seconds. */
  add(key, took, planned, t) {
    if (!this.cells.has(key)) this.cells.set(key, { o: 0, p: 0, t }); const c = this.#fade(this.cells.get(key), t); c.o += took; c.p += planned;
    const g = this.#fade(this.city, t); g.o += took; g.p += planned;
  }
  /** Above 1: slower than planned. Falls back to the city-wide figure where little is known. */
  factor(key, t) {
    const g = this.#fade(this.city, t), city = clamp((3000 + g.o) / (3000 + g.p)), c = this.cells.get(key); if (!c) return city;
    this.#fade(c, t); return clamp((TUNING.prior * city + c.o) / (TUNING.prior + c.p));
  }
  prune(t) { for (const [k, c] of this.cells) if (t - c.t > HALF_LIFE * 6) this.cells.delete(k); }
}
const clamp = (x) => Math.max(0.4, Math.min(3.5, x));

export class Predictor {
  /** `learned`: corrections per situation, from scripts/learn.js. */
  constructor(net, learned = null) { this.net = net; this.learned = learned; this.traffic = new Traffic(); this.paces = new Map(); }

  #pace(trip) {
    const id = this.net.trips[trip]?.[2]; if (id === undefined) return null;
    if (!this.paces.has(id)) this.paces.set(id, this.net.paces[id].split(' ').map(Number)); return this.paces.get(id);
  }
  /** Planned speed in m/s at distance d, and where that figure stops applying. */
  #planned(v, d) {
    const pat = v.p >= 0 && this.net.patterns[v.p], pace = pat && pat.s === v.s && this.#pace(v.trip); if (!pace) return [FALLBACK, Infinity];
    let lo = 0, hi = pat.d.length - 1; if (d >= pat.d[hi]) return [FALLBACK, Infinity]; if (d < pat.d[0]) return [FALLBACK, pat.d[0]];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pat.d[m] <= d) lo = m; else hi = m; }
    return [Math.max(1.2, Math.min(22, (pat.d[hi] - pat.d[lo]) / pace[lo])), pat.d[hi]];
  }
  #key(s, d) {
    const line = this.net.lines[s], cum = this.net.cum[s], a = pointAt(line, cum, Math.max(0, d - 15), []), b = pointAt(line, cum, d + 15, []);
    return `${Math.floor(b[0] / CELL)},${Math.floor(b[1] / CELL)},${Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) / Math.PI) * 2 + 4) % 4}`;
  }
  #atTerminal(v) { const c = this.net.cum[v.s]; return v.d < 60 || v.d > c[c.length - 1] - 60; }

  /** Learns from two reports of the same vehicle. Returns how it did against the plan. */
  learn(a, b) {
    const T = b.t - a.t, D = b.d - a.d; if (a.s < 0 || a.s !== b.s || T < 5 || T > 150 || D < -30 || D > T * 28 || this.#atTerminal(a) || this.#atTerminal(b)) return null;
    const parts = []; let d = a.d, plan = 0;
    while (d < b.d) { const [v, end] = this.#planned(b, d), e = Math.min(b.d, end, d + 100), p = (e - d) / v; parts.push([this.#key(b.s, (d + e) / 2), p]); plan += p; d = e; }
    if (plan < 0.5) this.traffic.add(this.#key(b.s, b.d), T, 0, b.t); else for (const [k, p] of parts) this.traffic.add(k, (T * p) / plan, p, b.t);
    return [T, plan];
  }

  /** Call for every new report `v`, with the vehicle's previous one: learns traffic and notes its recent progress. */
  observe(prev, v) {
    v.own = v.before = null; if (!prev || prev.trip !== v.trip) return;
    const r = this.learn(prev, v), o = prev.own; v.own = r && [r[0] + (o?.[0] || 0) * 0.6, r[1] + (o?.[1] || 0) * 0.6];
    if (prev.s === v.s && v.s >= 0) v.before = [v.d - prev.d, v.t - prev.t, prev.v]; // metres, seconds, km/h
  }

  /** The situation a report describes; each has its own learned correction. */
  situation(v) {
    if (this.#atTerminal(v) && v.v < 4) return 'terminal'; if (v.v >= 40) return 'fast'; if (v.v >= 20) return 'medium'; if (v.v >= 3) return 'slow';
    const n = this.#nextStop(v); return (n !== null && n < 30 ? 'at stop' : 'held up') + (v.before && Math.abs(v.before[0]) < 10 ? ', still' : '');
  }
  #nextStop(v) { const p = this.net.patterns[v.p]; if (!p || p.s !== v.s) return null; const d = p.d.find((q) => q >= v.d - 15); return d === undefined ? null : d - v.d; }

  /**
   * Metres travelled at each HORIZON step after report v. `arrivals` are the TTC's own
   * estimates for its next stops as [distance along the route, time].
   */
  ahead(v, arrivals) {
    if (v.s < 0) return null; const L = this.net.cum[v.s].at(-1), w = this.learned?.[this.situation(v)]; let last = 0;
    return this.estimate(v, arrivals, HORIZON).map(({ go, x }, i) => {
      if (w) { let fix = w[0]; for (let j = 0; j < x.length; j++) fix += w[j + 1] * x[j]; go += Math.max(-250, Math.min(250, fix)) * Math.min(1, HORIZON[i] / 20); }
      last = Math.max(last, Math.min(L - v.d, go)); return Math.round(last);
    });
  }

  /** For each time in `hs`: the uncorrected estimate `go`, and `x`, the clues the learned correction weighs. */
  estimate(v, arrivals, hs) {
    const L = this.net.cum[v.s].at(-1), v0 = v.v / 3.6, parked = this.#atTerminal(v) && v0 < 1, own = v.own;
    const mine = own ? clamp((TUNING.own + own[0]) / (TUNING.own + own[1])) : 1; let d = v.d, t = 0, first = 0; const at = [[0, d]], max = hs.at(-1);
    while (t < max && d < L) {
      const [sp, end] = this.#planned(v, d), e = Math.min(L, end, d + 100), real = sp / clamp((TUNING.traffic ? this.traffic.factor(this.#key(v.s, (d + e) / 2), v.t) : 1) * mine); if (!first) first = real;
      t += (e - d) / real; d = e; at.push([t, d]);
    }
    const ns = Math.max(0, Math.min(400, this.#nextStop(v) ?? 200)); let j = 0;
    return hs.map((h) => {
      while (j < at.length - 2 && at[j + 1][0] < h) j++; const [t0, d0] = at[j], [t1, d1] = at[Math.min(j + 1, at.length - 1)], roll = TUNING.tau * (1 - Math.exp(-h / TUNING.tau));
      const plan = parked ? 0 : Math.max(0, (t1 > t0 ? d0 + (d1 - d0) * Math.min(1, (h - t0) / (t1 - t0)) : d1) - v.d + (v0 - first) * roll), ttc = parked || !arrivals ? null : between(v, arrivals, v.t + h);
      const go = ttc === null ? plan : plan + (ttc - plan) * TUNING.arrivals, H = Math.min(h, 110);
      return { go, x: [plan, ttc ?? plan, v0 * roll, H, v.before ? (Math.max(0, v.before[0]) / v.before[1]) * H : go, ns * Math.min(1, h / 45), ((v.before?.[2] ?? v.v) / 3.6) * 10] };
    });
  }
}

/** Metres past report v at `time`, going by the TTC's arrival estimates, or null beyond the last one. */
function between(v, arrivals, time) {
  let d0 = v.d, t0 = v.t;
  for (const [d, t] of arrivals) { if (d <= v.d + 5 || t <= t0) continue; if (time <= t) return d0 + ((d - d0) * (time - t0)) / (t - t0) - v.d; d0 = d; t0 = t; }
  return null;
}
