// Every live vehicle: movement, 3D models, route badges, headlights and picking.
import * as THREE from 'three';
import { advance, pose } from './motion.js';
import { LAYOUT, LENGTH, makeModels, typeOf } from './models.js';
import { shared, withHaze } from './layer.js';
import { Rails } from './rails.js';

export const COLORS = { streetcar: '#d3201f', bus: '#1f4f7d', express: '#0b7d47', night: '#3c4fb8' };
export const styleOf = (route, kind) => (kind === 'streetcar' ? 'streetcar' : /^9\d\d$/.test(route) ? 'express' : /^3\d\d$/.test(route) ? 'night' : 'bus');
const MAX = 1700, CELL = [128, 64], COLS = 16, ROWS = 16;

export class Fleet {
  constructor(layer, net) {
    this.layer = layer; this.net = net; this.cars = new Map(); this.filter = { streetcar: true, bus: true, route: null }; this.selected = null; this.hover = null; this.clock = 0; this.pickable = []; this.parts = []; this.rails = Rails.fromMap(layer.map);
    const mat = withHaze(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05 }), (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
        .replace('#include <emissivemap_fragment>', 'if (vGlow > .9) totalEmissiveRadiance += vColor.rgb * vGlow * (.35 + .65 * uNight); else totalEmissiveRadiance += vec3(1., .82, .55) * vGlow * uNight * .8;');
    });
    this.mesh = {}; const models = makeModels();
    for (const k in models) { const m = new THREE.InstancedMesh(models[k], mat, k === 'mid' ? 700 : k === 'bus' ? MAX : 420); m.count = 0; m.frustumCulled = false; m.renderOrder = 1; this.mesh[k] = m; layer.scene.add(m); }
    this.#grounds(); this.#badges();
  }

  #grounds() {
    const flat = (frag, blending, order, max) => {
      const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending, uniforms: shared, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.); }', fragmentShader: `uniform float uNight, uTime; varying vec2 vUv; void main(){ ${frag} }` }), max);
      m.count = 0; m.frustumCulled = false; m.renderOrder = order; this.layer.scene.add(m); return m;
    };
    this.shade = flat('vec2 q = abs(vUv - .5) * 2.; float a = (1. - smoothstep(.62, 1., q.x)) * (1. - smoothstep(.45, 1., q.y)); gl_FragColor = vec4(.02, .04, .07, a * mix(.5, .7, uNight));', THREE.NormalBlending, -5, 3000);
    this.beam = flat('float x = vUv.x, y = abs(vUv.y - .5) * 2.; float a = (1. - smoothstep(.1 + x * .5, .3 + x * .7, y)) * pow(1. - x, 1.6) * smoothstep(0., .06, x); gl_FragColor = vec4(vec3(1., .86, .6) * a * uNight * .75, a * uNight * .5);', THREE.AdditiveBlending, -4, 1700);
    this.ring = flat('float r = length(vUv - .5) * 2., p = fract(uTime * .55); float a = smoothstep(.035, .0, abs(r - .5)) + smoothstep(.07, .0, abs(r - (.5 + p * .48))) * (1. - p); gl_FragColor = vec4(1., .72, .16, a);', THREE.NormalBlending, -3, 1);
  }

  #badges() {
    const cv = document.createElement('canvas'); cv.width = CELL[0] * COLS; cv.height = CELL[1] * ROWS; const c = cv.getContext('2d'); c.textAlign = 'center'; c.textBaseline = 'middle';
    this.cell = new Map(); let i = 0;
    const put = (key, draw) => { const x = (i % COLS) * CELL[0], y = Math.floor(i / COLS) * CELL[1]; c.save(); c.translate(x + CELL[0] / 2, y + CELL[1] / 2); draw(); c.restore(); this.cell.set(key, i++); };
    for (const k in COLORS) put('dot-' + k, () => { c.fillStyle = '#fff'; c.beginPath(); c.arc(0, 0, 29, 0, 7); c.fill(); c.fillStyle = COLORS[k]; c.beginPath(); c.arc(0, 0, 22, 0, 7); c.fill(); });
    for (const [id, r] of this.net.routes) put(id, () => {
      c.font = '700 35px "Overpass Variable", sans-serif'; const w = Math.max(62, c.measureText(id).width + 30), k = styleOf(id, r.kind);
      c.fillStyle = '#fff'; c.beginPath(); c.roundRect(-w / 2, -27, w, 54, k === 'streetcar' ? 14 : 27); c.fill(); c.fillStyle = COLORS[k]; c.beginPath(); c.roundRect(-w / 2 + 4, -23, w - 8, 46, k === 'streetcar' ? 10 : 23); c.fill(); c.fillStyle = '#fff'; c.fillText(id, 0, 3);
    });
    const tex = new THREE.CanvasTexture(cv); tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 4; tex.colorSpace = THREE.NoColorSpace;
    const g = new THREE.InstancedBufferGeometry(); const q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    this.bPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); this.bInfo = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', this.bPos); g.setAttribute('iInfo', this.bInfo); g.instanceCount = 0; // iPos.w = size in px, iInfo = cell, alpha, lift in px
    this.badgeMat = new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { map: { value: tex }, uView: { value: new THREE.Vector2(1, 1) } },
      vertexShader: `attribute vec4 iPos; attribute vec3 iInfo; uniform vec2 uView; varying vec2 vUv; varying float vA; void main(){ vec4 p = projectionMatrix * viewMatrix * vec4(iPos.xyz, 1.); p.xy += (position.xy * vec2(iPos.w * 2., iPos.w) + vec2(0., iInfo.z)) * 2. / uView * p.w; gl_Position = p; float c = floor(mod(iInfo.x, ${COLS}.)), r = floor(iInfo.x / ${COLS}.); vUv = vec2((c + uv.x) / ${COLS}., 1. - (r + 1. - uv.y) / ${ROWS}.); vA = iInfo.y; }`,
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; varying float vA; void main(){ vec4 t = texture2D(map, vUv); gl_FragColor = vec4(t.rgb, t.a * vA); if (gl_FragColor.a < .01) discard; }' });
    this.badge = new THREE.Mesh(g, this.badgeMat); this.badge.frustumCulled = false; this.badge.renderOrder = 20; this.layer.scene.add(this.badge);
  }

  ingest(snapshot) {
    const seen = new Set();
    for (const v of snapshot.vehicles) {
      seen.add(v.id); let c = this.cars.get(v.id);
      if (!c) { const type = typeOf(v.id, v.r); c = { id: v.id, type, kind: type === 'streetcar' ? 'streetcar' : 'bus', rep: null, state: {}, alpha: 0, show: 0 }; this.cars.set(v.id, c); }
      Object.assign(c, { route: v.r, head: v.h, occ: v.o, seen: v.t, kmh: v.v, gone: false, style: styleOf(v.r, c.kind) }); c.rep = v;
    }
    for (const [id, c] of this.cars) if (!seen.has(id)) c.gone = true;
  }

  visible(c) { return !c.gone && this.filter[c.kind] && (!this.filter.route || c.route === this.filter.route); }

  /** Advances every vehicle to the current moment. */
  step(now, dt) {
    this.dt = dt;
    for (const [id, c] of this.cars) {
      const target = this.visible(c) || c.id === this.selected ? 1 : 0; c.show += (target - c.show) * Math.min(1, dt * 5); if (c.gone && c.show < 0.02 && id !== this.selected) { this.cars.delete(id); continue; }
      advance(c.state, c.rep, now, dt); const s = c.state.s; pose(c.state, s >= 0 && this.net.lines[s], s >= 0 && this.net.cum[s], 0, 3, c.kind === 'streetcar' ? 1.7 : 3.1, (c.at ??= {}));
      const far = c.px !== undefined && Math.hypot(c.at.x - c.px, c.at.y - c.py); if (far > 60) { c.show = 0; c.ex = c.ey = 0; c.rail = undefined; } // too far to drive there: fade in at the right place
      if (c.px === undefined || far > 60) { c.px = c.at.x; c.py = c.at.y; } else { // absorb corrections softly instead of jumping
        const jump = Math.hypot(c.at.x - c.px, c.at.y - c.py), step = c.state.speed * dt + 2.5; if (jump > step) { c.ex = (c.ex || 0) + c.px - c.at.x; c.ey = (c.ey || 0) + c.py - c.at.y; }
        c.px = c.at.x; c.py = c.at.y; const k = Math.exp(-dt * 1.6); c.ex = (c.ex || 0) * k; c.ey = (c.ey || 0) * k;
      }
      const lat = c.rail?.[2] || 0; c.wx = c.at.x + (c.ex || 0) + c.at.hy * lat; c.wy = c.at.y + (c.ey || 0) - c.at.hx * lat;
    }
  }

  draw(zoom, mpp) {
    const n = {}; for (const k in this.mesh) n[k] = 0; let ns = 0, nb = 0, nl = 0; const L = this.layer, m = new THREE.Matrix4(), scr = {}, list = []; const [W, H] = L.size;
    const scaleOf = (c) => Math.max(1, Math.min(5, ((c.kind === 'streetcar' ? 24 : 15) * mpp) / LENGTH[c.type])), models = zoom > 13.4, night = shared.uNight.value > 0.25;
    const place = (mesh, i, x, y, z, hx, hy, sx, sy, sz) => { m.set(hx * sx, -hy * sy, 0, x, hy * sx, hx * sy, 0, y, 0, 0, sz, z, 0, 0, 0, 1); mesh.setMatrixAt(i, m); };
    this.pickable.length = 0;
    for (const c of this.cars.values()) {
      if (c.show < 0.03) continue; const x = c.wx, y = c.wy; if (!L.toScreen(x, y, 2, scr) || scr.x < -120 || scr.x > W + 120 || scr.y < -120 || scr.y > H + 120) continue;
      const k = scaleOf(c), dist = scr.w; list.push({ c, x, y, sx: scr.x, sy: scr.y, w: dist, k });
      if (!models || c.show < 0.5) continue;
      const lane = (c.kind === 'streetcar' ? 1.7 : 3.1) * Math.max(1, k * 0.8), s = c.state.s, line = s >= 0 && this.net.lines[s], cum = s >= 0 && this.net.cum[s];
      const layout = LAYOUT[c.type], P = this.parts, snap = c.kind === 'streetcar' && k < 1.35 && s >= 0;
      layout.forEach(([, off, half], i) => { const q = (P[i] ??= {}); pose(c.state, line, cum, off * k, half * k, lane, q); });
      if (c.kind === 'streetcar') { // settle each section onto the real rail, then aim it along its neighbours
        const want = layout.map((_, i) => (snap ? this.rails.shift(P[i].x, P[i].y, P[i].hx, P[i].hy) : 0)), known = want.filter((w) => w !== null).sort((a, b) => a - b), mid = known[known.length >> 1];
        c.rail ??= layout.map((_, i) => want[i] ?? mid ?? 0); const e = Math.min(1, this.dt * 2.5);
        layout.forEach((_, i) => { const w = want[i] !== null && Math.abs(want[i] - mid) < 3 ? want[i] : mid ?? c.rail[i]; c.rail[i] += (w - c.rail[i]) * e; P[i].x += P[i].hy * c.rail[i]; P[i].y -= P[i].hx * c.rail[i]; });
        if (snap) { const dirs = layout.map((_, i) => { const f = P[Math.max(0, i - 1)], b = P[Math.min(layout.length - 1, i + 1)], dx = f.x - b.x, dy = f.y - b.y, l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; }); dirs.forEach(([x, y], i) => { P[i].hx = x; P[i].hy = y; }); }
      }
      const ex = c.ex || 0, ey = c.ey || 0;
      layout.forEach(([name, , , back], i) => {
        if (n[name] >= this.mesh[name].instanceMatrix.count) return; const q = P[i], f = back ? -1 : 1;
        place(this.mesh[name], n[name]++, q.x + ex, q.y + ey, 0, q.hx * f, q.hy * f, k, k, k); const len = name.startsWith('artic') ? 10 : name === 'bus' ? 14 : 7.6; if (ns < 3000) place(this.shade, ns++, q.x + ex, q.y + ey, 0.05, q.hx, q.hy, len * k, 4.2 * k, 1);
      });
      if (night && nl < 1700) { const q = P[0], a = (LENGTH[c.type] / 2 - layout[0][1] + 8) * k; place(this.beam, nl++, q.x + q.hx * a + ex, q.y + q.hy * a + ey, 0.07, q.hx, q.hy, 17 * k, 9 * k, 1); }
    }
    // badges: nearest first, streetcars and the selected vehicle win when space is tight
    const rank = (q) => (q.c.id === this.selected ? -1e9 : 0) + (q.c.id === this.hover ? -1e8 : 0) + q.w * (q.c.kind === 'streetcar' ? 0.45 : 1); list.sort((a, b) => rank(a) - rank(b));
    const grid = new Map(), dots = zoom < 12.7, size = dots ? 0 : Math.min(25, 17 + (zoom - 12.7) * 3.2);
    for (const q of list) {
      const c = q.c; let want = 0, lift = 0;
      if (!dots) { const top = L.toScreen(q.x, q.y, 4.2 * q.k, scr); lift = q.sy - (top ? scr.y : q.sy) + size * 0.75; const gx = Math.floor(q.sx / 46), gy = Math.floor((q.sy - lift) / 26); let clash = false; for (let i = -1; i <= 1 && !clash; i++) for (let j = -1; j <= 1; j++) { const p = grid.get((gx + i) * 4096 + gy + j); if (p && Math.abs(p[0] - q.sx) < 44 && Math.abs(p[1] - (q.sy - lift)) < 24) { clash = true; break; } } if (!clash || c.id === this.selected) { grid.set(gx * 4096 + gy, [q.sx, q.sy - lift]); want = 1; } }
      c.alpha += (want - c.alpha) * Math.min(1, this.dt * 7); const sel = c.id === this.selected || c.id === this.hover; this.pickable.push({ id: c.id, x: q.sx, y: q.sy, by: q.sy - lift, badge: want });
      const add = (cell, px, a, up) => { if (nb >= MAX) return; this.bPos.setXYZW(nb, q.x, q.y, 2, px); this.bInfo.setXYZ(nb++, cell, a * c.show, up); };
      if (!models && c.alpha < 0.98) add(this.cell.get('dot-' + c.style), (c.kind === 'streetcar' ? 11 : 8.5) * (sel ? 1.7 : 1) * (zoom < 11 ? 0.8 : 1), 1 - c.alpha, 0);
      if (c.alpha > 0.02) add(this.cell.get(c.route) ?? 0, size * (sel ? 1.25 : 1), c.alpha, lift);
    }
    const sel = this.cars.get(this.selected); this.ring.count = 0;
    if (sel?.at) { const r = Math.max(LENGTH[sel.type] * scaleOf(sel) * 1.8, 56 * mpp); m.makeScale(r, r, 1).setPosition(sel.wx, sel.wy, 0.09); this.ring.setMatrixAt(0, m); this.ring.count = 1; this.ring.instanceMatrix.needsUpdate = true; }
    for (const k in this.mesh) { this.mesh[k].count = n[k]; this.mesh[k].instanceMatrix.needsUpdate = true; } this.shade.count = ns; this.shade.instanceMatrix.needsUpdate = true; this.beam.count = nl; this.beam.instanceMatrix.needsUpdate = true;
    this.badge.geometry.instanceCount = nb; this.bPos.needsUpdate = this.bInfo.needsUpdate = true; this.badgeMat.uniforms.uView.value.set(W, H);
  }

  pick(x, y) { let best = null, d = 24; for (const p of this.pickable) { const a = Math.min(Math.hypot(p.x - x, p.y - y), p.badge ? Math.hypot((p.x - x) * 0.7, p.by - y) : 99); if (a < d) { d = a; best = p.id; } } return best; }
  counts() { const out = { streetcar: 0, bus: 0, routes: new Map() }; for (const c of this.cars.values()) if (!c.gone) { out[c.kind]++; out.routes.set(c.route, (out.routes.get(c.route) || 0) + 1); } return out; }
}
