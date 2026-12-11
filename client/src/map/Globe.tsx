import { useEffect, useRef, useState, type ReactNode } from 'react';
import maplibregl, { type Map as MapLibre, type MapMouseEvent, type PaddingOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import { COUNTRIES_URL } from '../api.ts';
import { msgs, tr } from '../i18n.ts';
import type { Trip } from '../types.ts';
import { fitBox, tripBounds } from './camera.ts';
import { DOT_LAYERS, installLayers, LINE_LAYERS, showCountries, showTilesDown, showTrips, type Theme } from './globeLayers.ts';
import { mapStyle } from './style.ts';

const M = msgs(
  { tilesDown: 'Carte détaillée indisponible : seuls les pays et les voyages sont affichés.', map: 'Globe des voyages', close: 'Fermer' },
  { tilesDown: 'Detailed map unavailable: only countries and trips are shown.', map: 'Trips globe', close: 'Close' },
);

export type Focus = { tripId: number } | { lat: number; lng: number; zoom: number } | null;
export type Inset = Partial<PaddingOptions>;

type Props = {
  trips: Trip[];
  selectedId: number | null;
  theme: Theme;
  /** `null`: no tile server known (the config could not be read), countries and trips only. */
  tilesUrl: string | null;
  /** where the label fonts come from (default: OpenFreeMap's) */
  glyphsUrl?: string;
  onSelectTrip(id: number): void;
  onSelectStep(tripId: number, stepId: number): void;
  /** When set, the globe is in "placing" mode: a click reports the point instead of selecting. */
  onPick?(lat: number, lng: number): void;
  /** Where to fly. A new object flies again, even to the same place. */
  focus?: Focus;
  /** Room taken over the map by other panels (the phone's bottom sheet), kept clear when flying. */
  inset?: Inset;
  /** drawn over the map (e.g. the placing-mode hint) */
  children?: ReactNode;
};

const SPIN_DEG_PER_S = 3;
const SPIN_BELOW_ZOOM = 3;
const HIT_PX = 6;
/** Tile failures in a row (with no tile loading in between) before the detailed map is declared down. */
const TILE_FAILURES = 3;
const TILE_RETRY_MS = 20_000;
const STEP_ZOOM = 6;
const FIT_MARGIN = 56;
const FIT_MAX_ZOOM = 7;

// The bundled outlines are the same for every globe and every theme: fetched once.
let countries: Promise<FeatureCollection> | null = null;
const loadCountries = () => (countries ??= fetch(COUNTRIES_URL, { credentials: 'same-origin' }).then((r) => {
  if (!r.ok) throw new Error(`countries ${r.status}`);
  return r.json();
}).catch((e) => { countries = null; throw e; }));

/** The zoom at which the whole globe fits in a box of this size (its diameter about 86 % of the short side). */
const worldZoom = (w: number, h: number) => Math.max(0, Math.log2((0.86 * Math.min(w, h) * Math.PI) / 512));

const pad = (inset: Inset | undefined, extra: number): Required<PaddingOptions> => ({
  top: (inset?.top ?? 0) + extra, right: (inset?.right ?? 0) + extra, bottom: (inset?.bottom ?? 0) + extra, left: (inset?.left ?? 0) + extra,
});

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Everyone's trips on a MapLibre globe. Keeps its camera across theme switches. */
export function Globe({ trips, selectedId, theme, tilesUrl, glyphsUrl, onSelectTrip, onSelectStep, onPick, focus = null, inset, children }: Props) {
  const t = tr(M);
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [ready, setReady] = useState(false);
  const [tilesDown, setTilesDown] = useState(tilesUrl === null);
  const [noticeClosed, setNoticeClosed] = useState(false);
  const spinning = useRef(!reducedMotion());
  // Latest props, read by the map's own event handlers.
  const live = useRef({ trips, selectedId, theme, tilesDown, onSelectTrip, onSelectStep, onPick, countries: null as FeatureCollection | null });
  live.current = { ...live.current, trips, selectedId, theme, tilesDown, onSelectTrip, onSelectStep, onPick };

  // Create the map once.
  useEffect(() => {
    const el = box.current!;
    const map = new maplibregl.Map({
      container: el,
      style: mapStyle(live.current.theme, tilesUrl, glyphsUrl),
      center: [10, 28],
      zoom: worldZoom(el.clientWidth, el.clientHeight - (inset?.bottom ?? 0)),
      attributionControl: { compact: true },
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    map.touchZoomRotate.disableRotation();
    mapRef.current = map;

    const install = () => {
      const l = live.current;
      installLayers(map, l.theme);
      showTrips(map, l.trips, l.selectedId);
      showTilesDown(map, l.theme, l.tilesDown);
      if (l.countries) showCountries(map, l.countries);
      setReady(true);
    };
    map.on('style.load', install);
    loadCountries().then((data) => {
      live.current.countries = data;
      if (map.getSource('countries')) showCountries(map, data);
    }).catch(() => { /* the globe still works without the outlines */ });

    // The detailed map is down when its TileJSON fails (an error without a tile: the source cannot load at all)
    // or when several tiles fail in a row; any tile that loads brings it back. A 404 tile is no error in MapLibre.
    let failures = 0;
    map.on('error', (e) => {
      const { sourceId, tile } = e as { sourceId?: string; tile?: unknown };
      if (sourceId === 'openmaptiles') { if (!tile || ++failures >= TILE_FAILURES) setTilesDown(true); }
      else if (!/glyphs|fonts|\.pbf/.test(String(e.error?.message))) console.warn(e.error);
    });
    map.on('sourcedata', (e) => {
      if (e.sourceId === 'openmaptiles' && e.tile) { failures = 0; setTilesDown(false); }
    });

    // What is under the pointer: a step first (dots are small), then a route.
    const hit = (e: MapMouseEvent) => {
      const { x, y } = e.point;
      const area: [[number, number], [number, number]] = [[x - HIT_PX, y - HIT_PX], [x + HIT_PX, y + HIT_PX]];
      const layers = (ids: string[]) => ids.filter((id) => map.getLayer(id));
      return map.queryRenderedFeatures(area, { layers: layers(DOT_LAYERS) })[0] ?? map.queryRenderedFeatures(area, { layers: layers(LINE_LAYERS) })[0];
    };
    map.on('click', (e) => {
      const l = live.current;
      if (l.onPick) { l.onPick(e.lngLat.lat, e.lngLat.lng); return; }
      const f = hit(e);
      if (!f) return;
      const p = f.properties as { tripId: number; stepId?: number };
      if (p.stepId !== undefined) l.onSelectStep(p.tripId, p.stepId);
      else l.onSelectTrip(p.tripId);
    });
    map.on('mousemove', (e) => {
      if (live.current.onPick) return;
      map.getCanvas().style.cursor = hit(e) ? 'pointer' : '';
    });

    // Slow turn at world zoom until the first interaction.
    let frame = 0;
    let last = 0;
    const spin = (now: number) => {
      if (!spinning.current) return;
      if (last && map.getZoom() < SPIN_BELOW_ZOOM && !map.isMoving()) {
        const c = map.getCenter();
        map.setCenter([c.lng + (SPIN_DEG_PER_S * Math.min(now - last, 100)) / 1000, c.lat]);
      }
      last = now;
      frame = requestAnimationFrame(spin);
    };
    const stop = () => { spinning.current = false; cancelAnimationFrame(frame); };
    for (const ev of ['mousedown', 'touchstart', 'wheel', 'dragstart'] as const) map.on(ev, stop);
    map.once('load', () => {
      if (spinning.current) frame = requestAnimationFrame(spin);
      // MapLibre opens the compact credits at first; on a phone they would cover the globe, the (i) button stays.
      if (el.clientWidth < 640) el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    });
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    motion.addEventListener('change', stop);

    return () => { stop(); motion.removeEventListener('change', stop); map.remove(); mapRef.current = null; };
    // The map lives as long as the component; later prop changes are applied by the effects below.
  }, []);

  // Theme switch: a new style drops our layers; `style.load` puts them back. The camera is not in the style, so it stays.
  const shownTheme = useRef(theme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || shownTheme.current === theme) return;
    shownTheme.current = theme;
    map.setStyle(mapStyle(theme, tilesUrl, glyphsUrl), { diff: false });
  }, [theme, tilesUrl, glyphsUrl]);

  useEffect(() => { if (ready && mapRef.current) showTrips(mapRef.current, trips, selectedId); }, [ready, trips, selectedId]);
  useEffect(() => { if (ready && mapRef.current) showTilesDown(mapRef.current, theme, tilesDown); }, [ready, theme, tilesDown]);
  const picking = !!onPick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = picking ? 'crosshair' : '';
    // A camera still flying swallows the first tap on touch screens: placing starts from a still globe.
    if (picking) { spinning.current = false; map.stop(); }
  }, [picking]);
  // The phone's sheet comes and goes with the 760 px breakpoint: keep the camera's padding in step.
  useEffect(() => { mapRef.current?.setPadding(pad(inset, 0)); }, [inset]);
  useEffect(() => { if (!tilesDown) setNoticeClosed(false); }, [tilesDown]);
  // While the detailed map is down, ask for its tiles again now and then: one that loads clears the flag
  // (MapLibre does not retry failed tiles by itself until the view needs new ones).
  useEffect(() => {
    const map = mapRef.current;
    if (!tilesDown || !map || tilesUrl === null) return;
    const id = setInterval(() => { try { if (map.getSource('openmaptiles')) map.refreshTiles('openmaptiles'); } catch { /* not loaded yet */ } }, TILE_RETRY_MS);
    return () => clearInterval(id);
  }, [tilesDown, tilesUrl]);

  // Fly to the focus once the map and the trip are there.
  const flown = useRef<Focus>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !focus || flown.current === focus) return;
    let target: { center: [number, number]; zoom: number } | null = null;
    if ('tripId' in focus) {
      const trip = trips.find((x) => x.id === focus.tripId);
      if (!trip) return; // not loaded yet: try again when the trips arrive
      const b = tripBounds(trip.steps);
      if (b && b[0][0] === b[1][0] && b[0][1] === b[1][1]) target = { center: b[0], zoom: STEP_ZOOM };
      else if (b) {
        const p = pad(inset, FIT_MARGIN);
        const { clientWidth: w, clientHeight: h } = map.getContainer();
        target = fitBox(b, Math.max(80, w - p.left - p.right), Math.max(80, h - p.top - p.bottom), FIT_MAX_ZOOM);
      }
    } else target = { center: [focus.lng, focus.lat], zoom: focus.zoom };
    flown.current = focus;
    if (!target) return;
    spinning.current = false;
    map.flyTo({ ...target, padding: pad(inset, 0), duration: 1600, curve: 1.5 });
  }, [ready, focus, trips, inset]);

  return (
    <div className="globe">
      <div ref={box} className="globe-map" role="region" aria-label={t.map} />
      {children}
      {tilesDown && !noticeClosed && (
        <p className="globe-notice" role="status">
          {t.tilesDown}
          <button type="button" className="globe-notice-close" aria-label={t.close} onClick={() => setNoticeClosed(true)}>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </p>
      )}
    </div>
  );
}
