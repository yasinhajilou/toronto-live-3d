// Bridges MapLibre and Three.js: both draw into one WebGL context with one camera, in the
// shared metre grid from geo.js.
import * as THREE from 'three';
import { COS, OX, OY } from '../geo.js';

const WORLD = 2 * Math.PI * 6378137;
const K = 1 / (WORLD * COS), X0 = 0.5 + OX / WORLD, Y0 = 0.5 - OY / WORLD;

export const shared = { // uniforms used by every custom material
  uNight: { value: 0 }, uHaze: { value: new THREE.Color() }, uSky: { value: new THREE.Color() },
  uHazeRange: { value: new THREE.Vector2(3000, 16000) }, uTime: { value: 0 },
  uTarget: { value: new THREE.Vector4() }, // what the camera looks at; w = how strongly to clear the view of it
};

/** Adds distance haze to a built-in material; `more` can patch the shader further. */
export function withHaze(material, more) {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vDist;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDist = length(mvPosition.xyz);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDist; uniform float uNight, uTime; uniform vec3 uHaze, uSky; uniform vec2 uHazeRange;')
      .replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uHaze, 0.94 * smoothstep(uHazeRange.x, uHazeRange.y, vDist));\n#include <opaque_fragment>');
    more?.(s);
  };
  return material;
}

export class CityLayer {
  id = 'city'; type = 'custom'; renderingMode = '3d';
  constructor(onFrame) {
    this.onFrame = onFrame; this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(); this.camera.matrixAutoUpdate = false; this.camera.matrixWorldAutoUpdate = false;
    this.eye = new THREE.Vector3(); this.view = new THREE.Matrix4(); this.frustum = new THREE.Frustum(); this.size = [1, 1];
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.castShadow = true; this.sun.shadow.mapSize.set(4096, 4096);
    this.sky = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
    this.sunDir = new THREE.Vector3(0, 0, 1); this.scene.add(this.sun, this.sun.target, this.sky);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ color: 0x0c1826, opacity: 0.34, depthWrite: false }));
    this.ground.receiveShadow = true; this.ground.renderOrder = -10; this.ground.position.z = 0.02; this.scene.add(this.ground);
    this.shadowKey = '';
  }

  onAdd(map, gl) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false; this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap; this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.NeutralToneMapping; this.sun.shadow.mapSize.setScalar(Math.min(4096, this.renderer.capabilities.maxTextureSize));
  }
  onRemove() { this.renderer.dispose(); }

  setLight({ altitude, azimuth }, night, golden) {
    const day = 1 - night, a = Math.max(altitude, 4) * (Math.PI / 180), z = azimuth * (Math.PI / 180);
    if (night > 0.85) this.sunDir.set(-0.4, 0.5, 0.76); // moonlight
    else this.sunDir.set(Math.sin(z) * Math.cos(a), Math.cos(z) * Math.cos(a), Math.sin(a));
    this.sun.color.set(0xfff4e2).lerp(new THREE.Color(0xff8440), golden).lerp(new THREE.Color(0x8fa8d8), night);
    this.sun.intensity = 3.3 * day + 0.9 * night + 2.4 * golden * day;
    this.sky.color.set(0xd6e6f5).lerp(new THREE.Color(0xb7b3cc), golden * 0.6).lerp(new THREE.Color(0x566ba6), night); this.sky.groundColor.set(0x9b978d).lerp(new THREE.Color(0x8a6a48), night * 0.55);
    this.sky.intensity = 2.3 * day + 1.25 * night; this.ground.material.opacity = 0.36 * day; this.ground.visible = day > 0.03;
    shared.uNight.value = night; this.shadowKey = '';
  }

  #shadow() {
    const c = this.focus, r = this.radius, key = [Math.round(c.x / (r * 0.12)), Math.round(c.y / (r * 0.12)), Math.round(Math.log2(r) * 5), this.stamp].join();
    if (key === this.shadowKey) return; this.shadowKey = key;
    const cam = this.sun.shadow.camera; cam.left = cam.bottom = -r; cam.right = cam.top = r; cam.near = 10; cam.far = 9000; cam.up.set(0, 0, 1); cam.updateProjectionMatrix();
    this.sun.target.position.set(c.x, c.y, 0); this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 4500);
    this.sun.shadow.normalBias = 0; this.sun.shadow.bias = -0.00012 - r * 1.1e-7; this.ground.position.set(c.x, c.y, 0.02); this.ground.scale.set(r * 2, r * 2, 1);
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Screen position in CSS pixels, or null when behind the camera. */
  toScreen(x, y, z, out = {}) {
    const e = this.mvp, w = e[3] * x + e[7] * y + e[11] * z + e[15]; if (w <= 0) return null;
    out.x = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * this.size[0]; out.y = (0.5 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5) * this.size[1]; out.w = w; return out;
  }

  render(gl, args) {
    const canvas = this.map.getCanvas(); this.size = [canvas.clientWidth, canvas.clientHeight];
    const local = new THREE.Matrix4().set(K, 0, 0, X0, 0, -K, 0, Y0, 0, 0, K, 0, 0, 0, 0, 1);
    const m = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix).multiply(local); this.mvp = m.elements;
    const inv = m.clone().invert(), h = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(inv); this.eye.set(h.x / h.w, h.y / h.w, h.z / h.w);
    // The camera sits at the true eye point with axis-aligned view space; rotation lives in the
    // projection. That keeps lighting, reflections and haze correct and float precision high.
    const cam = this.camera; cam.matrixWorld.makeTranslation(this.eye.x, this.eye.y, this.eye.z); cam.matrixWorldInverse.makeTranslation(-this.eye.x, -this.eye.y, -this.eye.z);
    cam.projectionMatrix.copy(m).multiply(cam.matrixWorld); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.frustum.setFromProjectionMatrix(m);
    this.onFrame(performance.now());
    if (this.ground.visible) this.#shadow();
    const r = this.renderer; r.resetState(); gl.depthRange(0, 1); /* MapLibre narrows this, which would skew the shadow map */ r.setViewport(0, 0, canvas.width, canvas.height); r.render(this.scene, cam); r.resetState();
    this.map.triggerRepaint();
  }
}
