// Plays the draw on the session's one map, through a camera lease (globeView.ts): every frame puts the camera where
// `spinAt` says for the real time elapsed. Skipping jumps to the end; cancelling stops without a word.
import type { PaddingOptions } from 'maplibre-gl';
import type { Box } from './camera.ts';
import type { CameraLease } from './globeView.ts';
import { worldZoom } from './createGlobe.ts';
import { DRAW_MS, drawView, easeInOut, planSpin, spinAt, ZOOM_OUT_END } from './spin.ts';

/** When the country's outline starts to light up, and when its name comes in (ms into the run). */
export const LIGHT_AT = 5200;
export const REVEAL_AT = 6000;
/** With reduced motion: the cross-fade's half (the screen fades out, the camera jumps, it fades back in). */
export const VEIL_MS = 280;
/** Room kept around the country when landing, in px. */
const MARGIN = 36;
/** How much smaller than the whole-globe view the spinning globe is (zoom levels). */
const SPIN_SHRINK = 0.35;

export type Pad = Required<PaddingOptions>;
export type DrawRun = { skip(): void; cancel(): void };
export type DrawSteps = { onLight(): void; onReveal(): void; onDone(): void };

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpPad = (a: Pad, b: Pad, k: number): Pad => ({ top: lerp(a.top, b.top, k), right: lerp(a.right, b.right, k), bottom: lerp(a.bottom, b.bottom, k), left: lerp(a.left, b.left, k) });

export type View = { width: number; height: number };

/** The camera that frames `box` in a map of `view` size with `land` padding kept clear. */
export function landing(view: View, box: Box, land: Pad): { center: [number, number]; zoom: number } {
  const w = Math.max(80, view.width - land.left - land.right - 2 * MARGIN);
  const h = Math.max(80, view.height - land.top - land.bottom - 2 * MARGIN);
  return drawView(box, w, h);
}

/**
 * Runs the draw from wherever the camera is to `box`. `view`: the map's size. `land`: the padding to land with (room
 * for the name and the buttons). `reduced`: no motion, a cross-fade (the screen draws the veil; the camera jumps under it).
 * `holdAt`: for still frames in the browser checks (dev builds only).
 */
export function runDraw(lease: CameraLease, view: View, box: Box, land: Pad, reduced: boolean, steps: DrawSteps, holdAt: number | null = null): DrawRun {
  const { map } = lease;
  const to = landing(view, box, land);
  const startPad = map.getPadding() as Pad;
  // The padding the screen had (a card on the left) goes while the globe zooms out: it spins in the middle.
  const spinPad: Pad = { top: 0, right: 0, bottom: startPad.bottom, left: 0 };
  const spinZoom = worldZoom(view.width, view.height - spinPad.bottom) - SPIN_SHRINK;
  const c = map.getCenter();
  const plan = planSpin({ lng: c.lng, lat: c.lat, zoom: map.getZoom() }, { lng: to.center[0], lat: to.center[1], zoom: to.zoom }, spinZoom);
  let frame = 0;
  let timer = 0;
  let over = false;
  let lit = false;
  let revealed = false;
  const light = () => { if (!lit) { lit = true; steps.onLight(); } };
  const reveal = () => { if (!revealed) { revealed = true; steps.onReveal(); } };
  const finish = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    map.jumpTo({ center: to.center, zoom: to.zoom, padding: land });
    light();
    reveal();
    steps.onDone();
  };

  if (reduced) timer = window.setTimeout(finish, VEIL_MS);
  else {
    let t0: number | null = null;
    const tick = (now: number) => {
      if (over) return;
      t0 ??= now;
      // `holdAt` (browser checks in dev only): the run stops on that moment, for a still frame
      const t = holdAt === null ? now - t0 : Math.min(now - t0, holdAt);
      if (t >= DRAW_MS) { finish(); return; }
      const cam = spinAt(plan, t);
      const out = lerpPad(startPad, spinPad, easeInOut(t / ZOOM_OUT_END));
      map.jumpTo({ center: [cam.lng, cam.lat], zoom: cam.zoom, padding: lerpPad(out, land, cam.landing) });
      if (t >= LIGHT_AT) light();
      if (t >= REVEAL_AT) reveal();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  return {
    skip: finish,
    cancel() { over = true; cancelAnimationFrame(frame); clearTimeout(timer); },
  };
}
