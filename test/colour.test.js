import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStyle, tone } from '../src/map/basemap.js';
test('every style colour resolves by day, dusk and night', () => {
  for (const [n, g] of [[0, 0], [0.4, 1], [1, 0], [1, 1]]) assert.ok(!/NaN|undefined/.test(JSON.stringify(makeStyle(n, g))));
  assert.equal(tone('water', 1, 1), tone('water', 1, 0)); // full night ignores the dusk palette
});
