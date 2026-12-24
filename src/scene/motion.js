// Shows every vehicle where it should be right now. The TTC reports each one about every 30 s and
// the report is already ~30 s old on arrival, so the server predicts how far it will have
// travelled since (server/predict.js). Here that prediction is played against the clock, and when
// a new report shows it was off, the vehicle speeds up or slows down until it agrees.
import { pointAt } from '../path.js';

/** Seconds after a report at which the server predicts the distance travelled. */
export const HORIZON = [0, 15, 30, 45, 60, 80, 100, 130];
/** Metres travelled h seconds after the report. Stops growing after the last step. */
export function reach(steps, h) {
  let i = 0; while (i < HORIZON.length - 2 && HORIZON[i + 1] < h) i++;
  const u = Math.max(0, Math.min(1, (h - HORIZON[i]) / (HORIZON[i + 1] - HORIZON[i]))); return steps[i] + (steps[i + 1] - steps[i]) * u;
}
/** settle: seconds to work off an error. rush: top catch-up speed in m/s, unless the road is faster.
 * behind / ahead: metres off at which a vehicle fades to the right place instead of driving or waiting. */
export const MOTION = { settle: 5, rush: 14, behind: 250, ahead: 180 };
const COAST = 7; // seconds a vehicle off its route keeps its reported speed

/** Moves `st` ({ s, d } on a route line, or { x, y, b } off it, plus speed in m/s) to time `now`, given its latest report. */
export function advance(st, rep, now, dt) {
  const h = Math.max(0, now - rep.t); st.moved = false;
  if (rep.s >= 0) {
    const goal = rep.d + (rep.f ? reach(rep.f, h) : 0), gap = goal - st.d;
    const pace = rep.f ? Math.max(0, reach(rep.f, h + 1) - reach(rep.f, h)) : 0;
    if (st.s !== rep.s || gap > MOTION.behind || gap < -MOTION.ahead) { st.s = rep.s; st.d = goal; st.speed = pace; st.moved = true; return st; } // first sight, new trip or badly off
    const want = Math.max(0, Math.min(Math.max(MOTION.rush, pace * 1.35), pace + gap / MOTION.settle)); // never reverses: a vehicle that got ahead waits
    st.speed += (want - st.speed) * (1 - Math.exp(-dt / 1.2)); if (st.speed < 0.05) st.speed = 0; st.d += st.speed * dt; return st;
  }
  const v = (rep.v || 0) / 3.6, run = v * COAST * (1 - Math.exp(-h / COAST)), a = ((rep.b || 0) * Math.PI) / 180;
  st.s = -1; st.d = 0; st.b = rep.b || 0; st.x = rep.x + Math.sin(a) * run; st.y = rep.y + Math.cos(a) * run; st.speed = v * Math.exp(-h / COAST); return st;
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
