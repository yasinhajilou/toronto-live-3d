import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, pose } from '../src/scene/motion.js';
import { cumulative, project } from '../src/path.js';
import { toLocal, toLonLat } from '../src/geo.js';
import { sunAt } from '../src/sun.js';

const rep = (o = {}) => ({ s: 0, d: 100, x: 100, y: 0, t: 0, v: 20, b: 90, f: [0, 75, 150, 225, 300, 400, 500, 650], ...o });
const play = (st, r, from, to, each = () => {}) => { for (let t = from; t < to; t += 1 / 60) { advance(st, r, t, 1 / 60); each(st); } return st; };

test('a vehicle appears where it should be now, not where it last reported', () => assert.equal(advance({}, rep(), 30, 0.016).d, 250));
test('a wrong prediction is worked off without reversing or jumping', () => {
  for (const d of [180, 340]) { const st = play({}, rep(), 30, 31), r = rep({ t: 31, d }); let last = st.d; play(st, r, 31, 91, (q) => { assert.ok(q.d >= last && q.d - last < 0.5); last = q.d; }); assert.ok(Math.abs(st.d - (d + 300)) < 12, `${st.d}`); }
});
test('a vehicle stops when reports dry up', () => { const st = play({}, rep(), 0, 170); const d = st.d; play(st, rep(), 170, 200); assert.ok(d > 700 && st.d - d < 3 && st.speed < 0.2, `${d} ${st.d}`); });
test('off its route a vehicle coasts from its GPS position', () => { const st = play({}, rep({ s: -1, f: null, v: 36 }), 0, 60); assert.ok(Math.abs(st.x - 170) < 0.5 && Math.abs(st.y) < 1e-6); });
test('vehicles keep to the right of the line', () => {
  const line = [[0, 0], [0, 100]], p = pose({ s: 0, d: 50 }, line, cumulative(line), 0, 3, 2); assert.ok(Math.abs(p.x - 2) < 1e-9 && Math.abs(p.y - 50) < 1e-9 && p.hy === 1);
});
test('heading separates the two directions of an out-and-back route', () => {
  const line = [[0, 0], [0, 100], [1, 100], [1, 0]], c = cumulative(line); assert.ok(project(line, c, 0.5, 50, { heading: 0 }).d < 100); assert.ok(project(line, c, 0.5, 50, { heading: 180 }).d > 100);
});
test('coordinates survive a round trip', () => { const [x, y] = toLocal(-79.3871, 43.6426), [a, b] = toLonLat(x, y); assert.ok(Math.abs(a + 79.3871) < 1e-9 && Math.abs(b - 43.6426) < 1e-9); });
test('sun: due south at solar noon, 22.9 degrees up on the winter solstice', () => {
  const p = sunAt(Date.UTC(2026, 11, 21, 17, 16)); assert.ok(Math.abs(p.altitude - 22.9) < 0.4, `${p.altitude}`); assert.ok(Math.abs(p.azimuth - 180) < 1.5, `${p.azimuth}`);
});
