import test from 'node:test';
import assert from 'node:assert/strict';
import { Rails } from '../src/scene/rails.js';
test('streetcars settle on the track that runs their way', () => {
  const r = new Rails(); r.set([[[0, 0], [0, 200]], [[-3, 200], [-3, 0]], [[-50, 90], [50, 90]]]); // northbound, southbound, a crossing street
  assert.ok(Math.abs(r.shift(-6, 80, 0, 1) - 6) < 1e-6); assert.ok(Math.abs(r.shift(-6, 80, 0, -1) + 3) < 1e-6); assert.equal(r.shift(40, 20, 0, 1), null);
});
