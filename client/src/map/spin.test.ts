import { describe, expect, test } from 'vitest';
import { cubicBezier, DESCENT_START, drawView, DRAW_MS, planSpin, spinAt, spinEase, type Cam } from './spin.ts';

/** Signed shortest difference b − a in degrees of longitude, in (−180, 180]. */
const dLng = (a: number, b: number) => { const d = (((b - a) % 360) + 540) % 360 - 180; return d === -180 ? 180 : d; };

function sample(from: Cam, to: Cam, step = 10) {
  const plan = planSpin(from, to, 1.2);
  const out: (Cam & { t: number; landing: number; turned: number })[] = [];
  let turned = 0;
  let prev = spinAt(plan, 0);
  for (let t = 0; t <= DRAW_MS + 200; t += step) {
    const c = spinAt(plan, t);
    turned += dLng(prev.lng, c.lng);
    out.push({ ...c, t, turned });
    prev = c;
  }
  return { plan, out };
}

const CASES: [string, Cam, Cam][] = [
  ['Paris from Europe', { lng: 10, lat: 28, zoom: 1.5 }, { lng: 2.5, lat: 46.5, zoom: 5.2 }],
  ['Vatican, tiny', { lng: -60, lat: 10, zoom: 2 }, { lng: 12.45, lat: 41.9, zoom: 9.5 }],
  ['Fiji across the antimeridian', { lng: 170, lat: -10, zoom: 1.4 }, { lng: 178, lat: -17.8, zoom: 7.5 }],
  ['Russia, east past 180', { lng: -100, lat: 40, zoom: 1.4 }, { lng: 105, lat: 62, zoom: 2.4 }],
  ['from a zoomed-in trip', { lng: 139.7, lat: 35.7, zoom: 7 }, { lng: -98, lat: 39, zoom: 3.4 }],
  ['target just east of the start', { lng: 0, lat: 0, zoom: 1.2 }, { lng: 3, lat: 5, zoom: 6 }],
];

describe('spinEase: the planet turns with weight', () => {
  test('starts still, ends still, never goes back', () => {
    expect(spinEase(0)).toBe(0);
    expect(spinEase(1)).toBeCloseTo(1, 12);
    let prev = 0;
    for (let u = 0.001; u <= 1; u += 0.001) { const v = spinEase(u); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
    // speeds at the very start and the very end are close to zero: no jolt, no abrupt stop
    expect(spinEase(0.01) / 0.01).toBeLessThan(0.3);
    expect((1 - spinEase(0.99)) / 0.01).toBeLessThan(0.01);
  });
  test('fast early, then a long deceleration: half the turn is done well before half the time', () => {
    expect(spinEase(0.3)).toBeGreaterThan(0.5);
  });
});

describe('cubicBezier', () => {
  test('matches the ends and is monotone like the CSS curves', () => {
    const e = cubicBezier(0.5, 0, 0.15, 1);
    expect(e(0)).toBe(0);
    expect(e(1)).toBe(1);
    let prev = 0;
    for (let x = 0.01; x <= 1; x += 0.01) { const y = e(x); expect(y).toBeGreaterThanOrEqual(prev); prev = y; }
    expect(cubicBezier(0, 0, 1, 1)(0.37)).toBeCloseTo(0.37, 4);
  });
});

describe.each(CASES)('spinAt — %s', (_name, from, to) => {
  const { out } = sample(from, to);
  const at = (t: number) => out.find((x) => x.t >= t)!;

  test('starts where the camera is and ends exactly on the country', () => {
    expect(at(0).lng).toBeCloseTo(((from.lng + 540) % 360) - 180, 6);
    expect(at(0).lat).toBeCloseTo(from.lat, 6);
    expect(at(0).zoom).toBeCloseTo(from.zoom, 6);
    const end = at(DRAW_MS);
    expect(dLng(end.lng, to.lng)).toBeCloseTo(0, 6);
    expect(end.lat).toBeCloseTo(to.lat, 6);
    expect(end.zoom).toBeCloseTo(to.zoom, 6);
    expect(at(DRAW_MS + 200)).toMatchObject({ lng: end.lng, lat: end.lat, zoom: end.zoom });
  });

  test('longitudes stay in range and the planet only ever turns one way, at least a full turn', () => {
    for (const c of out) expect(Math.abs(c.lng)).toBeLessThanOrEqual(180);
    for (let i = 1; i < out.length; i++) expect(out[i].turned).toBeGreaterThanOrEqual(out[i - 1].turned - 1e-9);
    const total = out.at(-1)!.turned;
    expect(total).toBeGreaterThanOrEqual(360);
    expect(total).toBeLessThanOrEqual(800);
  });

  test('speed rises fast, then only falls until the landing (no linear stretch, no abrupt stop)', () => {
    const speed = out.slice(1).map((c, i) => ({ t: c.t, v: c.turned - out[i].turned }));
    const peak = speed.reduce((a, b) => (b.v > a.v ? b : a));
    expect(peak.t).toBeLessThan(1400);
    const falling = speed.filter((s) => s.t > peak.t && s.t <= DESCENT_START);
    for (let i = 1; i < falling.length; i++) expect(falling[i].v).toBeLessThanOrEqual(falling[i - 1].v + 1e-6);
    // no plateau: the speed keeps changing (a linear spin would hold it)
    expect(falling.at(-1)!.v).toBeLessThan(peak.v / 4);
  });

  test('the landing: the country slides to the centre on screen without ever drifting back out', () => {
    // offset on screen ∝ angular distance × 2^zoom
    const offset = (c: Cam) => Math.hypot(dLng(c.lng, to.lng) * Math.cos((to.lat * Math.PI) / 180), c.lat - to.lat) * 2 ** c.zoom;
    const landing = out.filter((c) => c.t >= DESCENT_START && c.t <= DRAW_MS);
    for (let i = 1; i < landing.length; i++) expect(offset(landing[i])).toBeLessThanOrEqual(offset(landing[i - 1]) * (1 + 1e-9) + 1e-9);
    // the last stretch never takes the long way round
    const last = out.filter((c) => c.t >= DRAW_MS - 1500 && c.t <= DRAW_MS);
    expect(Math.abs(last.at(-1)!.turned - last[0].turned)).toBeLessThan(90);
  });

  test('zoom: out to the whole globe, held low while spinning (no tile storm), then a steady descent', () => {
    const spinning = out.filter((c) => c.t >= 1400 && c.t <= DESCENT_START);
    for (const c of spinning) expect(c.zoom).toBeCloseTo(1.2, 6);
    const landing = out.filter((c) => c.t >= DESCENT_START && c.t <= DRAW_MS);
    for (let i = 1; i < landing.length; i++) expect(landing[i].zoom).toBeGreaterThanOrEqual(landing[i - 1].zoom - 1e-9);
    for (const c of out) expect(c.zoom).toBeLessThanOrEqual(Math.max(from.zoom, to.zoom) + 1e-9);
    for (const c of out) expect(c.zoom).toBeGreaterThanOrEqual(Math.min(from.zoom, 1.2) - 1e-9);
  });

  test('landing progress goes from 0 to 1, for the padding to follow', () => {
    expect(at(0).landing).toBe(0);
    expect(at(DESCENT_START - 10).landing).toBe(0);
    expect(at(DRAW_MS).landing).toBe(1);
    for (let i = 1; i < out.length; i++) expect(out[i].landing).toBeGreaterThanOrEqual(out[i - 1].landing);
  });
});

test('times outside the run are clamped', () => {
  const plan = planSpin({ lng: 0, lat: 0, zoom: 2 }, { lng: 50, lat: 10, zoom: 5 }, 1.2);
  expect(spinAt(plan, -100)).toEqual(spinAt(plan, 0));
  expect(spinAt(plan, 1e9)).toEqual(spinAt(plan, DRAW_MS));
});

describe('drawView: where the camera lands for a country box', () => {
  test('tiny countries stop at city scale: the bundled outlines are too coarse for street level', () => {
    const va = drawView([[12.445, 41.9], [12.458, 41.908]], 900, 600);
    expect(va.zoom).toBeGreaterThanOrEqual(8.5);
    expect(va.zoom).toBeLessThanOrEqual(10);
    const tv = drawView([[179.19, -8.56], [179.23, -8.51]], 390, 500);
    expect(tv.zoom).toBeGreaterThanOrEqual(8.5);
    expect(tv.zoom).toBeLessThanOrEqual(10);
  });
  test('large countries fit; a box past 180 is centred back in range', () => {
    const ru = drawView([[19.6, 41.2], [190.6, 81.9]], 900, 600);
    expect(ru.zoom).toBeLessThan(3);
    expect(ru.center[0]).toBeGreaterThan(90);
    expect(ru.center[0]).toBeLessThan(120);
    const fr = drawView([[-4.8, 42.3], [8.2, 51.1]], 900, 600);
    expect(fr.zoom).toBeGreaterThan(4);
    expect(fr.zoom).toBeLessThan(7);
    const west = drawView([[175, 60], [210, 70]], 900, 600);
    expect(west.center[0]).toBeCloseTo(-167.5, 6);
  });
  test('a smaller view zooms out more', () => {
    expect(drawView([[-4.8, 42.3], [8.2, 51.1]], 390, 400).zoom).toBeLessThan(drawView([[-4.8, 42.3], [8.2, 51.1]], 900, 600).zoom);
  });
});
