import { expect, test } from 'vitest';
import type { Step, Trip } from './types.ts';
import { favoriteSteps, favoriteTrips } from './favorites.tsx';
import { tripsToGeoJSON } from './map/layers.ts';

const step = (id: number, name: string, favorite = false): Step => ({ id, name, lat: id, lng: id, countryCode: 'FR', arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite });
const trip = (id: number, steps: Step[]): Trip => ({ id, userId: 1, companions: [], title: `Trip ${id}`, startDate: null, endDate: null, state: 'done', notePublic: '', albumUrl: null, library: false, steps });

const A = trip(1, [step(10, 'Paris'), step(11, 'Lyon', true), step(12, 'Tokyo', true)]);
const B = trip(2, [step(20, 'Lisbon')]);
const C = trip(3, [step(30, 'Lima', true)]);

test('favoriteSteps: the marked steps with their trip, in order', () => {
  expect(favoriteSteps([A, B, C]).map((f) => [f.trip.id, f.step.name])).toEqual([[1, 'Lyon'], [1, 'Tokyo'], [3, 'Lima']]);
  expect(favoriteSteps([B])).toEqual([]);
});

test('favoriteTrips: only the trips holding a favourite, with those steps alone; the trips given are untouched', () => {
  const only = favoriteTrips([A, B, C]);
  expect(only.map((t) => [t.id, t.steps.map((s) => s.id)])).toEqual([[1, [11, 12]], [3, [30]]]);
  expect(A.steps.length).toBe(3);
});

test('the filtered globe: one dot per favourite and no line joining them', () => {
  const { lines, points, legs } = tripsToGeoJSON(favoriteTrips([A, B, C]), null, true);
  expect(lines.features).toEqual([]);
  expect(legs.features).toEqual([]);
  expect(points.features.map((f) => f.properties.stepId)).toEqual([11, 12, 30]);
});
