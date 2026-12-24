// Base map style: OpenStreetMap vector tiles, drawn with real road widths so vehicles fit.
const C = { // [day, night]
  land: ['#dfe3e4', '#1a2231'], urban: ['#d9dedf', '#1c2535'], green: ['#bccdb4', '#1d352e'], wood: ['#aac09f', '#1a3530'],
  water: ['#8fb2c9', '#12294a'], casing: ['#c3cacd', '#141b28'], minor: ['#eef1f2', '#35425a'], major: ['#f7f9f9', '#46566f'],
  highway: ['#e6e0d2', '#5a6076'], path: ['#cbd1d2', '#28344a'], rail: ['#a9b1b6', '#3a475d'], pier: ['#d3d8d9', '#222d3f'],
  track: ['#6d767c', '#7d8aa3'], bed: ['#d5dadb', '#2a3548'],
  label: ['#3e4a54', '#a9b6cb'], halo: ['#eef1f2', '#0d121b'], place: ['#1c2a36', '#dbe4f3'], waterLabel: ['#3b6685', '#4c7399'],
  haze: ['#cddae3', '#18233a'], sky: ['#7fabd0', '#0a1120'],
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const DUSK = {
  land: '#857b90', urban: '#81778c', green: '#66766c', wood: '#5b6c65', water: '#5a6c9c', casing: '#6a6178', minor: '#ab9ca8', major: '#c8aea9',
  highway: '#dcb59a', path: '#93889a', rail: '#6d667f', pier: '#8d8295', track: '#4e4860', bed: '#968a99',
  label: '#fbf1ea', halo: '#4a4259', place: '#fff7f0', waterLabel: '#c9d3ee', haze: '#edb795', sky: '#7c88bd',
};
/** Colour for a time of day. Halfway between day and night is only grey, so low sun has its own palette. */
export function tone(key, night, golden = 0) {
  const a = hex(C[key][0]), b = hex(C[key][1]), d = hex(DUSK[key]), g = golden * (1 - Math.max(0, night - 0.6) / 0.4);
  return `rgb(${a.map((v, i) => { const m = v + (b[i] - v) * night; return Math.round(m + (d[i] - m) * g); }).join(',')})`;
}

// metres on the ground -> pixels, exact from zoom 15 up, with a floor so roads stay visible further out
const px = (m, lo) => ['interpolate', ['exponential', 2], ['zoom'], 10, lo * 0.35, 13, lo, 15, Math.max(lo * 1.5, m * 0.579), 20, m * 18.51];
const cls = (...c) => ['match', ['get', 'class'], c, true, false];
const ground = ['!=', ['get', 'brunnel'], 'tunnel'];
const line = (id, filter, m, lo, color, extra = {}) => ({ id, type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['all', ground, filter], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': px(m, lo), 'line-color': color }, ...extra });
const text = (color, size, font = 'Noto Sans Regular') => [{ 'text-font': [font], 'text-size': size, 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']] }, { 'text-color': color, 'text-halo-color': 'halo', 'text-halo-width': 1.4 }];

const layers = () => {
  const label = (id, src, filter, color, size, font, layout = {}, extra = {}) => { const [l, p] = text(color, size, font); return { id, type: 'symbol', source: 'omt', 'source-layer': src, filter, layout: { ...l, ...layout }, paint: p, ...extra }; };
  const roads = [['service', cls('service', 'track'), 4.5, 0.5, 'minor', 14], ['minor', cls('minor'), 8.5, 0.9, 'minor', 12], ['tertiary', cls('tertiary'), 11, 1.6, 'minor', 10], ['secondary', cls('secondary'), 13.5, 2.2, 'major', 9], ['primary', cls('primary', 'trunk'), 15, 2.6, 'major', 8], ['motorway', cls('motorway'), 12, 2.6, 'highway', 6]];
  return [
    { id: 'land', type: 'background', paint: { 'background-color': 'land' } },
    { id: 'urban', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: cls('residential', 'commercial', 'industrial', 'retail'), paint: { 'fill-color': 'urban' } },
    { id: 'grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: cls('grass', 'farmland'), paint: { 'fill-color': 'green' } },
    { id: 'cemetery', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: cls('cemetery', 'pitch', 'stadium'), paint: { 'fill-color': 'green' } },
    { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': 'green' } },
    { id: 'wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: cls('wood'), paint: { 'fill-color': 'wood' } },
    { id: 'river', type: 'line', source: 'omt', 'source-layer': 'waterway', filter: ground, paint: { 'line-color': 'water', 'line-width': px(9, 1) } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', filter: ground, paint: { 'fill-color': 'water' } },
    { id: 'pier', type: 'fill', source: 'omt', 'source-layer': 'transportation', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': 'pier' } },
    line('path', cls('path'), 2, 0.4, 'path', { minzoom: 14.5 }),
    line('rail', cls('rail'), 1.6, 0.7, 'rail', { minzoom: 10 }),
    ...roads.map(([n, f, m, lo, , z]) => line(n + '-casing', f, m + 2.4, lo + 0.9, 'casing', { minzoom: Math.max(z, 11) })),
    ...roads.map(([n, f, m, lo, c, z]) => line(n, f, m, lo, c, { minzoom: z })),
    { id: 'track-far', type: 'line', source: 'tracks', maxzoom: 16, layout: { 'line-join': 'round' }, paint: { 'line-color': '#da251d', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.55, 15, 0.4, 16, 0], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 15, 2] } },
    ...['track-bed', 'track'].map((id) => ({ id, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 15, filter: ['all', ground, ['==', ['get', 'subclass'], 'tram']], layout: { 'line-join': 'round' }, paint: id === 'track' ? { 'line-color': 'track', 'line-width': px(0.16, 0.5), 'line-gap-width': px(1.495, 0.4) } : { 'line-color': 'bed', 'line-width': px(2.5, 1) } })),
    { id: 'route-case', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 5, 16, 11] } },
    { id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 16, 7] } },
    { id: 'stops', type: 'circle', source: 'stops', minzoom: 15, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 15, 2.6, 18, 6.5], 'circle-color': '#ffffff', 'circle-stroke-color': '#3d4c59', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15, 1.2, 18, 2.2], 'circle-pitch-alignment': 'map' } },
    label('road-label', 'transportation_name', cls('primary', 'secondary', 'tertiary', 'trunk', 'motorway', 'minor'), 'label', ['interpolate', ['linear'], ['zoom'], 13, 10.5, 18, 15], undefined, { 'symbol-placement': 'line', 'symbol-spacing': 900 }, { minzoom: 13 }),
    // 3D city is inserted here; everything below stays readable on top of it
    label('water-label', 'water_name', ['all', ['has', 'name'], ['!', ['in', 'Pond', ['get', 'name']]], ['!', ['in', 'Fountain', ['get', 'name']]]], 'waterLabel', 13, 'Noto Sans Italic', { 'text-max-width': 6 }),
    label('hood', 'place', cls('suburb', 'quarter', 'neighbourhood'), 'label', ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 14], 'Noto Sans Bold', { 'text-max-width': 7, 'text-padding': 14 }, { minzoom: 11, maxzoom: 15.2 }),
    label('town', 'place', cls('city', 'town'), 'place', ['interpolate', ['linear'], ['zoom'], 8, 13, 12, 18], 'Noto Sans Bold', {}, { maxzoom: 12 }),
  ];
};
export const FIRST_LABEL = 'water-label';

const swap = (v, n, g) => (typeof v === 'string' && C[v] ? tone(v, n, g) : v);
const skyFor = (n, g) => ({ 'sky-color': tone('sky', n, g), 'horizon-color': tone('haze', n, g), 'fog-color': tone('haze', n, g), 'sky-horizon-blend': 0.7, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.75, 'atmosphere-blend': 0 });

export function makeStyle(night, golden) {
  const empty = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  return {
    version: 8, transition: { duration: 0, delay: 0 }, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sky: skyFor(night, golden),
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      tracks: { ...empty, attribution: 'Contains information licensed under the <a href="https://open.toronto.ca/open-data-license/">Open Government Licence – Toronto</a>' }, route: empty, stops: empty,
    },
    layers: layers().map((l) => ({ ...l, paint: Object.fromEntries(Object.entries(l.paint).map(([k, v]) => [k, swap(v, night, golden)])) })),
  };
}
export function recolor(map, night, golden) {
  for (const l of layers()) for (const [k, v] of Object.entries(l.paint)) if (typeof v === 'string' && C[v]) map.setPaintProperty(l.id, k, tone(v, night, golden));
  map.setSky(skyFor(night, golden));
}
