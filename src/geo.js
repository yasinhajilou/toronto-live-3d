// Shared coordinate system: a flat local grid in metres (x east, y north) centred on
// downtown Toronto, using the same Web Mercator projection as the base map so that
// everything lines up exactly.
export const ORIGIN = { lon: -79.3832, lat: 43.6532 };
const R = 6378137;
export const COS = Math.cos((ORIGIN.lat * Math.PI) / 180);
const mx = (lon) => (lon * Math.PI * R) / 180;
const my = (lat) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export const OX = mx(ORIGIN.lon);
export const OY = my(ORIGIN.lat);

export const toLocal = (lon, lat) => [(mx(lon) - OX) * COS, (my(lat) - OY) * COS];
export const mercToLocal = (x, y) => [(x - OX) * COS, (y - OY) * COS];
export const toLonLat = (x, y) => [
  ((x / COS + OX) / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp((y / COS + OY) / R)) - Math.PI / 2) * (180 / Math.PI),
];

export const CHUNK = 500; // metres, side of one streamed square of city
