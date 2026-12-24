import test from 'node:test';
import assert from 'node:assert/strict';
import { Predictor } from '../server/predict.js';
import { cumulative } from '../src/path.js';

const line = [[0, 0], [6000, 0]];
const net = { lines: [line], cum: [cumulative(line)], patterns: [{ s: 0, d: [0, 3000, 6000] }], trips: { rush: [0, 0, 0], late: [0, 0, 1] }, paces: ['600 600', '300 300'] };
const v = (o) => ({ s: 0, p: 0, trip: 'rush', d: 1000, t: 0, v: 18, ...o });

test('the same street is slower on a rush-hour trip than on a late one', () => {
  const p = new Predictor(net); assert.ok(Math.abs(p.ahead(v())[4] - 300) < 5); assert.ok(p.ahead(v({ trip: 'late', v: 36 }))[4] > 580);
});
test('slow traffic seen by other vehicles slows the prediction there only', () => {
  const p = new Predictor(net), before = p.ahead(v())[4]; for (let i = 0; i < 12; i++) p.learn(v({ d: 1000, t: i }), v({ d: 1060, t: i + 40 }));
  assert.ok(p.ahead(v({ t: 50 }))[4] < before * 0.75); assert.ok(p.ahead(v({ d: 4500, t: 50 }))[4] > before * 0.85);
});
test('predictions stay on the route and never go backwards', () => {
  const p = new Predictor(net); for (const q of [v({ d: 5800 }), v({ d: 5990, v: 0 }), v({ v: 0 }), v({ trip: 'unknown', p: -1 })]) { const f = p.ahead(q); f.forEach((x, i) => assert.ok(x >= (f[i - 1] ?? 0) && q.d + x <= 6000.5)); }
  assert.deepEqual(new Set(p.ahead(v({ d: 5, v: 0 }))), new Set([0])); // waiting at the terminal
});
test('the TTC\'s arrival estimates pull the prediction towards them', () => {
  const p = new Predictor(net), alone = p.ahead(v())[4], both = p.ahead(v(), [[2000, 60]])[4]; assert.ok(both > alone + 200 && both < 1000); // 1000 m to go in 60 s
  assert.deepEqual(p.ahead(v(), [[900, 60]]), p.ahead(v())); // a stop already passed says nothing
});
test('a learned correction applies only to its own situation, and eases in', () => {
  const plain = new Predictor(net), fixed = new Predictor(net, { slow: [-40, 0, 0, 0, 0, 0, 0, 0] }), a = plain.ahead(v()), b = fixed.ahead(v()); assert.equal(b[0], 0); assert.ok(Math.abs(a[4] - b[4] - 40) <= 1);
  assert.deepEqual(fixed.ahead(v({ v: 30 })), plain.ahead(v({ v: 30 })));
});
