// The draw's camera path as a pure function of time: the globe zooms out and spins fast, slows down with weight,
// then the camera descends onto the drawn country. Driven by requestAnimationFrame with the real elapsed time
// (screens/Draw.tsx), so a slow device skips frames but never slows the story down.
import { fitBox, type Box } from './camera.ts';

/** Length of the whole run, in ms (the name comes in at the end). */
export const DRAW_MS = 7000;
/** The camera has zoomed out to the whole globe by then. */
export const ZOOM_OUT_END = 1300;
/** The descent onto the country, in ms. */
export const DESCENT_START = 3600;
export const DESCENT_END = 6600;
/** Closest the camera comes, for a micro-state: city scale. The bundled outlines are generalised (a few hundred
 *  metres off), so a street-level view would show the Vatican's outline beside the real one; at this scale a tiny
 *  country is a lit marker over its city, with the base map's own labels around it. */
export const DRAW_MAX_ZOOM = 9.5;
/** Closest the camera comes for anything bigger (an island like Viti Levu, Luxembourg): past this the simplified
 *  outline visibly cuts corners off the coast. */
export const REGION_MAX_ZOOM = 6.5;
/** A box under this many degrees each way is a micro-state (Vatican, Monaco, Tuvalu, Nauru, San Marino…). */
const MICRO_SPAN = 0.4;

export type Cam = { lng: number; lat: number; zoom: number };
export type SpinPlan = {
  from: Cam; to: Cam; spinZoom: number; turn: number;
  /** share of the turn done, every PROGRESS_STEP ms; null when the run starts at or above the spin zoom (spinEase alone) */
  progress: number[] | null;
};

// The spin's speed: a quick rise (smoothstep over the first RAMP of the run), then a long fall towards zero,
// ∝ (1 − u)^TAIL. Its integral, normalised, is the share of the turn done by u ∈ [0, 1].
const RAMP = 0.12;
const TAIL = 2.6;
const AREA_RAMP = RAMP / 2;
const AREA_TAIL = (1 - RAMP) / (TAIL + 1);

/** Share of the spin done at `u` ∈ [0, 1] of the run: starts and ends with zero speed, monotone, front-loaded. */
export function spinEase(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < RAMP) {
    const x = u / RAMP;
    return (RAMP * (x ** 3 - x ** 4 / 2)) / (AREA_RAMP + AREA_TAIL);
  }
  const x = (1 - u) / (1 - RAMP);
  return (AREA_RAMP + AREA_TAIL * (1 - x ** (TAIL + 1))) / (AREA_RAMP + AREA_TAIL);
}

/** A CSS-like cubic Bézier easing (P0 = 0,0 and P3 = 1,1), solved for x by bisection. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, s = x;
    for (let i = 0; i < 40; i++) {
      s = (lo + hi) / 2;
      if (at(x1, x2, s) < x) lo = s; else hi = s;
    }
    return at(y1, y2, s);
  };
}

/** Cubic ease-in-out on [0, 1], clamped. */
export const easeInOut = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
/** The descent: a gentle start (the spin is still easing off), most of the way in the middle, a long landing. */
const descent = cubicBezier(0.45, 0, 0.2, 1);
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

const PROGRESS_STEP = 10;
const zoomOutAt = (from: number, spinZoom: number, t: number) => from + (spinZoom - from) * easeInOut(t / ZOOM_OUT_END);

/**
 * Share of the turn done over time when the run starts zoomed in (a draw again from a city-scale result): while the
 * camera pulls out, the turn is slowed by the zoom still to lose, 2^-(zoom − spinZoom), so the ground never races
 * across the screen at street level and no city tiles are asked for; the rest of the run makes up for it.
 */
function zoomedProgress(fromZoom: number, spinZoom: number): number[] {
  const n = Math.round(DRAW_MS / PROGRESS_STEP);
  const done = [0];
  for (let i = 1; i <= n; i++) {
    const t0 = (i - 1) * PROGRESS_STEP;
    const t1 = i * PROGRESS_STEP;
    const z = t1 < ZOOM_OUT_END ? zoomOutAt(fromZoom, spinZoom, (t0 + t1) / 2) : spinZoom;
    done.push(done[i - 1] + (spinEase(t1 / DRAW_MS) - spinEase(t0 / DRAW_MS)) * Math.min(1, 2 ** -(z - spinZoom)));
  }
  const total = done[n];
  return done.map((d) => d / total);
}

function progressAt(p: SpinPlan, t: number): number {
  if (!p.progress) return spinEase(t / DRAW_MS);
  const x = t / PROGRESS_STEP;
  const i = Math.min(p.progress.length - 2, Math.floor(x));
  return p.progress[i] + (p.progress[i + 1] - p.progress[i]) * (x - i);
}

/**
 * The path from the camera now (`from`) to the country (`to`). The globe turns eastwards (as the idle turn does) by
 * at least one full turn plus the way to the country, under two turns. `spinZoom` is the whole-globe zoom, lowered
 * to `to.zoom` if the country itself needs the globe smaller than that.
 */
export function planSpin(from: Cam, to: Cam, spinZoom: number): SpinPlan {
  const d = ((((to.lng - from.lng) % 360) + 360) % 360);
  const turn = (d < 40 ? 720 : 360) + d;
  const sz = Math.min(spinZoom, to.zoom);
  return { from, to, spinZoom: sz, turn, progress: from.zoom > sz + 0.5 ? zoomedProgress(from.zoom, sz) : null };
}

/**
 * Where the camera is `t` ms into the run. `landing` (0 → 1) is how far the descent has gone, for the padding.
 *
 * During the descent the distance still to turn is divided by the zoom gained since its start: on screen the
 * country then slides steadily to the centre while the camera dives (never drifting out, never a second spin).
 */
export function spinAt(p: SpinPlan, tMs: number): Cam & { landing: number } {
  const t = Math.max(0, Math.min(DRAW_MS, tMs));
  const { from, to, spinZoom, turn } = p;
  let zoom: number;
  let landing = 0;
  if (t < DESCENT_START) zoom = zoomOutAt(from.zoom, spinZoom, t);
  else {
    landing = descent(clamp01((t - DESCENT_START) / (DESCENT_END - DESCENT_START)));
    zoom = spinZoom + (to.zoom - spinZoom) * landing;
  }
  // 1 until the descent, then smaller as the camera dives
  const scale = t < DESCENT_START ? 1 : 2 ** -(zoom - spinZoom);
  const left = turn * (1 - progressAt(p, t));
  const latLeft = (to.lat - from.lat) * (1 - easeInOut(t / DRAW_MS));
  if (t >= DRAW_MS) return { lng: wrap(to.lng), lat: to.lat, zoom: to.zoom, landing: 1 };
  return { lng: wrap(from.lng + turn - left * scale), lat: to.lat - latLeft * scale, zoom, landing };
}

/** Centre and zoom showing a country's box in a view of `w`×`h` px (padding already taken off). */
export function drawView(box: Box, w: number, h: number): { center: [number, number]; zoom: number } {
  const [[west, south], [east, north]] = box;
  const micro = east - west < MICRO_SPAN && north - south < MICRO_SPAN;
  return fitBox(box, w, h, micro ? DRAW_MAX_ZOOM : REGION_MAX_ZOOM);
}

/**
 * Below this zoom a country's box spans under 8 px on screen: its outline cannot be seen lighting up, so a lit
 * marker on its point stands in for it (globeLayers.ts), fading out over the next zoom level.
 */
export function markerUntilZoom(box: Box): number {
  const [[w, s], [e, n]] = box;
  const lat = (((s + n) / 2) * Math.PI) / 180;
  const span = Math.max((e - w) * Math.cos(lat), n - s, 1e-9);
  return Math.log2((8 * 360) / (512 * span));
}
