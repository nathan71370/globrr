import { describe, expect, test } from 'vitest';
import type { Step, Trip } from '../types.ts';
import { countryTints, midOfLeg, stepZones, tripsToGeoJSON, ZONE_DEG } from './layers.ts';

const step = (id: number, name: string, lat: number, lng: number, countryCode: string | null): Step => ({ id, name, lat, lng, countryCode, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false });
const trip = (id: number, state: Trip['state'], steps: Step[]): Trip => ({ id, userId: 1, companions: [], title: `Trip ${id}`, startDate: null, endDate: null, state, notePublic: '', albumUrl: null, library: false, steps });

// A: done, 3 steps, id 1 (France, France, Japan); B: planned, 1 step, id 2; C: planned, 0 steps, id 3.
const A = trip(1, 'done', [step(10, 'Paris', 48.85, 2.35, 'FR'), step(11, 'Lyon', 45.76, 4.83, 'FR'), step(12, 'Tokyo', 35.68, 139.76, 'JP')]);
const B = trip(2, 'planned', [step(20, 'Lisbon', 38.72, -9.14, 'PT')]);
const C = trip(3, 'planned', []);

test('tripsToGeoJSON: zero or one step gives no line', () => {
  const { lines, points } = tripsToGeoJSON([A, B, C], 1);
  expect(lines.features.map((f) => f.properties)).toEqual([{ tripId: 1, planned: false, selected: true }]);
  expect(points.features.length).toBe(4);
  expect(countryTints([A, B, C]).visited).toEqual([...new Set(A.steps.map((s) => s.countryCode))]);
});

test('points carry step properties; lines are MultiLineStrings of great-circle legs', () => {
  const { lines, points } = tripsToGeoJSON([A, B], null);
  expect(lines.features[0].geometry.type).toBe('MultiLineString');
  expect(lines.features[0].properties).toMatchObject({ selected: false });
  expect(points.features.find((f) => f.properties?.stepId === 20)).toMatchObject({
    geometry: { type: 'Point', coordinates: [-9.14, 38.72] },
    properties: { tripId: 2, stepId: 20, name: 'Lisbon', planned: true, selected: false },
  });
});

test('countryTints ignores planned trips, null codes and counts ongoing ones', () => {
  const O = trip(4, 'ongoing', [step(30, 'Sea', 0, 0, null), step(31, 'Rome', 41.9, 12.5, 'IT')]);
  expect(countryTints([B, O]).visited).toEqual(['IT']);
});

describe('stepZones', () => {
  test('nothing to hide without steps', () => {
    expect(stepZones([])).toBeNull();
  });
  test('a small box around each step, wider in longitude far from the equator', () => {
    const z = stepZones([{ lat: 0, lng: 10 }, { lat: 60, lng: -20 }])!;
    expect(z.type).toBe('MultiPolygon');
    expect(z.coordinates).toHaveLength(2);
    const [[ring]] = z.coordinates;
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    const xs = (i: number) => z.coordinates[i][0].map((p) => p[0]);
    const ys = (i: number) => z.coordinates[i][0].map((p) => p[1]);
    expect(Math.min(...ys(0))).toBeCloseTo(-ZONE_DEG);
    expect(Math.max(...xs(0)) - Math.min(...xs(0))).toBeCloseTo(2 * ZONE_DEG);
    expect(Math.max(...xs(1)) - Math.min(...xs(1))).toBeCloseTo(4 * ZONE_DEG); // cos 60° = 1/2
  });
  test('stays on the map near the poles and the date line', () => {
    const z = stepZones([{ lat: 89.99, lng: 179.99 }])!;
    for (const [x, y] of z.coordinates[0][0]) { expect(Math.abs(x)).toBeLessThanOrEqual(180); expect(Math.abs(y)).toBeLessThanOrEqual(90); }
  });
});

describe('legs travelled by road', () => {
  test('a step with a route is drawn along it, the other legs as great circles', () => {
    const route: [number, number][] = [[2.35, 48.85], [3.5, 47.2], [4.83, 45.76]];
    const t = trip(9, 'done', [step(1, 'Paris', 48.85, 2.35, 'FR'), { ...step(2, 'Lyon', 45.76, 4.83, 'FR'), transport: 'car', route }, step(3, 'Marseille', 43.3, 5.37, 'FR')]);
    const { lines } = tripsToGeoJSON([t], null);
    const coords = lines.features[0].geometry.coordinates;
    expect(coords[0]).toEqual(route);
    expect(coords[1][0]).toEqual([4.83, 45.76]);
    expect(coords[1].at(-1)).toEqual([5.37, 43.3]);
  });
});

test('a leg whose means of transport is said carries it half-way along, from the zoom where it fits', () => {
  const step = (id: number, lat: number, lng: number, transport: any = null, route: any = null) => ({ id, name: `S${id}`, lat, lng, countryCode: null, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport, transportMinutes: null, route });
  const trip: any = { id: 7, userId: 1, companions: [], title: 'T', startDate: null, endDate: null, state: 'done', notePublic: '', albumUrl: null, library: false, steps: [
    step(1, 0, 0), step(2, 0, 40, 'plane'), step(3, 0, 41), step(4, 0, 42, 'car', [[41, 0], [41, 1], [42, 1], [42, 0]]),
  ] };
  const { legs } = tripsToGeoJSON([trip], 7);
  expect(legs.features.map((f) => [f.properties.mode, f.properties.selected, f.geometry.coordinates.map((x) => Math.round(x * 10) / 10)])).toEqual([['plane', true, [20, 0]], ['car', true, [41.5, 1]]]);
  // the long flight shows from further out than the short drive
  expect(legs.features[0].properties.minZoom).toBeLessThan(legs.features[1].properties.minZoom);
  expect(tripsToGeoJSON([trip], null).legs.features[0].properties.selected).toBe(false);
  expect(midOfLeg([[[179, 0], [180, 0]], [[-180, 0], [-177, 0]]])!.at.map((x) => Math.round(x))).toEqual([-179, 0]);
  expect(midOfLeg([])).toBeNull();
});
