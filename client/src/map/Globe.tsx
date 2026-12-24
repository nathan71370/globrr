import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { Map as MapLibre } from 'maplibre-gl';
import { msgs, useLang, useT } from '../i18n.ts';
import { nameOf, useCountryList } from '../countries.ts';
import { regionCountText, regionOfPoint, regionStore, regionsToGeoJSON, visitedRegions } from '../regions.ts';
import { appStore, useApp, type Owner } from '../store.ts';
import { countryTints } from './layers.ts';
import type { Trip } from '../types.ts';
import { fitBox, tripBounds } from './camera.ts';
import { createCameraMemory, planCamera, type CameraPlan } from './cameraMemory.ts';
import { allSteps, createGlobe, pad, WORLD_CENTER, worldZoom, type GlobeMap, type Inset } from './createGlobe.ts';
import { applyTheme, REGIONS_ZOOM, showCountries, showRegions, showHighlight, showPins, showQuiet, showTilesDown, showTrips, showWished, type Theme } from './globeLayers.ts';
import { globeCamera, globeView, type CameraLease, type Focus, type GlobeViewState } from './globeView.ts';
import { mapStyle } from './style.ts';

const M = msgs(
  { tilesDown: 'Carte détaillée indisponible : seuls les pays et les voyages sont affichés.', map: 'Globe des voyages', close: 'Fermer' },
  { tilesDown: 'Detailed map unavailable: only countries and trips are shown.', map: 'Trips globe', close: 'Close' },
);

type Props = {
  /** on screen; hidden, the globe does no work at all (changes wait until it is shown again) */
  active: boolean;
  owner: Owner;
  /** `null`: the owner's trips are not loaded yet */
  trips: Trip[] | null;
  selectedId: number | null;
  /** the steps alone, without the lines joining them */
  stepsOnly: boolean;
  focus: Focus;
  picking: boolean;
  theme: Theme;
  /** `null`: no tile server known (the config could not be read), countries and trips only. */
  tilesUrl: string | null;
  /** where the label fonts come from (default: OpenFreeMap's) */
  glyphsUrl?: string;
  /** Room taken over the map by other panels (the phone's bottom sheet), kept clear when flying. */
  inset?: Inset;
} & Pick<GlobeViewState, 'wished' | 'quiet' | 'highlight' | 'directed' | 'pins' | 'pinSelected'>;

const TILE_RETRY_MS = 20_000;
const TILE_RETRY_MAX_MS = 5 * 60_000;
const STEP_ZOOM = 6;
const FIT_MARGIN = 56;
const FIT_MAX_ZOOM = 7;
const NO_TRIPS: Trip[] = [];
/** The regions of the visited countries are asked for once the globe is zoomed in this far (a little before they show). */
const REGIONS_LOAD_ZOOM = 2;
const FLIGHT = { duration: 1600, curve: 1.5 };

/** Centre and zoom framing these points (a single point: a fixed zoom), `null` without points. */
function frame(map: MapLibre, points: { lat: number; lng: number }[], inset: Inset | undefined) {
  const b = tripBounds(points);
  if (!b) return null;
  if (b[0][0] === b[1][0] && b[0][1] === b[1][1]) return { center: b[0], zoom: STEP_ZOOM };
  const p = pad(inset, FIT_MARGIN);
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  return fitBox(b, Math.max(80, w - p.left - p.right), Math.max(80, h - p.top - p.bottom), FIT_MAX_ZOOM);
}

/**
 * The trips on a MapLibre globe. Mounted once for the whole session (by Stage): the camera, the style and the
 * loaded tiles stay across screens, members, languages and themes.
 */
export function Globe({ active, owner, trips, selectedId, stepsOnly, focus, picking, theme, tilesUrl, glyphsUrl, inset, wished, quiet, highlight, directed, pins, pinSelected }: Props) {
  const t = useT(M);
  const box = useRef<HTMLDivElement>(null);
  const globe = useRef<GlobeMap | null>(null);
  const [ready, setReady] = useState(false);
  const [tilesDown, setTilesDown] = useState(tilesUrl === null);
  const [noticeClosed, setNoticeClosed] = useState(false);
  /** the canvas still shows someone else's trips (or the old theme): kept transparent until redrawn */
  const [stale, setStale] = useState(false);
  /** whose trips the map holds */
  const drawnOwner = useRef<Owner | undefined>(undefined);
  const wasActive = useRef(active);
  const countries = useApp((s) => s.countries);
  const shown = trips ?? NO_TRIPS;
  // Regions visited: the regions of the countries of these trips, loaded once the globe is zoomed in, those holding
  // a step hatched instead of the whole country, and the count for the country in the middle of the view.
  const lang = useLang();
  const { byCode } = useCountryList();
  const regionsBy = useStore(regionStore.store, (s) => s.by);
  const [near, setNear] = useState(false);
  const [centre, setCentre] = useState<{ lng: number; lat: number } | null>(null);
  const visitedCodes = useMemo(() => countryTints(shown).visited, [shown]);
  const regions = useMemo(() => {
    // only the countries of the globe on screen (another member's regions stay loaded, but are not drawn here)
    const by = Object.fromEntries(visitedCodes.filter((c) => regionsBy[c]?.length).map((c) => [c, regionsBy[c]]));
    const { ids, counts } = visitedRegions(shown, by);
    return { by, counts, codes: Object.keys(by), data: regionsToGeoJSON(by, ids) };
  }, [shown, visitedCodes, regionsBy]);
  const centreCountry = useMemo(() => (centre ? regionOfPoint(regions.by, centre.lng, centre.lat)?.properties.country ?? null : null), [centre, regions]);
  const regionCount = centreCountry ? regions.counts[centreCountry] : undefined;
  // Latest props, read by the map's own listeners.
  const live = useRef({ shown, selectedId, stepsOnly, theme, tilesDown, picking, countries, wished, quiet, highlight, inset, pins, pinSelected, regions });
  live.current = { shown, selectedId, stepsOnly, theme, tilesDown, picking, countries, wished, quiet, highlight, inset, pins, pinSelected, regions };
  /** what the map is drawn with (it lags behind the props while hidden) */
  const drawn = useRef({ theme, tilesUrl, glyphsUrl });

  // Create the map once.
  useEffect(() => {
    const g = createGlobe(box.current!, {
      theme: () => live.current.theme,
      tilesUrl, glyphsUrl, inset,
      onStyle: () => {
        const l = live.current;
        showTrips(g.map, l.shown, l.selectedId, l.regions.codes, l.stepsOnly);
        showRegions(g.map, l.regions.data);
        showTilesDown(g.map, l.theme, l.tilesDown);
        if (l.countries) showCountries(g.map, l.countries);
        showWished(g.map, l.wished, countryTints(l.shown).visited);
        showQuiet(g.map, l.quiet);
        showHighlight(g.map, l.theme, l.highlight);
        showPins(g.map, l.pins, l.pinSelected);
        setReady(true);
      },
      onTilesDown: setTilesDown,
      picking: () => live.current.picking,
    });
    globe.current = g;
    // How close the globe is looked at, and where: what the regions (and their count) go by.
    const look = () => {
      const zoom = g.map.getZoom();
      setNear(zoom >= REGIONS_LOAD_ZOOM);
      const c = g.map.getCenter();
      setCentre((was) => (zoom < REGIONS_ZOOM - 0.5 ? null : was && was.lng === c.lng && was.lat === c.lat ? was : { lng: c.lng, lat: c.lat }));
    };
    g.map.on('moveend', look);
    // the browser checks drive this one map (dev builds only)
    if (import.meta.env.DEV) (window as unknown as { __globrrMap?: MapLibre }).__globrrMap = g.map;
    return () => { g.destroy(); globe.current = null; };
    // The map lives as long as the component; later prop changes are applied by the effects below.
  }, []);

  useEffect(() => { globe.current?.setActive(active); }, [active]);
  useEffect(() => { if (active) void appStore.getState().loadCountries(); }, [active]);
  useEffect(() => { if (ready && countries && globe.current) showCountries(globe.current.map, countries); }, [ready, countries]);

  // Theme switch: repainted in place, sources and tiles kept. A tile server known only now (the config failed
  // at first) needs a new style instead; `style.load` then puts Globrr's layers back.
  useEffect(() => {
    const map = globe.current?.map;
    if (!map || !ready || !active) return;
    const d = drawn.current;
    if (d.tilesUrl !== tilesUrl || d.glyphsUrl !== glyphsUrl) {
      drawn.current = { theme, tilesUrl, glyphsUrl };
      setTilesDown(tilesUrl === null);
      map.setStyle(mapStyle(theme, tilesUrl, glyphsUrl), { diff: false });
    } else if (d.theme !== theme) {
      drawn.current = { ...d, theme };
      applyTheme(map, theme, mapStyle(theme, tilesUrl, glyphsUrl));
      showTilesDown(map, theme, live.current.tilesDown);
      // the drawn country's opacities went back to their spec values
      showHighlight(map, theme, live.current.highlight);
    }
  }, [ready, active, theme, tilesUrl, glyphsUrl]);

  // Before the first paint of a globe shown again: if the canvas holds another owner's trips (or the theme
  // changed meanwhile), hide it until the new ones are drawn, rather than flash the old frame.
  useLayoutEffect(() => {
    const shownAgain = active && !wasActive.current;
    wasActive.current = active;
    if (!ready || !active || drawnOwner.current === undefined) return;
    if (drawnOwner.current !== owner || (shownAgain && drawn.current.theme !== theme)) setStale(true);
  }, [ready, active, owner, theme]);

  useEffect(() => {
    const g = globe.current;
    if (!ready || !active || !g) return;
    showTrips(g.map, shown, selectedId, regions.codes, stepsOnly);
    showRegions(g.map, regions.data);
    drawnOwner.current = owner;
  }, [ready, active, owner, shown, selectedId, stepsOnly, regions]);
  useEffect(() => { if (active && near && visitedCodes.length) void regionStore.load(visitedCodes); }, [active, near, visitedCodes]);
  useEffect(() => {
    const g = globe.current;
    if (!stale || !g) return;
    return g.whenDrawn(() => setStale(false));
  }, [stale, owner, shown]);
  useEffect(() => { if (ready && active && globe.current) showWished(globe.current.map, wished, countryTints(shown).visited); }, [ready, active, wished, shown]);
  useEffect(() => { if (ready && globe.current) showQuiet(globe.current.map, quiet); }, [ready, quiet]);
  useEffect(() => { if (ready && globe.current) showHighlight(globe.current.map, drawn.current.theme, highlight); }, [ready, highlight]);
  useEffect(() => { if (ready && globe.current) showPins(globe.current.map, pins, pinSelected); }, [ready, pins, pinSelected]);

  // A screen may take the camera for an animation of its own (the draw): input off, idle turn stopped, the globe's
  // own flights paused (`directed`) until it gives it back.
  useEffect(() => {
    const g = globe.current;
    if (!ready || !g) return;
    let held: CameraLease | null = null;
    globeCamera.take = () => {
      if (held) return null;
      const { map } = g;
      g.stopSpin();
      map.stop();
      const handlers = [map.scrollZoom, map.boxZoom, map.dragPan, map.dragRotate, map.keyboard, map.doubleClickZoom, map.touchZoomRotate];
      const were = handlers.map((h) => h.isEnabled());
      const input = (on: boolean) => handlers.forEach((h, i) => { if (on && were[i]) h.enable(); else h.disable(); });
      input(false);
      globeView.setState({ directed: true });
      const inset = pad(live.current.inset, 0);
      const lease: CameraLease = {
        map, inset,
        start: { center: map.getCenter().toArray() as [number, number], zoom: map.getZoom() },
        release(o) {
          if (held !== lease) return;
          held = null;
          map.stop();
          input(true);
          const back = pad(live.current.inset, 0);
          if (o?.restore === 'jump') map.jumpTo({ ...lease.start, padding: back });
          else map.setPadding(back);
          globeView.setState({ directed: false });
        },
        input(on) {
          if (held !== lease) return;
          if (!on) map.stop(); // a drag's inertia would fight the run
          input(on);
        },
      };
      held = lease;
      return lease;
    };
    return () => { held?.release(); globeCamera.take = null; };
  }, [ready]);
  useEffect(() => { if (ready && active && globe.current) showTilesDown(globe.current.map, drawn.current.theme, tilesDown); }, [ready, active, theme, tilesDown]);
  useEffect(() => {
    const g = globe.current;
    if (!g) return;
    g.map.getCanvas().style.cursor = picking ? 'crosshair' : '';
    // A camera still flying swallows the first tap on touch screens: placing starts from a still globe.
    if (picking) { g.stopSpin(); g.map.stop(); }
  }, [picking]);
  // The phone's sheet comes and goes with the 760 px breakpoint: keep the camera's padding in step.
  useEffect(() => { if (!directed) globe.current?.map.setPadding(pad(inset, 0)); }, [inset, directed]);
  useEffect(() => { if (!tilesDown) setNoticeClosed(false); }, [tilesDown]);
  // While the detailed map is down (and on screen), ask for it again now and then: a tile that loads clears the
  // flag (MapLibre does not retry by itself; the map is never rebuilt, so this is the only way back).
  // Waits double after each try (20 s, 40 s… up to 5 min).
  useEffect(() => {
    const g = globe.current;
    if (!tilesDown || !active || !g || tilesUrl === null) return;
    let delay = TILE_RETRY_MS;
    let on = true;
    let timer = 0;
    const tick = async () => {
      await g.retryTiles(tilesUrl, () => mapStyle(drawn.current.theme, tilesUrl, glyphsUrl));
      if (!on) return;
      delay = Math.min(delay * 2, TILE_RETRY_MAX_MS);
      timer = window.setTimeout(tick, delay);
    };
    timer = window.setTimeout(tick, delay);
    return () => { on = false; clearTimeout(timer); };
  }, [tilesDown, active, tilesUrl, glyphsUrl]);

  // Another owner's globe: remember the camera of the one left, then go where it makes sense (cameraMemory.ts).
  const memory = useRef(createCameraMemory());
  const shownOwner = useRef<Owner | undefined>(undefined);
  const plan = useRef<CameraPlan | null>(null);
  const flown = useRef<Focus>(null);
  useEffect(() => {
    const g = globe.current;
    if (!g || !ready || !active || directed) return;
    const { map } = g;
    if (shownOwner.current !== owner) {
      if (shownOwner.current !== undefined) memory.current.remember(shownOwner.current, { center: map.getCenter().toArray() as [number, number], zoom: map.getZoom() });
      plan.current = planCamera(shownOwner.current, owner, memory.current, { focused: focus !== null && flown.current !== focus });
      shownOwner.current = owner;
    }
    const p = plan.current;
    if (!p) return;
    let target: { center: [number, number]; zoom: number } | null = null;
    if (p.kind === 'fitAll') {
      if (!trips) return; // not loaded yet: again when they arrive
      target = frame(map, allSteps(trips), inset);
      g.stopSpin();
    } else if (p.kind === 'restore') target = p.camera;
    else if (p.kind === 'world') {
      const el = map.getContainer();
      target = { center: WORLD_CENTER, zoom: worldZoom(el.clientWidth, el.clientHeight - (inset?.bottom ?? 0)) };
    }
    plan.current = null;
    if (target) map.flyTo({ ...target, padding: pad(inset, 0), ...FLIGHT });
  }, [ready, active, owner, trips, focus, inset, directed]);

  // Fly to the focus once the map and the trip are there.
  useEffect(() => {
    const g = globe.current;
    if (!g || !ready || !active || directed || !focus || flown.current === focus) return;
    let target: { center: [number, number]; zoom: number } | null = null;
    if ('tripId' in focus) {
      const trip = trips?.find((x) => x.id === focus.tripId);
      if (!trip) return; // not loaded yet: try again when the trips arrive
      target = frame(g.map, trip.steps, inset);
    } else if ('fit' in focus) {
      // places all over the world: the whole globe, never smaller
      const el = g.map.getContainer();
      const f = frame(g.map, focus.fit, inset);
      target = f && { ...f, zoom: Math.max(f.zoom, worldZoom(el.clientWidth, el.clientHeight - (inset?.bottom ?? 0))) };
    }
    else target = { center: [focus.lng, focus.lat], zoom: focus.zoom };
    flown.current = focus;
    if (!target) return;
    g.stopSpin();
    g.map.flyTo({ ...target, padding: pad(inset, 0), ...FLIGHT });
  }, [ready, active, focus, trips, inset, directed]);

  return (
    <div className="globe">
      <div ref={box} className="globe-map" role="region" aria-label={t.map} data-stale={stale || undefined} />
      {regionCount && centreCountry && !quiet && !picking && (
        <p className="globe-regions" role="status">
          <b>{byCode.get(centreCountry) ? nameOf(byCode.get(centreCountry)!, lang) : centreCountry}</b>
          <span>{regionCountText(regionCount, lang)}</span>
        </p>
      )}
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
