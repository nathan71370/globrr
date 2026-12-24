// What Globrr draws on top of the base map: the countries (bundled outlines, so they do not depend
// on the tile server) and the trips. A theme switch repaints them in place (`applyTheme`); a new style
// (the tile server known late) drops them, so `installLayers` is called again on every `style.load`.
import type { ExpressionSpecification, GeoJSONSource, LayerSpecification, Map as MapLibre, StyleSpecification } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { MODE_ICONS } from '../transportIcons.ts';
import type { Trip } from '../types.ts';
import { countryTints, stepZones, tripsToGeoJSON } from './layers.ts';
import { markerUntilZoom } from './spin.ts';
import type { DrawHighlight, Pin } from './globeView.ts';
import { PALETTE, PLACE_FILTER, PLACE_LABELS } from './style.ts';

export type Theme = 'light' | 'dark';

/** The one colour of the app: the selected trip. Same values as --score / --score-ink in index.css. */
const ACCENT = '#f5b921';
const ACCENT_INK = '#2a1f00';

const INK = {
  light: { ...PALETTE.light, route: '#0a0a0a', planned: '#666666', dot: '#ffffff', hatch: [10, 10, 10, 120], stipple: [10, 10, 10, 190], wash: 0.07, casing: '#ffffff', halo: '#ffffff', drawCasing: ACCENT_INK, drawFill: 0.12 },
  dark: { ...PALETTE.dark, route: '#ffffff', planned: '#a3a3a3', dot: '#000000', hatch: [255, 255, 255, 110], stipple: [255, 255, 255, 170], wash: 0.09, casing: '#000000', halo: '#000000', drawCasing: '#000000', drawFill: 0.12 },
} as const;

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const HATCH = 'globrr-hatch';
const STIPPLE = 'globrr-stipple';
/** The trip layers, hidden while the draw has the globe (`showQuiet`). */
const TRIP_LAYERS = ['trip-lines', 'trip-lines-planned', 'trip-dots', 'sel-casing', 'sel-line', 'sel-line-planned', 'sel-legs', 'sel-dots', 'sel-names'];
/** The drawn country, lit in the accent colour (the one coloured element during the draw). */
const DRAW_LAYERS = ['draw-fill', 'draw-glow', 'draw-casing', 'draw-line'];
/** How long the drawn country takes to light up, in ms. */
export const LIGHT_UP_MS = 1100;
/** Layer ids the map listens to for clicks, top first. */
export const DOT_LAYERS = ['sel-dots', 'trip-dots'];
export const LINE_LAYERS = ['sel-line', 'sel-line-planned', 'trip-lines', 'trip-lines-planned'];
/** The AI ideas' numbered pins, clicked before anything else. */
export const PIN_LAYERS = ['pin-dots'];

const LEG_ICON = 'globrr-leg-';
/** The badge of a means of transport on the selected trip's line: its pictogram on a disc of the accent colour, at twice the pixel density. */
function legBadge(path: string): ImageData | null {
  const size = 44;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  g.fillStyle = ACCENT;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = ACCENT_INK;
  g.stroke();
  // the 16 × 16 pictogram, 26 px wide in the middle of the disc
  g.translate(9, 9);
  g.scale(26 / 16, 26 / 16);
  g.lineWidth = 1.5;
  g.lineCap = g.lineJoin = 'round';
  g.stroke(new Path2D(path));
  return g.getImageData(0, 0, size, size);
}

/** Pencil hatching for visited countries: thin diagonal strokes, drawn at twice the pixel density. */
function hatch(rgba: readonly number[]): { width: number; height: number; data: Uint8Array } {
  const size = 12;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // One stroke per tile along x + y = size, 2 device pixels wide; it tiles seamlessly.
      const d = (x + y) % size;
      if (d === 0 || d === size - 1) data.set(rgba, (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}

/** Wished countries: a light pencil stipple, one dot every 8 px (drawn at twice the pixel density), lighter than the hatching. */
function stipple(rgba: readonly number[]): { width: number; height: number; data: Uint8Array } {
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  // two dots per tile, offset on alternate rows, each 2×2 device pixels
  for (const [cx, cy] of [[3, 3], [11, 11]]) {
    for (let y = cy; y < cy + 2; y++) for (let x = cx; x < cx + 2; x++) data.set(rgba, (y * size + x) * 4);
  }
  return { width: size, height: size, data };
}

/** Zooming in on a country, its hatching gives way to that of its regions between these two zooms. */
const REGIONS_IN = 3;
/** From this zoom on the regions are what the globe shows (and counts, see Globe.tsx). */
export const REGIONS_ZOOM = 4;
const regionsFade = (shown: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], REGIONS_IN, 0, REGIONS_ZOOM, shown];

const width = (base: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], 1, base, 6, base * 1.4];

/** Globrr's own layers in a theme, bottom first. The `countries-` ones go under the base map's borders and labels. */
export function globrrLayers(theme: Theme): LayerSpecification[] {
  const c = INK[theme];
  // Trips, on top of everything. The selected one is drawn last, in the accent colour.
  const notSel: ExpressionSpecification = ['!', ['get', 'selected']];
  const sel: ExpressionSpecification = ['get', 'selected'];
  const done: ExpressionSpecification = ['!', ['get', 'planned']];
  const planned: ExpressionSpecification = ['get', 'planned'];
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  return [
    // Plain land, only shown when the tiles are unreachable (the background then turns to water).
    { id: 'countries-land', type: 'fill', source: 'countries', layout: { visibility: 'none' }, paint: { 'fill-color': c.land } },
    // Wished countries: a faint wash under a pencil stipple, lighter than the hatching of visited ones.
    { id: 'countries-wished-wash', type: 'fill', source: 'countries', filter: ['in', ['get', 'code'], ['literal', []]], paint: { 'fill-color': c.route, 'fill-opacity': c.wash } },
    {
      id: 'countries-wished', type: 'fill', source: 'countries', filter: ['in', ['get', 'code'], ['literal', []]],
      paint: { 'fill-pattern': STIPPLE, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 4, 1, 8, 0.4] },
    },
    {
      id: 'countries-visited', type: 'fill', source: 'countries', filter: ['in', ['get', 'code'], ['literal', []]],
      paint: { 'fill-pattern': HATCH, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 4, 1, 8, 0.45] },
    },
    // A visited country whose regions are known: hatched whole from afar; closer, only the regions with a step are.
    {
      id: 'countries-visited-far', type: 'fill', source: 'countries', filter: ['in', ['get', 'code'], ['literal', []]],
      paint: { 'fill-pattern': HATCH, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], REGIONS_IN, 1, REGIONS_ZOOM, 0] },
    },
    { id: 'countries-regions-wash', type: 'fill', source: 'regions', filter: ['get', 'visited'], paint: { 'fill-color': c.route, 'fill-opacity': regionsFade(c.wash) } },
    {
      id: 'countries-regions-visited', type: 'fill', source: 'regions', filter: ['get', 'visited'],
      paint: { 'fill-pattern': HATCH, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], REGIONS_IN, 0, REGIONS_ZOOM, 1, 8, 0.6] },
    },
    { id: 'countries-regions-outline', type: 'line', source: 'regions', layout: { 'line-join': 'round' }, paint: { 'line-color': c.planned, 'line-width': 0.7, 'line-opacity': regionsFade(0.7) } },
    { id: 'countries-outline', type: 'line', source: 'countries', layout: { visibility: 'none' }, paint: { 'line-color': c.border, 'line-width': 0.6 } },
    { id: 'trip-lines', type: 'line', source: 'trip-lines', filter: ['all', notSel, done], layout: round, paint: { 'line-color': c.route, 'line-width': width(2) } },
    { id: 'trip-lines-planned', type: 'line', source: 'trip-lines', filter: ['all', notSel, planned], layout: { 'line-join': 'round' }, paint: { 'line-color': c.planned, 'line-width': width(2), 'line-dasharray': [2, 2] } },
    {
      id: 'trip-dots', type: 'circle', source: 'trip-points', filter: notSel,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 4.5],
        'circle-color': c.dot,
        'circle-stroke-color': ['case', planned, c.planned, c.route],
        'circle-stroke-width': 1.5,
        'circle-pitch-alignment': 'viewport',
      },
    },
    { id: 'sel-casing', type: 'line', source: 'trip-lines', filter: sel, layout: round, paint: { 'line-color': c.casing, 'line-width': width(6) } },
    { id: 'sel-line', type: 'line', source: 'trip-lines', filter: ['all', sel, done], layout: round, paint: { 'line-color': ACCENT, 'line-width': width(3) } },
    { id: 'sel-line-planned', type: 'line', source: 'trip-lines', filter: ['all', sel, planned], layout: { 'line-join': 'round' }, paint: { 'line-color': ACCENT, 'line-width': width(3), 'line-dasharray': [1.5, 1.5] } },
    // How each leg of the selected trip was travelled, half-way along it, once the leg is long enough on screen.
    {
      id: 'sel-legs', type: 'symbol', source: 'trip-legs', filter: ['all', sel, ['>=', ['zoom'], ['get', 'minZoom']]],
      layout: { 'icon-image': ['concat', LEG_ICON, ['get', 'mode']], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
      paint: { 'icon-opacity': 1 },
    },
    {
      id: 'sel-dots', type: 'circle', source: 'trip-points', filter: sel,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4.5, 6, 6.5],
        'circle-color': ACCENT,
        'circle-stroke-color': theme === 'light' ? ACCENT_INK : c.casing,
        'circle-stroke-width': 2,
        'circle-pitch-alignment': 'viewport',
      },
    },
    {
      id: 'sel-names', type: 'symbol', source: 'trip-points', filter: sel, minzoom: 2.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 9, 'text-optional': true },
      paint: { 'text-color': c.route, 'text-halo-color': c.halo, 'text-halo-width': 1.6 },
    },
    // The drawn country: hidden (opacity 0) until `showHighlight` lights it, fading in.
    ...drawLayers(theme),
    // The AI ideas: numbered pins, ink on paper; the one hovered or chosen in the accent colour, with its name.
    ...pinLayers(theme),
  ];
}

function pinLayers(theme: Theme): LayerSpecification[] {
  const c = INK[theme];
  const sel: ExpressionSpecification = ['get', 'selected'];
  return [
    {
      id: 'pin-dots', type: 'circle', source: 'idea-pins',
      layout: { 'circle-sort-key': ['case', sel, 1, 0] },
      paint: {
        'circle-radius': ['case', sel, 12, 10],
        'circle-color': ['case', sel, ACCENT, c.dot],
        'circle-stroke-color': ['case', sel, theme === 'light' ? ACCENT_INK : c.casing, c.route],
        'circle-stroke-width': ['case', sel, 2, 1.6],
        'circle-pitch-alignment': 'viewport',
      },
    },
    {
      id: 'pin-numbers', type: 'symbol', source: 'idea-pins',
      layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': ['Noto Sans Bold'], 'text-size': ['case', sel, 13, 11.5], 'text-allow-overlap': true, 'text-ignore-placement': true, 'symbol-sort-key': ['case', sel, 1, 0] },
      paint: { 'text-color': ['case', sel, ACCENT_INK, c.route] },
    },
    {
      id: 'pin-names', type: 'symbol', source: 'idea-pins', filter: sel,
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 13, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-max-width': 10, 'text-optional': true },
      paint: { 'text-color': c.route, 'text-halo-color': c.halo, 'text-halo-width': 1.8 },
    },
  ];
}

/** The AI ideas on the globe, numbered from 1; `selected`: the one in colour (by index). */
export function pinsToGeoJSON(pins: Pin[], selected: number | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: pins.map((p, i) => ({ type: 'Feature', properties: { pin: i, n: i + 1, label: p.label, selected: i === selected }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })),
  };
}

export function showPins(map: MapLibre, pins: Pin[], selected: number | null): void {
  (map.getSource('idea-pins') as GeoJSONSource | undefined)?.setData(pinsToGeoJSON(pins, selected));
}

const fade = { duration: LIGHT_UP_MS, delay: 0 };
const none: ExpressionSpecification = ['==', ['get', 'code'], ''];
function drawLayers(theme: Theme): LayerSpecification[] {
  const c = INK[theme];
  return [
    { id: 'draw-fill', type: 'fill', source: 'countries', filter: none, paint: { 'fill-color': ACCENT, 'fill-opacity': 0, 'fill-opacity-transition': fade } },
    { id: 'draw-glow', type: 'line', source: 'countries', filter: none, layout: { 'line-join': 'round' }, paint: { 'line-color': ACCENT, 'line-width': 14, 'line-blur': 10, 'line-opacity': 0, 'line-opacity-transition': fade } },
    { id: 'draw-casing', type: 'line', source: 'countries', filter: none, layout: { 'line-join': 'round' }, paint: { 'line-color': c.drawCasing, 'line-width': 4.5, 'line-opacity': 0, 'line-opacity-transition': fade } },
    { id: 'draw-line', type: 'line', source: 'countries', filter: none, layout: { 'line-join': 'round' }, paint: { 'line-color': ACCENT, 'line-width': 2.4, 'line-opacity': 0, 'line-opacity-transition': fade } },
    // A country too small to see from afar (the Vatican, Tuvalu): a lit marker on its point stands in for it.
    {
      id: 'draw-marker', type: 'circle', source: 'draw-point',
      paint: { 'circle-color': ACCENT, 'circle-radius': 6.5, 'circle-stroke-color': c.drawCasing, 'circle-stroke-width': 2, 'circle-opacity': 0, 'circle-stroke-opacity': 0 },
    },
  ];
}

/** Opacity of each draw layer once lit. */
const LIT: Record<string, (t: Theme) => number> = { 'draw-fill': (t) => INK[t].drawFill, 'draw-glow': () => 0.55, 'draw-casing': () => 0.8, 'draw-line': () => 1 };

/**
 * The drawn country: `h.code` picks it (null: none), `h.lit` fades its outline in (or out). A country under 8 px on
 * screen also gets a lit marker on its point, gone once its outline is big enough. Called again after a theme
 * switch, which puts the layers' opacities back to their spec values.
 */
export function showHighlight(map: MapLibre, theme: Theme, h: DrawHighlight | null): void {
  const code = h?.code ?? null;
  const lit = !!h?.lit;
  const point = map.getSource('draw-point') as GeoJSONSource | undefined;
  point?.setData(h ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: h.point } }] } : EMPTY);
  if (map.getLayer('draw-marker')) {
    const until = h ? markerUntilZoom(h.box) : -Infinity;
    // fully lit below `until`, fading out over the next zoom level; never for a country big enough at any zoom
    const opacity: number | ExpressionSpecification = lit && until > 0 ? ['interpolate', ['linear'], ['zoom'], until, 1, until + 1, 0] : 0;
    map.setPaintProperty('draw-marker', 'circle-opacity', opacity);
    map.setPaintProperty('draw-marker', 'circle-stroke-opacity', opacity);
  }
  for (const id of DRAW_LAYERS) {
    if (!map.getLayer(id)) continue;
    if (code !== null) map.setFilter(id, ['==', ['get', 'code'], code]);
    const prop = id === 'draw-fill' ? 'fill-opacity' : 'line-opacity';
    map.setPaintProperty(id, prop, code !== null && lit ? LIT[id](theme) : 0);
  }
}

/** The trips step aside (hidden) while the draw has the globe; the countries stay. */
export function showQuiet(map: MapLibre, quiet: boolean): void {
  for (const id of TRIP_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', quiet ? 'none' : 'visible');
}

/** Wished countries, stippled; a country already visited keeps its hatching alone. */
export function showWished(map: MapLibre, wished: string[], visited: string[]): void {
  const shown = wished.filter((c) => !visited.includes(c));
  for (const id of ['countries-wished-wash', 'countries-wished']) if (map.getLayer(id)) map.setFilter(id, ['in', ['get', 'code'], ['literal', shown]]);
}

/** Adds the countries and trips sources and layers to the current style. */
export function installLayers(map: MapLibre, theme: Theme): void {
  if (!map.hasImage(HATCH)) map.addImage(HATCH, hatch(INK[theme].hatch), { pixelRatio: 2 });
  if (!map.hasImage(STIPPLE)) map.addImage(STIPPLE, stipple(INK[theme].stipple), { pixelRatio: 2 });
  map.addSource('countries', { type: 'geojson', data: EMPTY });
  map.addSource('regions', { type: 'geojson', data: EMPTY });
  map.addSource('trip-lines', { type: 'geojson', data: EMPTY });
  map.addSource('trip-points', { type: 'geojson', data: EMPTY });
  map.addSource('trip-legs', { type: 'geojson', data: EMPTY });
  for (const [mode, path] of Object.entries(MODE_ICONS)) {
    const badge = map.hasImage(LEG_ICON + mode) ? null : legBadge(path);
    if (badge) map.addImage(LEG_ICON + mode, badge, { pixelRatio: 2 });
  }
  map.addSource('draw-point', { type: 'geojson', data: EMPTY });
  map.addSource('idea-pins', { type: 'geojson', data: EMPTY });
  // Countries: above the water, under the borders, roads and labels of the tiles.
  const under = map.getLayer('boundary-country') ? 'boundary-country' : undefined;
  for (const layer of globrrLayers(theme)) map.addLayer(layer, layer.id.startsWith('countries-') ? under : undefined);
}

type PaintOp = { layer: string; prop: string; value: unknown };

/**
 * The paint properties that change with the theme, for the base map (`base`: its style in that theme) and
 * Globrr's layers. Properties set on the fly (the dimming in `showTrips`, the background in `showTilesDown`)
 * are not in the specs, or are set again after.
 */
export function themePaint(theme: Theme, base: StyleSpecification): PaintOp[] {
  const ops: PaintOp[] = [];
  for (const layer of [...base.layers, ...globrrLayers(theme)]) {
    if (!('paint' in layer) || !layer.paint) continue;
    for (const [prop, value] of Object.entries(layer.paint)) ops.push({ layer: layer.id, prop, value });
  }
  return ops;
}

/**
 * Switches the theme in place: the same sources, tiles and camera, repainted. (A new style would
 * drop the sources and fetch the TileJSON and the tiles again.)
 */
export function applyTheme(map: MapLibre, theme: Theme, base: StyleSpecification): void {
  for (const { layer, prop, value } of themePaint(theme, base)) {
    if (map.getLayer(layer)) {
      // MapLibre 6 types each paint property and its value; these come straight from a style, so they are valid pairs.
      type SetPaint = Parameters<MapLibre['setPaintProperty']>;
      map.setPaintProperty(layer, prop as SetPaint[1], value as SetPaint[2]);
    }
  }
  if (base.sky) map.setSky(base.sky);
  if (map.hasImage(HATCH)) map.updateImage(HATCH, hatch(INK[theme].hatch));
  if (map.hasImage(STIPPLE)) map.updateImage(STIPPLE, stipple(INK[theme].stipple));
}

/**
 * Feeds the trips (and the countries they tint) to the layers added by `installLayers`. `withRegions`: the countries
 * whose regions are drawn (`showRegions`); once zoomed in, their own hatching makes way for their regions'.
 * `stepsOnly`: the steps without the lines joining them.
 */
export function showTrips(map: MapLibre, trips: Trip[], selectedId: number | null, withRegions: string[] = [], stepsOnly = false): void {
  const { lines, points, legs } = tripsToGeoJSON(trips, selectedId, stepsOnly);
  (map.getSource('trip-lines') as GeoJSONSource | undefined)?.setData(lines);
  (map.getSource('trip-points') as GeoJSONSource | undefined)?.setData(points);
  (map.getSource('trip-legs') as GeoJSONSource | undefined)?.setData(legs);
  const { visited } = countryTints(trips);
  if (map.getLayer('countries-visited')) map.setFilter('countries-visited', ['in', ['get', 'code'], ['literal', visited.filter((c) => !withRegions.includes(c))]]);
  if (map.getLayer('countries-visited-far')) map.setFilter('countries-visited-far', ['in', ['get', 'code'], ['literal', visited.filter((c) => withRegions.includes(c))]]);
  // With a trip selected, the others step back.
  const selected = selectedId === null ? undefined : trips.find((t) => t.id === selectedId);
  const dim = !!selected;
  // The selected trip names its own steps: the base map's labels for the same places make way.
  const zones = stepZones(selected?.steps ?? []);
  if (map.getLayer(PLACE_LABELS)) map.setFilter(PLACE_LABELS, zones ? ['all', PLACE_FILTER, ['!', ['within', zones]]] as ExpressionSpecification : PLACE_FILTER);
  for (const id of ['trip-lines', 'trip-lines-planned']) if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', dim ? 0.3 : 1);
  if (map.getLayer('trip-dots')) {
    map.setPaintProperty('trip-dots', 'circle-opacity', dim ? 0.3 : 1);
    map.setPaintProperty('trip-dots', 'circle-stroke-opacity', dim ? 0.3 : 1);
  }
}

/** The regions of the visited countries, each saying whether it holds a step (regions.ts). */
export function showRegions(map: MapLibre, data: FeatureCollection): void {
  (map.getSource('regions') as GeoJSONSource | undefined)?.setData(data);
}

export function showCountries(map: MapLibre, data: FeatureCollection): void {
  (map.getSource('countries') as GeoJSONSource | undefined)?.setData(data);
}

/** Without tiles there is no water layer: the background becomes the sea and the bundled countries the land. */
export function showTilesDown(map: MapLibre, theme: Theme, down: boolean): void {
  const c = INK[theme];
  if (map.getLayer('background')) map.setPaintProperty('background', 'background-color', down ? c.water : c.land);
  for (const id of ['countries-land', 'countries-outline']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', down ? 'visible' : 'none');
}
