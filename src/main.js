import 'maplibre-gl/dist/maplibre-gl.css';
import '@fontsource-variable/overpass';
import './style.css';
import * as maplibre from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import * as THREE from 'three';
import { ORIGIN, toLocal, toLonLat } from './geo.js';
import { cumulative } from './path.js';
import { FIRST_LABEL, makeStyle, recolor, tone } from './map/basemap.js';
import { CityLayer, shared } from './scene/layer.js';
import { Buildings } from './scene/buildings.js';
import { Trees } from './scene/trees.js';
import { COLORS, Fleet } from './scene/fleet.js';
import { PRESETS, goldenOf, nightOf } from './sun.js';
import { UI } from './ui.js';

const $ = (s) => document.querySelector(s);
const PLACES = [['Downtown', -79.3832, 43.6486, 14.9, -17, 62], ['Union Station', -79.3806, 43.6453, 16.6, 340, 64], ['CN Tower', -79.3871, 43.6426, 15.7, 20, 68], ['Queen & Spadina', -79.3965, 43.6487, 17.2, 74, 66], ['Nathan Phillips Square', -79.3837, 43.6524, 16.6, 10, 60], ['Kensington Market', -79.4003, 43.6547, 16.6, 120, 62], ['Yonge & Eglinton', -79.3985, 43.7064, 15.8, 340, 62], ['St Clair West', -79.4187, 43.6830, 16.4, 74, 66], ['The Beaches', -79.2990, 43.6700, 15.8, 250, 62]];
maplibre.setWorkerUrl(workerUrl);

const fail = (msg) => { $('#loading').classList.remove('done'); $('#loading').innerHTML = `<p>The map could not start</p><small>${msg}</small>`; };
const progress = (v) => { const p = $('#loading progress'); if (p) p.value = Math.max(p.value, v); };
const json = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r.json(); };

async function loadNetwork() {
  const [net, meta, xy] = await Promise.all([json('/data/network.json'), json('/data/shapes.json'), fetch('/data/shapes.bin').then((r) => r.arrayBuffer()).then((b) => new Float32Array(b))]);
  const lines = meta.routes.map((_, i) => { const l = []; for (let k = meta.offsets[i]; k < meta.offsets[i + 1]; k++) l.push([xy[k * 2], xy[k * 2 + 1]]); return l; });
  return { lines, shapeRoute: meta.routes, cum: lines.map(cumulative), routes: new Map(net.routes.map((r) => [r.id, r])), stops: net.stops, stopById: new Map(net.stops.map((s) => [s[0], s])) };
}
const feature = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
const lineOf = (net, s) => feature({ type: 'LineString', coordinates: net.lines[s].map(([x, y]) => toLonLat(x, y)) });

async function start() {
  if (!document.createElement('canvas').getContext('webgl2')) return fail('This browser or device does not support WebGL 2, which the 3D city needs.');
  let light = 'live'; const look = () => { const s = PRESETS[light](); return { s, night: nightOf(s.altitude), golden: goldenOf(s.altitude) }; };
  let env = look(); const [, lon, lat, zoom, bearing, pitch] = PLACES[0]; const small = innerWidth < 720;
  const map = new maplibre.Map({
    container: 'map', style: makeStyle(env.night, env.golden), center: [lon, lat], zoom: small ? 14.4 : zoom, bearing, pitch, maxPitch: 80, minZoom: 9.5, maxZoom: 20, hash: 'at', maxBounds: [[-80.3, 43.2], [-78.5, 44.2]],
    canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' }, attributionControl: false, pixelRatio: Math.min(devicePixelRatio, small ? 1.75 : 2), fadeDuration: 200,
  });
  const styled = new Promise((r) => map.once('style.load', r)); // listen now: it can fire while the network data is still loading
  map.addControl(new maplibre.AttributionControl({ compact: small }), 'bottom-right'); map.on('error', (e) => console.warn('map:', e.error?.message || e));
  const net = await loadNetwork(); progress(0.35); await document.fonts.load('700 35px "Overpass Variable"');
  await styled; progress(0.6);

  // --- scene
  let buildings, trees, fleet, cam = null; const mpp = () => (78271.517 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** map.getZoom();
  const city = new CityLayer((ms) => {
    const c = map.getCenter(), z = map.getZoom(), [x, y] = toLocal(c.lng, c.lat); city.focus.set(x, y, 0);
    const up = Math.max(city.eye.z, 60), tilt = Math.hypot(city.eye.x - x, city.eye.y - y);
    city.radius = Math.max(450, Math.min(3200, up * 1.5 + tilt * 0.6)); shared.uTime.value = ms / 1000; shared.uTarget.value.set(x, y, 2, Math.max(0, Math.min(1, z - (cam ? 16.6 : 19.3)))); shared.uHazeRange.value.set(3500 + up * 3, 17000 + up * 9);
    buildings.update(ms, city.focus, z < 13 ? 0 : Math.min(small ? 1700 : 2800, 900 + up * 1.8 + tilt * 0.5)); trees.update(city.focus, z < 14.6 ? 0 : Math.min(small ? 700 : 1500, 500 + up)); fleet.draw(z, mpp());
  });
  city.focus = new THREE.Vector3(); city.radius = 1500; const tracks = [...new Set(net.shapeRoute.map((r, i) => (net.routes.get(r).kind === 'streetcar' ? i : -1)).filter((i) => i >= 0))];
  map.addLayer(city, FIRST_LABEL); buildings = new Buildings(city); trees = new Trees(city); fleet = new Fleet(city, net);
  const setLook = () => { env = look(); city.setLight(env.s, env.night, env.golden); shared.uHaze.value.setStyle(tone('haze', env.night, env.golden)); shared.uSky.value.setStyle(tone('sky', env.night, env.golden)); recolor(map, env.night, env.golden); document.documentElement.toggleAttribute('data-night', env.night > 0.6); };
  setLook(); setInterval(() => light === 'live' && setLook(), 60000);
  map.getSource('tracks').setData({ type: 'FeatureCollection', features: dedupe(net, tracks).map((s) => lineOf(net, s)) });
  map.getSource('stops').setData({ type: 'FeatureCollection', features: net.stops.map((s) => feature({ type: 'Point', coordinates: toLonLat(s[2], s[3]) }, { id: s[0] })) });
  await Promise.all([buildings.init().then(() => progress(0.85)), trees.init()]);

  // --- live data
  let skew = 0, feedTime = 0, online = false; const now = () => (Date.now() + skew) / 1000;
  const es = new EventSource('/api/stream'); es.addEventListener('clock', (e) => { skew = Number(e.data) - Date.now(); online = true; }); es.onerror = () => { online = false; };
  es.addEventListener('vehicles', (e) => { const s = JSON.parse(e.data); online = true; feedTime = s.feedTime; fleet.ingest(s); if (ui.mode === null) ui.renderList(); });

  // --- interaction
  let ease = 0, head = 0; const setCam = (mode) => { cam = mode; ease = 0; head = map.getBearing(); ui.camera(mode); };
  const showRoute = (id) => {
    const used = new Set([...fleet.cars.values()].filter((c) => !c.gone && c.route === id && c.rep.s >= 0).map((c) => c.rep.s)); if (!used.size) net.shapeRoute.forEach((r, i) => r === id && used.add(i));
    const color = COLORS[fleetStyle(id)], features = id ? dedupe(net, [...used]).map((s) => ({ ...lineOf(net, s), properties: { color } })) : []; map.getSource('route').setData({ type: 'FeatureCollection', features }); fleet.filter.route = id; return used;
  };
  const fleetStyle = (id) => { const c = [...fleet.cars.values()].find((q) => q.route === id); return net.routes.get(id)?.kind === 'streetcar' ? 'streetcar' : c?.style ?? (net.routes.get(id)?.kind === 'streetcar' ? 'streetcar' : 'bus'); };
  const pad = () => (innerWidth < 720 ? { top: 70, bottom: 250, left: 30, right: 60 } : { top: 80, bottom: 90, left: 400, right: 60 });
  const actions = {
    route(id) { fleet.selected = null; setCam(null); const used = showRoute(id), b = new maplibre.LngLatBounds(); for (const s of used) for (const [x, y] of net.lines[s]) b.extend(toLonLat(x, y)); if (!b.isEmpty()) map.fitBounds(b, { padding: pad(), pitch: 35, bearing: -17, duration: 1800, maxZoom: 16 }); ui.route(id); ui.open(false); },
    vehicle(id, fly) { const c = fleet.cars.get(id); if (!c) return; fleet.selected = id; ui.vehicle(c); if (fly) actions.follow(); },
    follow() { setCam(cam === 'follow' ? null : 'follow'); if (innerWidth < 720) ui.open(false); }, ride() { setCam(cam === 'ride' ? null : 'ride'); if (innerWidth < 720) ui.open(false); },
    line() { const c = fleet.cars.get(fleet.selected); if (c) actions.route(c.route); },
    stop(id) { const s = net.stopById.get(id); if (!s) return; fleet.selected = null; setCam(null); ui.stop(id); map.flyTo({ center: toLonLat(s[2], s[3]), zoom: Math.max(map.getZoom(), 16.8), pitch: 60, padding: flatPad(), duration: 1800 }); ui.open(false); },
    close() { fleet.selected = null; setCam(null); showRoute(null); ui.browse(); },
  };
  const flatPad = () => (innerWidth < 720 ? { top: 0, bottom: 200, left: 0, right: 0 } : { top: 0, bottom: 0, left: 340, right: 0 });
  const ui = new UI({ net, fleet, actions, now }); if (import.meta.env.DEV) globalThis.__app = { map, fleet, city, net, buildings }; ui.renderList();

  map.on('mousemove', (e) => { fleet.hover = fleet.pick(e.point.x, e.point.y); $('#map').classList.toggle('hit', !!fleet.hover || !!stopAt(e.point)); });
  const stopAt = (p) => map.getZoom() > 15 && map.queryRenderedFeatures([[p.x - 6, p.y - 6], [p.x + 6, p.y + 6]], { layers: ['stops'] })[0];
  map.on('click', (e) => { const id = fleet.pick(e.point.x, e.point.y), s = !id && stopAt(e.point); if (id) actions.vehicle(id, false); else if (s) actions.stop(s.properties.id); else if (fleet.selected || ui.mode === 'stop') actions.close(); });
  map.on('dragstart', () => cam && setCam(null)); map.on('rotatestart', (e) => { if (e.originalEvent && cam === 'ride') setCam('follow'); });
  document.querySelectorAll('[data-time]').forEach((b) => { b.onclick = () => { light = b.dataset.time; document.querySelectorAll('[data-time]').forEach((q) => q.setAttribute('aria-pressed', q === b)); setLook(); }; });
  $('#zoom-in').onclick = () => map.zoomIn(); $('#zoom-out').onclick = () => map.zoomOut(); $('#north').onclick = () => map.easeTo({ bearing: 0 }); $('#tilt').onclick = () => { if (cam === 'ride') setCam('follow'); map.easeTo({ pitch: map.getPitch() > 20 ? 0 : 62, duration: 900 }); };
  map.on('rotate', () => { $('#needle').style.transform = `rotate(${-map.getBearing()}deg)`; }); map.on('pitch', () => { $('#tilt').textContent = map.getPitch() > 20 ? '2D' : '3D'; });
  for (const [name, x, y, z, b, p] of PLACES) { const el = document.createElement('button'); el.textContent = name; el.onclick = () => { setCam(null); map.flyTo({ center: [x, y], zoom: z, bearing: b, pitch: p, padding: flatPad(), duration: 3200, curve: 1.5 }); }; $('#places').append(el); }

  // --- clock: vehicles and the follow camera advance together, before the map draws
  let last = performance.now(), tick = 0, slow = 0, frames = 0;
  const loop = (ms) => {
    requestAnimationFrame(loop); const dt = Math.min(0.5, (ms - last) / 1000); last = ms; fleet.step(now(), dt);
    if (dt < 0.15 && document.visibilityState === 'visible') { // hidden or covered windows are throttled, so ignore very long frames
      frames++; if (dt > 0.028) slow++;
      if (frames >= 180) { if (slow > 110 && map.getPixelRatio() > 1) map.setPixelRatio(Math.max(1, map.getPixelRatio() - 0.35)); frames = slow = 0; }
    }
    const c = cam && fleet.cars.get(fleet.selected);
    if (c?.at) {
      ease = Math.min(1, ease + dt / 1.6); const k = 1 - Math.exp(-dt * (1.5 + ease * 9)), [cx, cy] = toLocal(map.getCenter().lng, map.getCenter().lat), tx = c.wx, ty = c.wy;
      const far = Math.hypot(tx - cx, ty - cy) > 3000, f = far ? 1 : ease >= 1 ? 1 : k, v = { center: toLonLat(cx + (tx - cx) * f, cy + (ty - cy) * f), padding: flatPad() };
      if (cam === 'ride') { const want = (Math.atan2(c.at.hx, c.at.hy) * 180) / Math.PI; head += (((want - head) % 360 + 540) % 360 - 180) * (1 - Math.exp(-dt * 1.6)); v.bearing = head; if (ease < 1) { v.zoom = map.getZoom() + (19 - map.getZoom()) * k; v.pitch = map.getPitch() + (74 - map.getPitch()) * k; } }
      else if (ease < 1 && map.getZoom() < 16.6) v.zoom = map.getZoom() + (16.8 - map.getZoom()) * k;
      if (!map.isZooming() || ease < 1) map.jumpTo(v);
    }
    if (ms - tick > 500) {
      tick = ms; const age = Math.round(now() - feedTime), n = fleet.counts(), total = n.streetcar + n.bus; if (ui.mode === 'vehicle') { const q = fleet.cars.get(fleet.selected); if (q) ui.vehicleTick(q); else actions.close(); }
      if (!online) ui.status('off', 'Reconnecting'); else if (!feedTime) ui.status('off', 'Waiting for the TTC feed'); else if (age > 150) ui.status('late', `TTC feed is ${Math.round(age / 60)} min behind`); else ui.status('ok', `${total.toLocaleString('en-CA')} vehicles, live positions estimated`);
    }
  };
  requestAnimationFrame(loop); map.triggerRepaint(); progress(1); if (small) $('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'); setTimeout(() => $('#loading').classList.add('done'), 500);
}

/** Drops route variants that are almost entirely covered by one already kept. */
function dedupe(net, ids) {
  const seen = new Set(), out = [];
  for (const s of ids.slice().sort((a, b) => net.cum[b].at(-1) - net.cum[a].at(-1))) {
    const line = net.lines[s], cum = net.cum[s], keys = []; let fresh = 0, i = 1;
    for (let d = 0; d < cum.at(-1); d += 15) { while (i < cum.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1), dx = line[i][0] - line[i - 1][0], dy = line[i][1] - line[i - 1][1], x = Math.round((line[i - 1][0] + dx * t) / 18), y = Math.round((line[i - 1][1] + dy * t) / 18), dir = Math.round(Math.atan2(dy, dx) / (Math.PI / 2)) & 3; let hit = false; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (seen.has(`${x + a},${y + b},${dir}`)) hit = true; if (!hit) fresh++; keys.push(`${x},${y},${dir}`); }
    if (fresh > 3) { out.push(s); keys.forEach((k) => seen.add(k)); }
  }
  return out;
}
start().catch((e) => { console.error(e); fail('Some of the city data did not load. Check your connection and reload the page.'); });
