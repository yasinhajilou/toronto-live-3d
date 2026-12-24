import test from 'node:test';
import assert from 'node:assert/strict';
import { Feed, place } from '../server/feed.js';
import { cumulative } from '../src/path.js';
import { toLonLat } from '../src/geo.js';

const line = [[0, 0], [1000, 0], [1000, 1000]];
const net = () => ({
  lines: [line], cum: [cumulative(line)], byRoute: new Map([['501', [0]]]), routes: new Map([['501', { kind: 'streetcar' }]]), heads: ['West - 501 Queen towards Humber'],
  patterns: [{ s: 0, r: '501', st: ['a', 'b', 'c'], sq: [1, 2, 3], d: [0, 900, 2000] }], trips: { T1: [0, 0, 0] }, paces: ['90 220'],
});
const at = (x, y, o = {}) => { const [lon, lat] = toLonLat(x, y); return { trip: 'T1', route: '501', lat, lon, t: 100, heading: 90, seq: null, ...o }; };

test('snaps to the route line, and to GPS when off it', () => {
  const on = place(net(), at(400, 8)); assert.equal(on.s, 0); assert.ok(Math.abs(on.d - 400) < 0.2);
  const off = place(net(), at(400, 200)); assert.equal(off.s, -1); assert.ok(Math.abs(off.y - 200) < 0.2);
});
test('an unknown trip still finds the best line of its route', () => assert.equal(place(net(), at(500, 3, { trip: 'nope' })).s, 0));

test('predictions use the stop sequence, not the feed\'s unrelated stop IDs', () => {
  const f = new Feed(net()), now = Math.floor(Date.now() / 1000), [longitude, latitude] = toLonLat(400, 0);
  f.ingest({ header: { timestamp: now }, entity: [
    { vehicle: { vehicle: { id: '4400' }, trip: { tripId: 'T1', routeId: '501' }, position: { latitude, longitude, speed: 5, bearing: 90 }, timestamp: now } },
    { vehicle: { vehicle: { id: '4401' }, position: { latitude, longitude }, timestamp: now } } ] });
  assert.equal(f.snapshot.vehicles.length, 1); assert.equal(f.snapshot.idle, 1); assert.equal(f.snapshot.vehicles[0].v, 18);
  f.ingestTrips({ entity: [{ tripUpdate: { trip: { tripId: 'T1' }, vehicle: { id: '4400' }, stopTimeUpdate: [{ stopId: '99999', stopSequence: 2, arrival: { time: now + 60 } }, { stopId: 'a', stopSequence: 3, arrival: { time: now + 300 } }] } }] });
  assert.deepEqual(f.nextStops('4400'), [['b', now + 60], ['c', now + 300]]); assert.equal(f.arrivals('c')[0].id, '4400'); assert.equal(f.arrivals('a').length, 0);
});
