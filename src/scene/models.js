// Vehicle models, built in code at real dimensions (metres). +x is forward, -y the door side.
//   Streetcar: Flexity Outlook, 30.2 m, five sections.   Buses: 12.2 m, or 18.3 m articulated.
import * as THREE from 'three';

const RED = 0xc8171d, WHITE = 0xe9ebeb, GLASS = 0x11171c, DARK = 0x23272b, GREY = 0x8e9498, TYRE = 0x141516, LAMP = 0xfff3d6, TAIL = 0xb0101a, AMBER = 0xffa21f;

class Builder {
  p = []; c = []; g = []; col = new THREE.Color();
  tri(a, b, c, hex, glow = 0) { this.col.set(hex); for (const v of [a, b, c]) { this.p.push(...v); this.c.push(this.col.r, this.col.g, this.col.b); this.g.push(glow); } }
  quad(a, b, c, d, hex, glow) { this.tri(a, b, c, hex, glow); this.tri(a, c, d, hex, glow); }
  box(x, y, z, l, w, h, hex, glow) {
    const X = [x - l / 2, x + l / 2], Y = [y - w / 2, y + w / 2], Z = [z, z + h], v = (i, j, k) => [X[i], Y[j], Z[k]];
    this.quad(v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1), hex, glow); this.quad(v(0, 1, 0), v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), hex, glow);
    this.quad(v(1, 1, 0), v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), hex, glow); this.quad(v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1), hex, glow);
    this.quad(v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1), hex, glow);
  }
  /** Coach body: colour bands [z, halfWidth, colour, glow] swept through stations [x, widthScale, rake]. */
  body(stations, bands) {
    const pt = ([x, ws, rake = 0], [z, w], side) => [x - rake * Math.max(0, z - 1.0), w * ws * side, z];
    for (let k = 0; k + 1 < bands.length; k++) {
      const A = bands[k], B = bands[k + 1], hex = A[2], glow = A[3];
      for (let i = 0; i + 1 < stations.length; i++) {
        const s = stations[i], t = stations[i + 1];
        this.quad(pt(t, A, 1), pt(s, A, 1), pt(s, B, 1), pt(t, B, 1), hex, glow); this.quad(pt(s, A, -1), pt(t, A, -1), pt(t, B, -1), pt(s, B, -1), hex, glow);
      }
      const f = stations[stations.length - 1], r = stations[0];
      this.quad(pt(f, A, -1), pt(f, A, 1), pt(f, B, 1), pt(f, B, -1), hex, glow); this.quad(pt(r, A, 1), pt(r, A, -1), pt(r, B, -1), pt(r, B, 1), hex, glow);
    }
    const T = bands[bands.length - 1];
    for (let i = 0; i + 1 < stations.length; i++) this.quad(pt(stations[i], T, -1), pt(stations[i + 1], T, -1), pt(stations[i + 1], T, 1), pt(stations[i], T, 1), T[2], 0);
  }
  wheel(x, y, r, w) {
    const n = 14, s = Math.sign(y);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, P = (t, q, R = r) => [x + Math.cos(t) * R, y + q, r + Math.sin(t) * R];
      const o = (s * w) / 2; this.quad(P(a, -w / 2), P(b, -w / 2), P(b, w / 2), P(a, w / 2), TYRE);
      this.tri([x, y + o, r], s > 0 ? P(b, o) : P(a, o), s > 0 ? P(a, o) : P(b, o), TYRE); this.tri([x, y + o * 1.06, r], s > 0 ? P(b, o * 1.06, r * 0.55) : P(a, o * 1.06, r * 0.55), s > 0 ? P(a, o * 1.06, r * 0.55) : P(b, o * 1.06, r * 0.55), GREY);
    }
  }
  build() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('glow', new THREE.Float32BufferAttribute(this.g, 1)); g.computeVertexNormals(); return g;
  }
}

const pillars = (b, from, to, gap, hw, z0, z1) => { const n = Math.round((to - from) / gap); for (let i = 0; i <= n; i++) for (const s of [-1, 1]) b.box(from + ((to - from) * i) / n, s * hw, z0, 0.09, 0.05, z1 - z0, 0x2b3034); };
const door = (b, x, w, hw, z0, z1) => { b.box(x, -hw, z0, w, 0.07, z1 - z0, 0x343a3f); for (const s of [-1, 1]) b.box(x + (s * w) / 4, -hw - 0.03, z0 + 0.12, w / 2 - 0.12, 0.05, z1 - z0 - 0.24, GLASS, 0.75); };

const BUS = [[0.32, 1.22, DARK], [0.5, 1.275, RED], [1.18, 1.275, GLASS, 0.7], [2.36, 1.25, RED], [2.74, 1.21, WHITE], [3.0, 1.02, WHITE]];
function busFront(b, x) {
  b.box(x - 0.05, 0, 2.42, 0.16, 1.75, 0.27, 0x0a0a0a); b.box(x + 0.035, 0, 2.47, 0.02, 1.5, 0.17, AMBER, 1.6);
  for (const s of [-1, 1]) { b.box(x + 0.01, s * 0.92, 0.66, 0.06, 0.34, 0.2, LAMP, 3); b.box(x - 0.1, s * 1.42, 1.75, 0.1, 0.16, 0.42, DARK); }
  b.box(x + 0.02, 0, 0.36, 0.1, 2.1, 0.2, DARK);
}
function busRear(b, x) { for (const s of [-1, 1]) { b.box(x, s * 1.02, 0.95, 0.06, 0.2, 0.42, TAIL, 1.4); } b.box(x, 0, 0.6, 0.05, 1.4, 0.55, DARK); b.box(x - 0.01, 0, 1.3, 0.05, 1.7, 0.8, GLASS, 0.3); }

function bus() {
  const b = new Builder(), L = 6.1; b.body([[-L, 0.95], [-L + 0.25, 1], [L - 0.45, 1, 0.02], [L, 0.93, 0.06]], BUS);
  pillars(b, -4.9, 4.4, 1.45, 1.262, 1.18, 2.36); door(b, 5.0, 1.15, 1.262, 0.36, 2.45); door(b, -0.4, 1.25, 1.262, 0.36, 2.45);
  for (const x of [3.35, -3.1]) for (const s of [-1, 1]) { b.box(x, s * 1.26, 0.3, 1.25, 0.05, 0.78, DARK); b.wheel(x, s * 1.14, 0.48, 0.32); }
  b.box(-3.6, 0, 3.0, 2.6, 1.7, 0.28, 0xcfd2d2); b.box(1.2, 0, 3.0, 1.9, 1.5, 0.2, 0xd8dada); busFront(b, L); busRear(b, -L); return b.build();
}
function articFront() { // 10.4 m
  const b = new Builder(), L = 5.2; b.body([[-L, 1], [L - 0.45, 1, 0.02], [L, 0.93, 0.06]], BUS); pillars(b, -4.8, 3.5, 1.4, 1.262, 1.18, 2.36);
  door(b, 4.1, 1.15, 1.262, 0.36, 2.45); door(b, -1.2, 1.25, 1.262, 0.36, 2.45);
  for (const x of [2.45, -3.5]) for (const s of [-1, 1]) { b.box(x, s * 1.26, 0.3, 1.25, 0.05, 0.78, DARK); b.wheel(x, s * 1.14, 0.48, 0.32); }
  b.box(0.4, 0, 3.0, 2, 1.5, 0.22, 0xd8dada); b.box(-L - 0.35, 0, 0.45, 0.9, 2.3, 2.4, 0x3a3e42); busFront(b, L); return b.build();
}
function articRear() { // 7.1 m
  const b = new Builder(), L = 3.55; b.body([[-L, 0.95], [-L + 0.25, 1], [L, 1]], BUS); pillars(b, -2.4, 3.2, 1.4, 1.262, 1.18, 2.36); door(b, 1.7, 1.25, 1.262, 0.36, 2.45);
  for (const s of [-1, 1]) { b.box(-0.4, s * 1.26, 0.3, 1.25, 0.05, 0.78, DARK); b.wheel(-0.4, s * 1.14, 0.48, 0.32); } b.box(-1.4, 0, 3.0, 2.6, 1.7, 0.28, 0xcfd2d2); busRear(b, -L); return b.build();
}

const CAR = [[0.2, 1.2, DARK], [0.42, 1.27, RED], [1.15, 1.27, GLASS, 0.8], [2.55, 1.25, WHITE], [3.0, 1.18, WHITE], [3.3, 0.92, 0xb9bdbf]];
const bellows = (b, x) => { for (let i = 0; i < 4; i++) b.box(x + (i - 1.5) * 0.16, 0, 0.45, 0.09, i % 2 ? 2.2 : 2.36, 2.6, 0x2f3336); };
function cab(rear) { // 6.7 m end section with the driver's cab
  const b = new Builder(), L = 3.35; b.body([[-L, 1], [L - 1.5, 1], [L - 0.55, 0.9, 0.22], [L, 0.62, 0.5]], CAR); pillars(b, -3.1, 1.2, 1.45, 1.262, 1.15, 2.55);
  if (!rear) { door(b, -0.6, 1.35, 1.262, 0.3, 2.6); door(b, 1.5, 0.85, 1.262, 0.3, 2.6); } else { b.box(-0.6, 1.262, 0.3, 1.35, 0.07, 2.3, 0x343a3f); b.box(-0.6, 1.3, 0.45, 1.1, 0.05, 2, GLASS, 0.75); }
  for (const s of [-1, 1]) { b.box(L - 0.12, s * 0.62, 0.72, 0.22, 0.3, 0.2, rear ? TAIL : LAMP, rear ? 1.5 : 3); b.box(-0.3, s * 1.0, 0.05, 2.7, 0.12, 0.4, TYRE); }
  b.box(L - 1.5, 0, 2.72, 0.12, 1.5, 0.26, 0x0a0a0a); b.box(L - 1.05, 0, 2.62, 0.05, 1.25, 0.2, AMBER, rear ? 0.8 : 1.6);
  b.box(-1, 0, 3.3, 2.6, 1.5, 0.3, 0xa9adaf); bellows(b, -L - 0.12); return b.build();
}
function middle(panto) { // 5.6 m centre section
  const b = new Builder(), L = 2.62; b.body([[-L, 1], [L, 1]], CAR); pillars(b, -2.4, 2.4, 1.6, 1.262, 1.15, 2.55); door(b, 0, 1.45, 1.262, 0.3, 2.6);
  b.box(0, 0, 3.3, 3.6, 1.55, 0.28, 0xa9adaf); if (panto) { b.box(-0.4, 0, 3.58, 0.12, 1, 0.1, DARK); for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.box(-0.4 + i * 0.26, s * 0.35, 3.62 + i * 0.22, 0.27, 0.05, 0.06, DARK); b.box(1.05, 0, 4.86, 0.12, 1.75, 0.06, DARK); }
  bellows(b, -L - 0.12); for (const s of [-1, 1]) if (panto) b.box(0, s * 1.0, 0.05, 2.5, 0.12, 0.4, TYRE); return b.build();
}

// [model, centre offset from vehicle centre, half the axle spacing, turned around]
export const LAYOUT = {
  streetcar: [['cabF', 11.72, 2.3], ['mid', 5.6, 2.1], ['midP', 0, 2.1], ['mid', -5.6, 2.1], ['cabR', -11.72, 2.3, true]],
  bus: [['bus', 0, 3.2]],
  artic: [['articF', 3.95, 2.9], ['articR', -5.6, 2.4]],
};
export const LENGTH = { streetcar: 30.2, bus: 12.2, artic: 18.3 };
export const makeModels = () => ({ bus: bus(), articF: articFront(), articR: articRear(), cabF: cab(false), cabR: cab(true), mid: middle(false), midP: middle(true) });

/** Articulated TTC buses by fleet number: Nova 9000-9152 and New Flyer 9400-9467. */
export const isArticulated = (id) => { const n = +id; return (n >= 9000 && n <= 9152) || (n >= 9400 && n <= 9467); };

/**
 * What a vehicle really is. Buses often replace streetcars on streetcar routes, so the fleet
 * number decides: 4400-4699 is the Flexity streetcar fleet. Lines 5 and 6 only run rail cars.
 */
export const typeOf = (id, route) => (route === '5' || route === '6' || (+id >= 4400 && +id <= 4699) ? 'streetcar' : isArticulated(id) ? 'artic' : 'bus');
