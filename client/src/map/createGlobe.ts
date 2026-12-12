// The MapLibre map behind every globe screen, created once per session (see Stage.tsx), with its own
// listeners: clicks, the pointer, the detailed map going down and back, and the slow idle turn.
import { Map as MapLibre, setWorkerUrl, type MapMouseEvent, type PaddingOptions, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Trip } from '../types.ts';
import { DOT_LAYERS, installLayers, LINE_LAYERS, PIN_LAYERS, type Theme } from './globeLayers.ts';
import { globeHandlers } from './globeView.ts';
import { mapStyle } from './style.ts';

export type Inset = Partial<PaddingOptions>;

const SPIN_DEG_PER_S = 3;
const SPIN_BELOW_ZOOM = 3;
const HIT_PX = 6;
/** Tile failures in a row (with no tile loading in between) before the detailed map is declared down. */
const TILE_FAILURES = 3;
/** Longest wait for the trips to be drawn before the globe is shown anyway. */
const DRAWN_MAX_MS = 800;
export const WORLD_CENTER: [number, number] = [10, 28];

/** The zoom at which the whole globe fits in a box of this size (its diameter about 86 % of the short side). */
export const worldZoom = (w: number, h: number) => Math.max(0, Math.log2((0.86 * Math.min(w, h) * Math.PI) / 512));

export const pad = (inset: Inset | undefined, extra: number): Required<PaddingOptions> => ({
  top: (inset?.top ?? 0) + extra, right: (inset?.right ?? 0) + extra, bottom: (inset?.bottom ?? 0) + extra, left: (inset?.left ?? 0) + extra,
});

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Options = {
  /** the theme now (read again when a new style loads) */
  theme(): Theme;
  tilesUrl: string | null;
  glyphsUrl?: string;
  inset?: Inset;
  /** called after every `style.load`, once Globrr's layers are in (fill them there) */
  onStyle(): void;
  onTilesDown(down: boolean): void;
  /** whether a click places a step instead of selecting */
  picking(): boolean;
};

export type GlobeMap = {
  map: MapLibre;
  /** Hidden: no idle turn, no animation. Shown again: the turn resumes if it had not been stopped. */
  setActive(active: boolean): void;
  /** Stops the idle turn for good (the member took the globe in hand, or the camera flew somewhere). */
  stopSpin(): void;
  /**
   * Asks the detailed map again. Failed tiles are asked again. A TileJSON that failed is probed first
   * (`tilesUrl`); only once it answers is the style loaded anew (`style()`), which brings the source back
   * (MapLibre never asks for it twice) at the cost of redrawing every layer once.
   */
  retryTiles(tilesUrl: string, style: () => StyleSpecification): Promise<void>;
  /** Calls `done` once a frame has been drawn with Globrr's trip sources up to date (or after a delay). */
  whenDrawn(done: () => void): () => void;
  destroy(): void;
};

// MapLibre 6 looks for its worker next to its own file; once bundled it is an asset with a hashed name.
setWorkerUrl(workerUrl);

export function createGlobe(el: HTMLElement, o: Options): GlobeMap {
  const map = new MapLibre({
    container: el,
    style: mapStyle(o.theme(), o.tilesUrl, o.glyphsUrl),
    center: WORLD_CENTER,
    zoom: worldZoom(el.clientWidth, el.clientHeight - (o.inset?.bottom ?? 0)),
    attributionControl: { compact: true },
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
  });
  map.touchZoomRotate.disableRotation();
  map.on('style.load', () => { installLayers(map, o.theme()); o.onStyle(); });

  // The detailed map is down when its TileJSON fails (an error without a tile: the source cannot load at all)
  // or when several tiles fail in a row; any tile that loads brings it back. A 404 tile is no error in MapLibre.
  let failures = 0;
  let tileJsonFailed = false;
  map.on('error', (e) => {
    const { sourceId, tile } = e as { sourceId?: string; tile?: unknown };
    if (sourceId === 'openmaptiles') {
      if (!tile) tileJsonFailed = true;
      if (!tile || ++failures >= TILE_FAILURES) o.onTilesDown(true);
    }
    else if (!/glyphs|fonts|\.pbf/.test(String(e.error?.message))) console.warn(e.error);
  });
  map.on('sourcedata', (e) => {
    if (e.sourceId === 'openmaptiles' && e.tile) { failures = 0; o.onTilesDown(false); }
  });

  // What is under the pointer: a step first (dots are small), then a route.
  const hit = (e: MapMouseEvent) => {
    const { x, y } = e.point;
    const area: [[number, number], [number, number]] = [[x - HIT_PX, y - HIT_PX], [x + HIT_PX, y + HIT_PX]];
    const layers = (ids: string[]) => ids.filter((id) => map.getLayer(id));
    return map.queryRenderedFeatures(area, { layers: layers(PIN_LAYERS) })[0]
      ?? map.queryRenderedFeatures(area, { layers: layers(DOT_LAYERS) })[0] ?? map.queryRenderedFeatures(area, { layers: layers(LINE_LAYERS) })[0];
  };
  map.on('click', (e) => {
    const h = globeHandlers.current;
    if (!h) return;
    if (o.picking()) { h.onPick?.(e.lngLat.lat, e.lngLat.lng); return; }
    const f = hit(e);
    if (!f) return;
    const p = f.properties as { tripId: number; stepId?: number; pin?: number };
    if (p.pin !== undefined) h.onSelectPin?.(p.pin);
    else if (p.stepId !== undefined) h.onSelectStep(p.tripId, p.stepId);
    else h.onSelectTrip(p.tripId);
  });
  map.on('mousemove', (e) => {
    if (o.picking()) return;
    map.getCanvas().style.cursor = hit(e) ? 'pointer' : '';
  });

  // Slow turn at world zoom until the first interaction, only while the globe is on screen.
  let spinning = !reducedMotion();
  let active = true;
  let loaded = false;
  let frame = 0;
  let last = 0;
  const spin = (now: number) => {
    if (!spinning || !active) { frame = 0; return; }
    if (last && map.getZoom() < SPIN_BELOW_ZOOM && !map.isMoving()) {
      const c = map.getCenter();
      map.setCenter([c.lng + (SPIN_DEG_PER_S * Math.min(now - last, 100)) / 1000, c.lat]);
    }
    last = now;
    frame = requestAnimationFrame(spin);
  };
  const startSpin = () => { if (spinning && active && loaded && !frame) { last = 0; frame = requestAnimationFrame(spin); } };
  const pause = () => { cancelAnimationFrame(frame); frame = 0; };
  const stopSpin = () => { spinning = false; pause(); };
  for (const ev of ['mousedown', 'touchstart', 'wheel', 'dragstart'] as const) map.on(ev, stopSpin);
  map.once('load', () => {
    loaded = true;
    startSpin();
    // MapLibre opens the compact credits at first; on a phone they would cover the globe, the (i) button stays.
    if (el.clientWidth < 640) el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  });
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  motion.addEventListener('change', stopSpin);

  return {
    map,
    setActive(on) {
      active = on;
      if (on) startSpin();
      else { pause(); map.stop(); }
    },
    stopSpin,
    async retryTiles(tilesUrl, style) {
      if (tileJsonFailed) {
        const ok = await fetch(tilesUrl).then((r) => r.ok, () => false);
        if (!ok || !tileJsonFailed) return;
        tileJsonFailed = false;
        failures = 0;
        map.setStyle(style(), { diff: false });
        return;
      }
      try { if (map.getSource('openmaptiles')) map.refreshTiles('openmaptiles'); } catch { /* not loaded yet: next time */ }
    },
    whenDrawn(done) {
      let over = false;
      const loaded = () => {
        try { return map.isSourceLoaded('trip-lines') && map.isSourceLoaded('trip-points'); } catch { return true; }
      };
      const finish = () => { if (over) return; over = true; map.off('render', check); clearTimeout(timer); done(); };
      // GeoJSON data goes through a worker: the first frames after `setData` may still draw the old data.
      const check = () => { if (loaded()) finish(); };
      const timer = setTimeout(finish, DRAWN_MAX_MS);
      map.on('render', check);
      map.triggerRepaint();
      return () => { over = true; map.off('render', check); clearTimeout(timer); };
    },
    destroy() { stopSpin(); motion.removeEventListener('change', stopSpin); map.remove(); },
  };
}

/** The trips of the globe, for `fitAll`: every step of every trip. */
export const allSteps = (trips: Trip[]) => trips.flatMap((t) => t.steps);
