// Small geometry helpers for moving along a polyline. A line is [[x, y], ...] or a flat
// Float32Array view wrapped by `lineView`; `cum` holds the running distance at each point.
export function cumulative(line) {
  const c = new Float64Array(line.length);
  for (let i = 1; i < line.length; i++) c[i] = c[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return c;
}

/**
 * Nearest point on the line. `from`/`to` limit the search to a stretch of the route, and
 * `heading` (degrees clockwise from north) penalises segments that run the wrong way, which
 * separates the two directions of out-and-back routes. Returns { d, off } or null.
 */
export function project(line, cum, x, y, { from = -Infinity, to = Infinity, heading = null } = {}) {
  let best = null, score = Infinity;
  for (let i = 1; i < line.length; i++) {
    if (cum[i] < from || cum[i - 1] > to) continue;
    const ax = line[i - 1][0], ay = line[i - 1][1], dx = line[i][0] - ax, dy = line[i][1] - ay;
    const L = dx * dx + dy * dy; if (!L) continue;
    const len = Math.sqrt(L);
    const lo = Math.max(0, (from - cum[i - 1]) / len), hi = Math.min(1, (to - cum[i - 1]) / len);
    const t = Math.max(lo, Math.min(hi, ((x - ax) * dx + (y - ay) * dy) / L));
    const off = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    let s = off;
    if (heading !== null) {
      const h = (heading * Math.PI) / 180;
      s += 30 * (1 - (dx * Math.sin(h) + dy * Math.cos(h)) / len);
    }
    if (s < score) { score = s; best = { d: cum[i - 1] + t * len, off }; }
  }
  return best;
}

/** Point at distance d along the line, written into `out` as [x, y]. */
export function pointAt(line, cum, d, out = [0, 0]) {
  const n = cum.length;
  if (d <= 0) { out[0] = line[0][0]; out[1] = line[0][1]; return out; }
  if (d >= cum[n - 1]) { out[0] = line[n - 1][0]; out[1] = line[n - 1][1]; return out; }
  let a = 0, b = n - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= d) a = m; else b = m; }
  const t = (d - cum[a]) / (cum[b] - cum[a] || 1);
  out[0] = line[a][0] + (line[b][0] - line[a][0]) * t;
  out[1] = line[a][1] + (line[b][1] - line[a][1]) * t;
  return out;
}
