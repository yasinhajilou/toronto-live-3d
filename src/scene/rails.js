// The TTC's route lines can sit several metres off the real track. This finds the mapped rail
// beside a streetcar so it can be drawn on it. Rails come from the base map tiles in view.
import { toLocal } from '../geo.js';
const CELL = 24, REACH = 14;

export class Rails {
  constructor() { this.grid = new Map(); }
  static fromMap(map) {
    const r = new Rails(); const dirty = () => { r.dirty = true; }; map.on('sourcedata', (e) => e.sourceId === 'omt' && e.tile && dirty()); map.on('moveend', dirty); r.dirty = true;
    setInterval(() => { if (!r.dirty || map.getZoom() < 15 || !map.getSource('omt')) return; r.dirty = false; const lines = []; for (const f of map.querySourceFeatures('omt', { sourceLayer: 'transportation', filter: ['==', ['get', 'subclass'], 'tram'] })) for (const l of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) lines.push(l.map((p) => toLocal(p[0], p[1]))); if (lines.length) r.set(lines); }, 1200);
    return r;
  }
  set(lines) {
    this.grid = new Map();
    for (const l of lines) for (let i = 1; i < l.length; i++) {
      const [ax, ay] = l[i - 1], dx = l[i][0] - ax, dy = l[i][1] - ay, L = Math.hypot(dx, dy); if (L < 0.05) continue; const s = [ax, ay, dx / L, dy / L, L]; let last = '';
      for (let d = 0; d <= L + 6; d += 6) { const t = Math.min(d, L), k = `${Math.floor((ax + s[2] * t) / CELL)},${Math.floor((ay + s[3] * t) / CELL)}`; if (k === last) continue; last = k; if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(s); }
    }
  }
  /** Metres to shift right (negative: left) to sit on the best rail for this heading, or null. */
  shift(x, y, hx, hy) {
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL); let best = null, score = REACH;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [ax, ay, dx, dy, L] of this.grid.get(`${gx + i},${gy + j}`) ?? []) {
      const dot = dx * hx + dy * hy; if (Math.abs(dot) < 0.92) continue; const t = Math.max(0, Math.min(L, (x - ax) * dx + (y - ay) * dy)), px = ax + dx * t - x, py = ay + dy * t - y, ahead = Math.abs(px * hx + py * hy); if (ahead > 4) continue;
      const side = px * hy - py * hx, s = Math.abs(side) + ahead + (dot < 0 ? 4 : 0); // tracks are mapped in their direction of travel
      if (s < score) { score = s; best = side; }
    }
    return best;
  }
}
