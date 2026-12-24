import { ORIGIN } from './geo.js';
const rad = Math.PI / 180;

/** Sun position over Toronto. Azimuth is clockwise from north; both in degrees. */
export function sunAt(date) {
  const d = date / 864e5 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const H = ((18.697374558 + 24.06570982441908 * d) * 15 + ORIGIN.lon) * rad - ra, lat = ORIGIN.lat * rad;
  const alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(H));
  return { altitude: alt / rad, azimuth: (az / rad + 360) % 360 };
}

export const PRESETS = {
  live: () => sunAt(Date.now()),
  day: () => ({ altitude: 38, azimuth: 215 }),
  dusk: () => ({ altitude: 0.5, azimuth: 248 }),
  night: () => ({ altitude: -20, azimuth: 300 }),
};

const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** 0 in daylight, 1 at night. */
export const nightOf = (alt) => 1 - step(-8, 7, alt);
/** 1 when the sun is near the horizon. */
export const goldenOf = (alt) => step(-8, 0, alt) * (1 - step(5, 20, alt));
