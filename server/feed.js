// Polls the TTC live feeds, matches every vehicle to its route and keeps the latest
// snapshot ready for browsers. One poller serves any number of visitors.
import { readFileSync } from 'node:fs';
import bindings from 'gtfs-realtime-bindings';
import { toLocal } from '../src/geo.js';
import { cumulative, project } from '../src/path.js';
import { Predictor } from './predict.js';

const { FeedMessage } = bindings.transit_realtime;
const VEHICLES = process.env.TTC_VEHICLES_URL || 'https://bustime.ttc.ca/gtfsrt/vehicles';
const TRIPS = process.env.TTC_TRIPS_URL || 'https://bustime.ttc.ca/gtfsrt/trips';
const root = new URL('..', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root)));

export const MAX_OFF_ROUTE = 45; // metres; further than this we trust GPS, not the route line
const STALE = 300; // seconds without a report before a vehicle is dropped

export function loadNetwork() {
  const { offsets, routes: shapeRoutes } = json('public/data/shapes.json');
  const file = readFileSync(new URL('public/data/shapes.bin', root));
  const xy = new Float32Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
  const lines = shapeRoutes.map((_, i) => {
    const l = []; for (let k = offsets[i]; k < offsets[i + 1]; k++) l.push([xy[k * 2], xy[k * 2 + 1]]); return l;
  });
  const byRoute = new Map();
  shapeRoutes.forEach((r, i) => { if (!byRoute.has(r)) byRoute.set(r, []); byRoute.get(r).push(i); });
  const net = json('public/data/network.json');
  return { lines, cum: lines.map(cumulative), byRoute, routes: new Map(net.routes.map((r) => [r.id, r])), ...json('server/data/trips.json'), learned: json('server/data/learned.json').weights };
}

/** Places one vehicle on its route. `prev` is the same vehicle's last placement, if any. */
export function place(net, v, prev) {
  const [x, y] = toLocal(v.lon, v.lat);
  const trip = net.trips[v.trip]; const pattern = trip && net.patterns[trip[0]];
  const base = { x: +x.toFixed(1), y: +y.toFixed(1), p: trip ? trip[0] : -1, h: trip ? trip[1] : -1, s: -1, d: 0 };
  const tryShape = (s, opt) => { const q = project(net.lines[s], net.cum[s], x, y, opt); return q && q.off <= MAX_OFF_ROUTE ? { s, ...q } : null; };
  const heading = v.heading ?? null;
  if (pattern && pattern.s >= 0) {
    let hit = null;
    // Same trip as last time: look near where it was, so loops and shared streets stay unambiguous.
    if (prev && prev.p === base.p && prev.trip === v.trip && prev.s === pattern.s) hit = tryShape(pattern.s, { from: prev.d - 60, to: prev.d + Math.max(400, (v.t - prev.t) * 30), heading });
    if (!hit && v.seq != null) {
      const i = pattern.sq.indexOf(v.seq);
      if (i >= 0) hit = tryShape(pattern.s, { from: (pattern.d[i - 1] ?? 0) - 150, to: pattern.d[i] + 150, heading });
    }
    hit ||= tryShape(pattern.s, { heading });
    if (hit) return { ...base, s: hit.s, d: +hit.d.toFixed(1) };
  }
  if (!pattern) { // trip missing from the schedule: best-fitting line of the same route
    let best = null;
    for (const s of net.byRoute.get(v.route) ?? []) { const q = tryShape(s, { heading }); if (q && (!best || q.off < best.off)) best = q; }
    if (best) return { ...base, s: best.s, d: +best.d.toFixed(1) };
  }
  return base;
}

export class Feed {
  constructor(net = loadNetwork()) {
    this.net = net; this.predictor = new Predictor(net, net.learned); this.vehicles = new Map(); this.eta = new Map();
    this.snapshot = { feedTime: 0, vehicles: [] }; this.listeners = new Set(); this.error = null; this.lastOk = 0;
  }

  async #get(url) {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`TTC feed answered ${r.status}`);
    return FeedMessage.decode(new Uint8Array(await r.arrayBuffer()));
  }

  ingest(msg) {
    const feedTime = Number(msg.header.timestamp);
    if (feedTime === this.snapshot.feedTime) return false;
    const next = new Map(); let idle = 0;
    for (const { vehicle: v } of msg.entity) {
      const id = v?.vehicle?.id; if (!id || !v.position) continue;
      const route = v.trip?.routeId;
      if (!v.trip?.tripId || !this.net.routes.has(route)) { idle++; continue; } // not carrying passengers
      const t = Number(v.timestamp); if (feedTime - t > STALE) continue;
      const { latitude: lat, longitude: lon, speed, bearing } = v.position;
      if (!(lat > 43.4 && lat < 44 && lon > -79.8 && lon < -79)) continue;
      const raw = { trip: v.trip.tripId, route, lat, lon, t, heading: bearing, seq: v.currentStopSequence || null };
      const prev = this.vehicles.get(id);
      const spot = prev && prev.t === t && prev.trip === raw.trip ? prev : place(this.net, raw, prev);
      const now = { ...spot, id, trip: raw.trip, r: route, t, v: Math.round((speed || 0) * 3.6), b: Math.round(bearing || 0), o: v.occupancyStatus ?? -1 };
      if (prev && prev.t === t) { now.own = prev.own; now.before = prev.before; } else this.predictor.observe(prev, now);
      next.set(id, now);
    }
    this.predictor.traffic.prune(feedTime); this.vehicles = next;
    this.snapshot = {
      feedTime, idle,
      vehicles: [...next.values()].map((n) => { const { id, r, s, d, x, y, t, v, b, h, o } = n; return { id, r, s, d, x, y, t, v, b, h: this.net.heads[h] ?? '', o, f: this.predictor.ahead(n, this.arrivalsFor(n)) }; }),
    };
    return true;
  }

  /** `current`: vehicle -> the trip it is running now. */
  ingestTrips(msg, current = new Map([...this.vehicles].map(([id, v]) => [id, v.trip]))) {
    const eta = new Map();
    for (const { tripUpdate: u } of msg.entity) {
      const id = u?.vehicle?.id; if (!id || !u.stopTimeUpdate?.length) continue;
      // The feed's own stop IDs do not exist in the published schedule. Its stop *sequence*
      // does match, so stops are identified by their position in the trip.
      const pattern = this.net.patterns[this.net.trips[u.trip.tripId]?.[0]]; if (!pattern) continue;
      const list = u.stopTimeUpdate.map((s) => [pattern.st[pattern.sq.indexOf(s.stopSequence)], Number(s.arrival?.time || s.departure?.time || 0)]).filter((s) => s[0] && s[1]);
      const ahead = u.stopTimeUpdate.map((s) => [pattern.d[pattern.sq.indexOf(s.stopSequence)], Number(s.arrival?.time || s.departure?.time || 0)]).filter((s) => s[0] !== undefined && s[1]).slice(0, 6);
      const old = eta.get(id); // a vehicle can list its next trip too: keep the one in progress
      if (!old || u.trip.tripId === current.get(id)) eta.set(id, { trip: u.trip.tripId, list, ahead });
    }
    this.eta = eta;
  }

  /** The TTC's estimates for a vehicle's next stops, as [distance along the route, time]. */
  arrivalsFor(v) { const e = this.eta.get(v.id); return e && e.trip === v.trip ? e.ahead : null; }

  nextStops(id) {
    const v = this.vehicles.get(id), e = this.eta.get(id); if (!v || !e || e.trip !== v.trip) return [];
    const now = Date.now() / 1000; return e.list.filter((s) => s[1] > now - 20).slice(0, 6);
  }

  arrivals(stop) {
    const now = Date.now() / 1000, out = [];
    for (const [id, e] of this.eta) {
      const v = this.vehicles.get(id); if (!v || e.trip !== v.trip) continue;
      const s = e.list.find((q) => q[0] === stop && q[1] > now - 20);
      if (s) out.push({ id, r: v.r, h: this.net.heads[v.h] ?? '', t: s[1] });
    }
    return out.sort((a, b) => a.t - b.t).slice(0, 8);
  }

  /** Resolves to true when the TTC had published something new. */
  async poll() {
    let msg; try { msg = await this.#get(VEHICLES); this.error = null; this.lastOk = Date.now(); } catch (e) { this.error = String(e?.message || e); console.warn('[feed]', this.error); return false; }
    if (Number(msg.header.timestamp) === this.snapshot.feedTime) return false;
    // arrival estimates sharpen the positions, but a slow answer must not hold those up
    const trips = this.#get(TRIPS).then((m) => this.ingestTrips(m, new Map(msg.entity.map(({ vehicle: v }) => [v?.vehicle?.id, v?.trip?.tripId])))).catch((e) => console.warn('[feed] arrivals:', e.message));
    await Promise.race([trips, new Promise((r) => setTimeout(r, 1500))]); this.ingest(msg); for (const fn of this.listeners) fn(this.snapshot); return true;
  }

  // The TTC publishes about every 31 s: rest until just before the next one is due, then look often.
  start(rest = 24000, look = 2500) {
    const run = (this.run = {}), loop = async () => { const fresh = await this.poll(); if (this.run === run) this.timer = setTimeout(loop, fresh ? rest : look); }; loop();
  }
  stop() { this.run = null; clearTimeout(this.timer); }
}
