import test from 'node:test';
import assert from 'node:assert/strict';
import { push, sample, pose } from '../src/scene/motion.js';
import { cumulative, project } from '../src/path.js';
import { toLocal, toLonLat } from '../src/geo.js';
import { sunAt } from '../src/sun.js';

const s = (t, d, v = 20, extra = {}) => ({ s: 0, d, x: d, y: 0, t, v, b: 90, ...extra });

test('movement between reports never runs backwards or overshoots', () => {
  const buf = [s(0, 100, 50), s(30, 130, 60), s(60, 500, 0)]; let last = -1;
  for (let t = 0; t <= 60; t += 0.25) { const { d, speed } = sample(buf, t); assert.ok(d >= last - 1e-9 && d <= 500, `d=${d} at ${t}`); assert.ok(speed >= 0); last = d; }
  assert.equal(sample(buf, 30).d, 130); assert.equal(sample(buf, 60).d, 500);
});
test('a vehicle coasts to a stop when reports dry up', () => {
  const buf = [s(0, 0, 36)]; const a = sample(buf, 60).d, b = sample(buf, 600).d; assert.ok(a > 60 && b - a < 1 && b <= 70.01);
});
test('small backward GPS jitter is held, duplicates are ignored', () => {
  const buf = []; push(buf, s(0, 100)); assert.equal(push(buf, s(0, 101)), false); push(buf, s(30, 95)); assert.equal(buf[1].d, 100);
});
test('a vehicle reassigned far away jumps rather than flying across the city', () => {
  const buf = [s(0, 0), { s: 5, d: 10, x: 9000, y: 9000, t: 30, v: 0, b: 0 }]; assert.equal(sample(buf, 10).x, 0); assert.equal(sample(buf, 20).x, 9000);
});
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
