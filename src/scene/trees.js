// The City's street trees: real positions, trunk sizes and evergreen/leafy split.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CHUNK } from '../geo.js';
import { withHaze } from './layer.js';

const LEAF = { 3: 0x9aa36a, 4: 0x7f9c55, 5: 0x5f8a48, 6: 0x5f8a48, 7: 0x5f8a48, 8: 0xb58a3a, 9: 0xb9682f }; // by month, Apr..Oct
const paint = (g, hex) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const up = (g) => g.rotateX(Math.PI / 2);
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;

function leafy(month) { // 1 unit tall
  const bark = 0x54473c, parts = [paint(up(new THREE.CylinderGeometry(0.016, 0.03, 0.5, 5)).translate(0, 0, 0.25), bark)];
  if (LEAF[month]) {
    for (const [x, y, z, r] of [[0, 0, 0.66, 0.3], [0.13, 0.08, 0.52, 0.21], [-0.13, -0.07, 0.55, 0.22], [0.02, -0.14, 0.72, 0.2]]) {
      const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.9 + 0.2 * Math.abs(Math.sin(p.getX(i) * 91 + p.getY(i) * 57 + p.getZ(i) * 33)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
      parts.push(paint(g.translate(x, y, z), LEAF[month]));
    }
  } else for (let i = 0; i < 22; i++) { // bare winter crown
    const len = 0.2 + rnd() * 0.24, tilt = 0.25 + rnd() * 0.75, az = i * 2.4, z = 0.3 + (i / 22) * 0.32;
    parts.push(paint(up(new THREE.CylinderGeometry(0.002, 0.009, len, 3)).translate(0, 0, len / 2).rotateY(tilt).rotateZ(az).translate(0, 0, z), 0x6b5d50));
  }
  return mergeGeometries(parts);
}
const evergreen = () => mergeGeometries([paint(up(new THREE.CylinderGeometry(0.02, 0.03, 0.2, 5)).translate(0, 0, 0.1), 0x4a3c30),
  ...[[0.2, 0.42, 0.3], [0.155, 0.38, 0.52], [0.1, 0.34, 0.78]].map(([r, h, z], i) => paint(up(new THREE.ConeGeometry(r, h, 8)).translate(0, 0, z), [0x2c4a35, 0x32543b, 0x3a5f43][i]))]);

export class Trees {
  constructor(layer) {
    this.layer = layer; const month = new Date().getMonth(); this.cap = 16000;
    const mat = withHaze(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mesh = [leafy(month), evergreen()].map((g) => { const m = new THREE.InstancedMesh(g, mat, this.cap); m.count = 0; m.frustumCulled = false; m.castShadow = true; layer.scene.add(m); return m; });
  }
  async init() { [this.index, this.data] = await Promise.all([fetch('/data/trees.json').then((r) => r.json()), fetch('/data/trees.bin').then((r) => r.arrayBuffer()).then((b) => new DataView(b))]); }

  update(focus, radius) {
    if (!this.data) return; const key = radius ? [Math.round(focus.x / 150), Math.round(focus.y / 150), Math.round(radius / 200)].join() : ''; if (key === this.key) return; this.key = key;
    const n = [0, 0], m = new THREE.Matrix4(), r = Math.ceil(radius / CHUNK), x0 = Math.floor(focus.x / CHUNK), y0 = Math.floor(focus.y / CHUNK); const cells = [];
    if (radius) for (let x = x0 - r; x <= x0 + r; x++) for (let y = y0 - r; y <= y0 + r; y++) if (this.index[`${x}_${y}`]) cells.push([Math.hypot((x + 0.5) * CHUNK - focus.x, (y + 0.5) * CHUNK - focus.y), x, y]);
    cells.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cy] of cells) {
      const [at, len] = this.index[`${cx}_${cy}`];
      for (let i = 0; i < len; i++) {
        const o = (at + i) * 6, x = (cx + this.data.getUint16(o, true) / 65535) * CHUNK, y = (cy + this.data.getUint16(o + 2, true) / 65535) * CHUNK; if (Math.hypot(x - focus.x, y - focus.y) > radius) continue;
        const dbh = this.data.getUint8(o + 4), kind = this.data.getUint8(o + 5); if (n[kind] >= this.cap) continue;
        const h = 3 + 15 * (1 - Math.exp(-dbh / 38)), w = h * (0.85 + ((i * 7) % 10) / 30), a = i * 2.4, c = Math.cos(a) * w, sn = Math.sin(a) * w;
        m.set(c, -sn, 0, x, sn, c, 0, y, 0, 0, h, 0, 0, 0, 0, 1); this.mesh[kind].setMatrixAt(n[kind]++, m);
      }
    }
    this.mesh.forEach((q, i) => { q.count = n[i]; q.visible = n[i] > 0; q.instanceMatrix.needsUpdate = true; }); this.layer.stamp++;
  }
}
