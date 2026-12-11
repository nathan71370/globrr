import type { FilterSpecification, StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

// Neutral greys only, the same ones as the design tokens in index.css (paper, surface, sunk, line, muted, ink).
export const PALETTE = {
  light: { land: '#f3f3f3', water: '#d6d6d6', border: '#bdbdbd', road: '#dcdcdc', label: '#666666', halo: '#ffffff', sky: '#ffffff', horizon: '#e8e8e8' },
  dark: { land: '#242424', water: '#0e0e0e', border: '#3d3d3d', road: '#2b2b2b', label: '#a3a3a3', halo: '#000000', sky: '#000000', horizon: '#141414' },
};

/** Where the map's fonts come from unless the server says otherwise (same default as the server's). */
export const DEFAULT_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const FONT = ['Noto Sans Regular'];
/** The base map's place labels; globeLayers.ts narrows this filter around the selected trip's steps. */
export const PLACE_LABELS = 'place-labels';
export const PLACE_FILTER: FilterSpecification = ['in', ['get', 'class'], ['literal', ['country', 'state', 'city', 'town']]];

/**
 * The house-made monochrome map (OpenMapTiles schema, e.g. OpenFreeMap), drawn on a globe.
 * `glyphsUrl` is where the label fonts come from. `tilesUrl` null (tile server unknown): the background alone, Globrr's own layers do the rest.
 */
export function mapStyle(theme: 'light' | 'dark', tilesUrl: string | null, glyphsUrl: string = DEFAULT_GLYPHS_URL): StyleSpecification {
  const style = tiledStyle(theme, tilesUrl ?? '', glyphsUrl);
  if (tilesUrl !== null) return style;
  return { ...style, sources: {}, layers: style.layers.filter((l) => l.type === 'background') };
}

function tiledStyle(theme: 'light' | 'dark', tilesUrl: string, glyphsUrl: string): StyleSpecification {
  const c = PALETTE[theme];
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: { 'sky-color': c.sky, 'horizon-color': c.horizon, 'fog-color': c.horizon, 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.8, 'atmosphere-blend': 0.2 },
    glyphs: glyphsUrl,
    sources: { openmaptiles: { type: 'vector', url: tilesUrl } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': c.land } },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.4, 6, 1] },
      },
      {
        id: 'roads',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 5,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
        layout: { 'line-join': 'round' },
        paint: { 'line-color': c.road, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.4, 12, 1.5] },
      },
      {
        id: PLACE_LABELS,
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        minzoom: 3,
        filter: PLACE_FILTER,
        layout: { 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 8, 13], 'text-max-width': 8 },
        paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.2 },
      },
    ],
  };
}
