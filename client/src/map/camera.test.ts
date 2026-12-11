import { describe, expect, test } from 'vitest';
import { fitBox, tripBounds } from './camera.ts';

const p = (lat: number, lng: number) => ({ lat, lng });

describe('tripBounds', () => {
  test('nothing without points', () => {
    expect(tripBounds([])).toBeNull();
  });
  test('a single point is a zero-size box', () => {
    expect(tripBounds([p(48.85, 2.35)])).toEqual([[2.35, 48.85], [2.35, 48.85]]);
  });
  test('points on one side of the antimeridian', () => {
    expect(tripBounds([p(38.7, -9.1), p(48.85, 2.35), p(41.9, 12.5)])).toEqual([[-9.1, 38.7], [12.5, 48.85]]);
  });
  test('across the Pacific, the box goes the short way round', () => {
    // Tokyo -> Los Angeles: 139.7 to 241.8 (= -118.2 + 360), not -118.2 to 139.7.
    const [[w, s], [e, n]] = tripBounds([p(35.7, 139.7), p(34.05, -118.2)])!;
    expect([w, s, n]).toEqual([139.7, 34.05, 35.7]);
    expect(e).toBeCloseTo(241.8);
  });
  test('a trip around the world keeps the widest gap outside', () => {
    const [[w], [e]] = tripBounds([p(0, -170), p(0, -60), p(0, 50), p(0, 170)])!;
    // gaps: -170→-60 = 110, -60→50 = 110, 50→170 = 120, 170→190 = 20 → the 50→170 gap is cut
    expect(w).toBe(170);
    expect(e).toBe(410);
  });
});

describe('fitBox', () => {
  test('centres the box and wraps the longitude back into range', () => {
    const { center } = fitBox([[139.7, 34], [241.8, 36]], 800, 600, 7);
    expect(center[0]).toBeCloseTo(-169.25);
    expect(center[1]).toBe(35);
  });
  test('a wide box zooms out more than a small one', () => {
    const pacific = fitBox([[139.7, 34], [241.8, 36]], 800, 600, 7).zoom;
    const europe = fitBox([[-9, 38], [16, 50]], 800, 600, 7).zoom;
    expect(pacific).toBeLessThan(europe);
    expect(pacific).toBeGreaterThan(0);
  });
  test('never past the maximum zoom', () => {
    expect(fitBox([[2.3, 48.8], [2.4, 48.9]], 800, 600, 7).zoom).toBe(7);
  });
});
