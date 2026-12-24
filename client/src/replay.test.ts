import { expect, test } from 'vitest';
import { replayTrips, replayZoom } from './replay.ts';
import type { Trip } from './types.ts';

const trip = (id: number, n: number): Trip => ({
  id, userId: 1, companions: [], title: `T${id}`, startDate: null, endDate: null, state: 'done', notePublic: '', albumUrl: null, library: false,
  steps: Array.from({ length: n }, (_, i) => ({ id: id * 10 + i, name: `S${i}`, lat: i, lng: i, countryCode: null, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false })),
});

test('during a replay the trip stops after the steps shown so far, the others are whole', () => {
  const trips = [trip(1, 4), trip(2, 3)];
  const out = replayTrips(trips, 1, 2);
  expect(out[0].steps.map((s) => s.name)).toEqual(['S0', 'S1']);
  expect(out[1]).toBe(trips[1]);
  expect(replayTrips(trips, 1, 0)[0].steps).toHaveLength(1);
  expect(replayTrips(trips, 1, 9)[0].steps).toHaveLength(4);
  expect(trips[0].steps).toHaveLength(4);
});

test('the camera stays further out after a long leg than after a short hop', () => {
  const paris = { lat: 48.85, lng: 2.35 };
  expect(replayZoom(undefined, paris)).toBe(5);
  expect(replayZoom(paris, { lat: 48.9, lng: 2.4 })).toBe(7);
  const lyon = replayZoom(paris, { lat: 45.76, lng: 4.83 });
  const tokyo = replayZoom(paris, { lat: 35.68, lng: 139.69 });
  expect(lyon).toBeGreaterThan(tokyo);
  expect(tokyo).toBeGreaterThanOrEqual(2.2);
});
