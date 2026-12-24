import test from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUT, makeModels, typeOf } from '../src/scene/models.js';

test('fleet number, not route, decides the vehicle type', () => {
  assert.equal(typeOf('4605', '504'), 'streetcar'); assert.equal(typeOf('8307', '504'), 'bus'); // replacement bus on a streetcar route
  assert.equal(typeOf('9100', '29'), 'artic'); assert.equal(typeOf('9400', '929'), 'artic'); assert.equal(typeOf('9210', '102'), 'bus');
});
test('models have true dimensions', () => {
  const m = makeModels(); const span = (type) => { let lo = 1e9, hi = -1e9, h = 0; for (const [k, off, , back] of LAYOUT[type]) { const g = m[k]; g.computeBoundingBox(); const { min, max } = g.boundingBox; lo = Math.min(lo, off + (back ? -max.x : min.x)); hi = Math.max(hi, off + (back ? -min.x : max.x)); h = Math.max(h, max.z); } return [hi - lo, h]; };
  for (const [t, L] of [['bus', 12.2], ['artic', 18.3], ['streetcar', 30.2]]) { const [l] = span(t); assert.ok(Math.abs(l - L) < 0.35, `${t} is ${l.toFixed(2)} m`); }
});
