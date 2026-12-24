// Streams the city's surveyed 3D buildings around the camera, over a light skyline that is
// always present. Facades (windows, brick, glass, lit rooms) are drawn by the shader.
import * as THREE from 'three';
import { CHUNK } from '../geo.js';
import { withHaze } from './layer.js';

const GRID = 160; // side of the lookup grid used to hide stand-ins, in chunks

const FACADE = /* glsl */ `
varying vec3 vL, vW; flat varying float vMeta; uniform vec4 uTarget;
float h1(vec3 p){ p = fract(p * .1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float box(float x, float a, float b, float w){ return smoothstep(a - w, a + w, x) * (1. - smoothstep(b - w, b + w, x)); }
vec3 facade(inout float glow, inout vec3 glowCol) {
  vec3 n = normalize(cross(dFdx(vL), dFdy(vL)));
  float H = floor(mod(vMeta, 64.)) * 4., seed = floor(vMeta / 64.);
  float r1 = fract(seed * .61803), r2 = fract(seed * .75488), r3 = fract(seed * .56984);
  bool tall = H > 26.; bool house = H < 14.;
  vec3 brick = r1 < .34 ? vec3(.36,.17,.12) : r1 < .52 ? vec3(.47,.36,.25) : r1 < .68 ? vec3(.27,.16,.12) : r1 < .85 ? vec3(.56,.54,.5) : vec3(.4,.39,.38);
  vec3 stone = r1 < .3 ? vec3(.58,.56,.52) : r1 < .55 ? vec3(.47,.46,.44) : r1 < .75 ? vec3(.54,.47,.38) : r1 < .88 ? vec3(.33,.2,.15) : vec3(.68,.68,.67);
  vec3 wall = house ? brick * (.88 + .3 * r2) : stone * (.85 + .3 * r2);
  bool curtain = tall && r3 > .42; if (curtain) wall = mix(vec3(.4,.46,.49), vec3(.6,.65,.67), r2);
  if (abs(n.z) > .45) { // roofs
    bool pitched = abs(n.z) < .97 && H < 26.;
    vec3 roof = pitched ? mix(vec3(.17,.16,.16), vec3(.3,.25,.22), r2) : mix(vec3(.4,.41,.41), vec3(.62,.63,.63), r3);
    return roof * (.93 + .14 * h1(floor(vL * (pitched ? 2. : .4)) + seed));
  }
  float fh = house ? 2.9 : tall ? (curtain ? 3.9 : 3.0) : 3.6, cw = house ? 3.4 : curtain ? 1.7 : 3.1;
  float u = (abs(n.x) > abs(n.y) ? vL.y : vL.x) / cw + r2 * 7., v = vL.z / fh;
  float fu = fwidth(u), fv = fwidth(v), aa = 1. - smoothstep(.35, .95, max(fu, fv));
  float cu = fract(u), cv = fract(v);
  float win = curtain ? box(cu, .05, .95, fu) * box(cv, .2, .97, fv) : house ? box(cu, .34, .66, fu) * box(cv, .36, .78, fv) : box(cu, .2, .8, fu) * box(cv, .28, .82, fv);
  float cover = curtain ? .7 : house ? .18 : .33; float w = mix(cover, win, aa); if (vL.z > H + 2.) w = 0.;
  vec3 V = normalize(-vViewPosition); vec3 R = reflect(V, n); float up = smoothstep(-.35, .75, R.z), fres = .42 + .58 * pow(1. - abs(dot(V, n)), 3.);
  float pane = mix(.5, h1(vec3(floor(u), floor(v), seed)), aa);
  vec3 glass = mix(vec3(.07,.1,.125), mix(uHaze, uSky, smoothstep(.0, .8, R.z)) * .95 + .04, up * fres) * (.82 + .36 * pane);
  vec3 col = mix(wall, glass, w);
  if (H > 8.) col *= mix(1., box(cv, .0, .94, fv) * .12 + .88, aa); // floor lines
  float lit = step(house ? .62 : curtain ? .64 : .62, h1(vec3(floor(u / (curtain ? 3. : 1.)), floor(v), seed + 11.)));
  float warmth = h1(vec3(seed, floor(v), floor(u)));
  glowCol = mix(vec3(1., .62, .28), curtain ? vec3(.86, .93, 1.) : vec3(1., .8, .52), warmth);
  glow = uNight * mix(cover * .2, win * lit * (.45 + .75 * warmth), aa) * (house ? .55 : .85);
  return col * mix(.68, 1., smoothstep(0., 9., vL.z)); // soft contact shade
}`;

function facadeMaterial({ far = false, uniforms = {} } = {}) {
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, flatShading: true });
  withHaze(m, (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
attribute float meta; varying vec3 vL, vW; flat varying float vMeta; uniform vec3 uOff;
${far ? 'attribute float chunk; uniform sampler2D uLoaded; uniform float uAlone;' : ''}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 0., 1.);')
      .replace('#include <project_vertex>', `vMeta = meta; vW = (modelMatrix * vec4(position, 1.)).xyz; vL = vW - uOff;
#include <project_vertex>
${far ? `if (uAlone < .5 && texelFetch(uLoaded, ivec2(int(mod(chunk, ${GRID}.)), int(chunk / ${GRID}.)), 0).r > .5) gl_Position = vec4(0., 0., 2., 1.);` : ''}`);
    s.fragmentShader = s.fragmentShader.replace('void main() {', `${FACADE}\nvoid main() { float glow = 0.; vec3 glowCol = vec3(0.);
  if (uTarget.w > 0.) { // open a dithered window through anything standing between camera and target
    vec3 d = uTarget.xyz - cameraPosition; float L = length(d), t = clamp(dot(vW - cameraPosition, d) / (L * L), 0., .97);
    float gap = (distance(vW, cameraPosition + d * t) - mix(L * .42, 9., t)) / (4. + L * .08);
    vec2 q = floor(mod(gl_FragCoord.xy, 4.)); float bayer = fract((q.x * 5. + q.y * 7. + mod(q.x * q.y, 3.) * 3.) / 16.);
    if (vW.z > 1.5 && gap + 1. - uTarget.w < bayer) discard;
  }`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = facade(glow, glowCol);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glow * glowCol + uNight * vec3(.16, .1, .045) * diffuseColor.rgb * 2.2 * exp(-vL.z / 9.);');
  });
  m.customProgramCacheKey = () => 'facade' + far;
  return m;
}

function decode(buf) {
  const d = new DataView(buf), nv = d.getUint32(0, true), ni = d.getUint32(4, true), wide = d.getUint32(8, true);
  const start = 28 + nv * 8, end = start + ni * wide;
  const data = new THREE.InterleavedBuffer(new Uint16Array(buf, 28, nv * 4), 4); const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0)); g.setAttribute('meta', new THREE.InterleavedBufferAttribute(data, 1, 3));
  g.setIndex(new THREE.BufferAttribute(wide === 4 ? new Uint32Array(start % 4 ? buf.slice(start, end) : buf, start % 4 ? 0 : start, ni) : new Uint16Array(buf, start, ni), 1));
  return { g, nv, end, ox: d.getFloat32(12, true), oy: d.getFloat32(16, true), step: d.getFloat32(20, true), zstep: d.getFloat32(24, true) };
}

export class Buildings {
  constructor(layer) { this.layer = layer; this.group = new THREE.Group(); layer.scene.add(this.group); this.loaded = new Map(); this.busy = new Map(); this.alone = { value: 0 }; layer.stamp = 0; }

  async init() {
    const [index, far] = await Promise.all([fetch('/data/b/index.json').then((r) => r.json()), fetch('/data/b/far.bin').then((r) => r.arrayBuffer())]);
    this.index = index; this.ids = new Map(Object.keys(index).map((k, i) => [k, i]));
    this.mask = new THREE.DataTexture(new Uint8Array(GRID * GRID), GRID, GRID, THREE.RedFormat); this.mask.needsUpdate = true;
    const f = decode(far); const ids = new Uint16Array(far.slice(f.end, f.end + f.nv * 2)); f.g.setAttribute('chunk', new THREE.BufferAttribute(ids, 1));
    const m = new THREE.Mesh(f.g, facadeMaterial({ far: true, uniforms: { uAlone: this.alone, uLoaded: { value: this.mask }, uOff: { value: new THREE.Vector3() } } }));
    m.scale.set(f.step, f.step, f.zstep); m.position.set(f.ox, f.oy, 0); m.frustumCulled = false; this.group.add(m);
  }

  #mark(k, on) { const i = this.ids.get(k); this.mask.image.data[i] = on ? 255 : 0; this.mask.needsUpdate = true; this.layer.stamp++; }

  async #load(k) {
    const ctl = new AbortController(); this.busy.set(k, ctl);
    try {
      const f = decode(await (await fetch(`/data/b/${k}.bin`, { signal: ctl.signal })).arrayBuffer());
      const mat = facadeMaterial({ uniforms: { uOff: { value: new THREE.Vector3(f.ox, f.oy, 0) } } }); const mesh = new THREE.Mesh(f.g, mat);
      mesh.scale.set(f.step, f.step, f.zstep); mesh.position.set(f.ox, f.oy, 0); mesh.castShadow = mesh.receiveShadow = true;
      const [cx, cy] = k.split('_').map(Number), top = this.index[k];
      mesh.userData.sphere = new THREE.Sphere(new THREE.Vector3((cx + 0.5) * CHUNK, (cy + 0.5) * CHUNK, top / 2), Math.hypot(CHUNK * 0.95, top / 2)); mesh.frustumCulled = false;
      this.group.add(mesh); this.loaded.set(k, { mesh, used: performance.now() }); this.#mark(k, true);
    } catch (e) { if (e.name !== 'AbortError') console.warn('building chunk', k, e); } finally { this.busy.delete(k); }
  }

  update(now, focus, radius) {
    if (!this.index) return;
    if (!this.lastPlan || now - this.lastPlan > 200) {
      this.lastPlan = now; const want = []; const r = Math.ceil(radius / CHUNK), x0 = Math.floor(focus.x / CHUNK), y0 = Math.floor(focus.y / CHUNK);
      if (radius) for (let x = x0 - r; x <= x0 + r; x++) for (let y = y0 - r; y <= y0 + r; y++) {
        const k = `${x}_${y}`; if (!(k in this.index)) continue; const d = Math.hypot((x + 0.5) * CHUNK - focus.x, (y + 0.5) * CHUNK - focus.y); if (d < radius + CHUNK * 0.6) want.push([d, k]);
      }
      want.sort((a, b) => a[0] - b[0]); const keep = new Set(want.map((w) => w[1])); this.wanted = keep;
      for (const [, k] of want) { const l = this.loaded.get(k); if (l) l.used = now; else if (!this.busy.has(k) && this.busy.size < 8) this.#load(k); }
      for (const [k, c] of this.busy) if (!keep.has(k)) c.abort();
      if (this.loaded.size > 130) for (const [k, l] of [...this.loaded].sort((a, b) => a[1].used - b[1].used).slice(0, this.loaded.size - 130)) if (!keep.has(k)) { this.group.remove(l.mesh); l.mesh.geometry.dispose(); l.mesh.material.dispose(); this.loaded.delete(k); this.#mark(k, false); }
    }
    const alone = radius ? 0 : 1; if (alone !== this.alone.value) { this.alone.value = alone; this.layer.stamp++; } // far out: skyline only
    // keep every chunk visible to the shadow pass, but skip ones far outside the picture
    for (const [, l] of this.loaded) { const s = l.mesh.userData.sphere; l.mesh.visible = !alone && (this.layer.frustum.intersectsSphere(s) || s.center.distanceTo(focus) < this.layer.radius * 1.2); }
  }
}
