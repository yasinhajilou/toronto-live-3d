// Turns TTC reports (one every ~30 s per vehicle) into continuous movement.
// Playback runs DELAY seconds behind the clock so there is normally a real report on both
// sides of the moment being drawn: positions are interpolated, not guessed.
import { pointAt } from '../path.js';

export const DELAY = 42;
const COAST = 7; // seconds; how quickly a vehicle eases to a stop if reports dry up

/** Adds a report, dropping duplicates and old history. */
export function push(buf, s) {
  const last = buf[buf.length - 1]; if (last && s.t <= last.t) return false;
  if (last && last.s === s.s && s.s >= 0 && s.d < last.d && last.d - s.d < 80) s = { ...s, d: last.d }; // GPS jitter while standing still
  buf.push(s); if (buf.length > 6) buf.shift(); return true;
}

const along = (a, b) => a.s >= 0 && a.s === b.s && b.d >= a.d;

/** Position at time t: { s, d } on a route line or { x, y, b } off route, plus speed in m/s. */
export function sample(buf, t, out = {}) {
  const n = buf.length; let i = n - 1; while (i > 0 && buf[i].t > t) i--;
  const a = buf[i], b = buf[i + 1]; out.s = a.s; out.d = a.d; out.x = a.x; out.y = a.y; out.b = a.b ?? 0; out.speed = 0; out.mix = null;
  if (t <= a.t) return out;
  if (!b) {
    const v = (a.v || 0) / 3.6, dt = t - a.t, run = v * COAST * (1 - Math.exp(-dt / COAST)); out.speed = v * Math.exp(-dt / COAST);
    if (a.s >= 0) out.d = a.d + run; else { const h = (out.b * Math.PI) / 180; out.x += Math.sin(h) * run; out.y += Math.cos(h) * run; }
    return out;
  }
  const T = b.t - a.t, u = (t - a.t) / T;
  if (along(a, b)) {
    // monotone cubic: honours reported speeds, never runs backwards or overshoots
    const sec = (b.d - a.d) / T, m0 = Math.min((a.v || 0) / 3.6, 3 * sec), m1 = Math.min((b.v || 0) / 3.6, 3 * sec), u2 = u * u, u3 = u2 * u;
    out.d = a.d * (2 * u3 - 3 * u2 + 1) + m0 * T * (u3 - 2 * u2 + u) + b.d * (3 * u2 - 2 * u3) + m1 * T * (u3 - u2);
    out.speed = Math.max(0, (a.d * (6 * u2 - 6 * u) + b.d * (6 * u - 6 * u2)) / T + m0 * (3 * u2 - 4 * u + 1) + m1 * (3 * u2 - 2 * u)); return out;
  }
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  if (dist > 900) { if (u > 0.5) { out.s = b.s; out.d = b.d; out.x = b.x; out.y = b.y; out.b = b.b ?? 0; } return out; } // reassigned elsewhere
  out.s = -1; out.x = a.x + (b.x - a.x) * u; out.y = a.y + (b.y - a.y) * u; out.speed = dist / T;
  if (dist > 8) out.b = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI; return out;
}

const p0 = [0, 0], p1 = [0, 0];
/**
 * World pose of a rigid section whose centre is `offset` metres ahead of the vehicle centre.
 * Uses the two axle points on the route line, so sections swing through corners naturally.
 */
export function pose(state, line, cum, offset, half, lane, out = {}) {
  let hx, hy;
  if (state.s >= 0 && line) {
    const L = cum[cum.length - 1], c = Math.max(half + 0.1, Math.min(L - half - 0.1, state.d + offset));
    pointAt(line, cum, c - half, p0); pointAt(line, cum, c + half, p1); hx = p1[0] - p0[0]; hy = p1[1] - p0[1]; const l = Math.hypot(hx, hy) || 1; hx /= l; hy /= l;
    out.x = (p0[0] + p1[0]) / 2; out.y = (p0[1] + p1[1]) / 2;
  } else { const h = (state.b * Math.PI) / 180; hx = Math.sin(h); hy = Math.cos(h); out.x = state.x + hx * offset; out.y = state.y + hy * offset; }
  if (state.s >= 0) { out.x += hy * lane; out.y -= hx * lane; } // keep right
  out.hx = hx; out.hy = hy; return out;
}
