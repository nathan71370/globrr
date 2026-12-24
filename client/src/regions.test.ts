import { describe, expect, test } from 'vitest';
import { createRegionStore, regionAt, regionCountText, regionOfPoint, regionsToGeoJSON, visitedRegions, type Region } from './regions.ts';
import type { Step, Trip, TripState } from './types.ts';

const square = (id: string, country: string, w: number, s: number, e: number, n: number, hole?: [number, number, number, number]): Region => ({
  type: 'Feature', properties: { id, country, name: id },
  geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]], ...(hole ? [[[hole[0], hole[1]], [hole[2], hole[1]], [hole[2], hole[3]], [hole[0], hole[3]], [hole[0], hole[1]]]] : [])] },
});
// a country "AA" of three squares side by side, a country "BB" of two, further east
const AA = [square('AA:1', 'AA', 0, 0, 1, 1), square('AA:2', 'AA', 1, 0, 2, 1), square('AA:3', 'AA', 2, 0, 3, 1)];
const BB = [square('BB:1', 'BB', 10, 0, 11, 1), square('BB:2', 'BB', 11, 0, 12, 1)];
let n = 0;
const step = (lng: number, lat: number, countryCode: string | null = 'AA'): Step => ({ id: ++n, name: 's', lng, lat, countryCode }) as Step;
const trip = (steps: Step[], state: TripState = 'done'): Trip => ({ id: ++n, userId: 1, companions: [], title: 't', startDate: null, endDate: null, state, notePublic: '', albumUrl: null, library: false, steps });

describe('regionAt', () => {
  test('the region holding the point', () => {
    expect(regionAt(AA, 0.5, 0.5)?.properties.id).toBe('AA:1');
    expect(regionAt(AA, 2.5, 0.5)?.properties.id).toBe('AA:3');
  });
  test('just off the outline (a harbour on a simplified coast): the nearest region; far off: none', () => {
    expect(regionAt(AA, 1.5, 1.1)?.properties.id).toBe('AA:2');
    expect(regionAt(AA, 1.5, 1.5)).toBeNull();
  });
  test('a hole is not part of the region around it', () => {
    const ring = square('AA:ring', 'AA', 0, 0, 4, 4, [1, 1, 3, 3]);
    const inner = square('AA:inner', 'AA', 1, 1, 3, 3);
    expect(regionAt([ring, inner], 2, 2)?.properties.id).toBe('AA:inner');
    expect(regionAt([ring, inner], 0.5, 0.5)?.properties.id).toBe('AA:ring');
  });
});

describe('regionOfPoint', () => {
  test('the step’s own country first; a point the coarse country outlines gave to the neighbour is found where it really is', () => {
    expect(regionOfPoint({ AA, BB }, 0.5, 0.5, 'AA')?.properties.id).toBe('AA:1');
    expect(regionOfPoint({ AA, BB }, 10.5, 0.5, 'AA')?.properties.id).toBe('BB:1');
    expect(regionOfPoint({ AA, BB }, 10.5, 0.5, null)?.properties.id).toBe('BB:1');
    expect(regionOfPoint({ AA }, 50, 50, 'AA')).toBeNull();
  });
});

describe('visitedRegions', () => {
  test('counts the regions holding a step, once each, per country', () => {
    const r = visitedRegions([trip([step(0.5, 0.5), step(0.6, 0.4), step(2.5, 0.5)]), trip([step(10.5, 0.5, 'BB')])], { AA, BB });
    expect(r.ids.sort()).toEqual(['AA:1', 'AA:3', 'BB:1']);
    expect(r.counts).toEqual({ AA: { visited: 2, total: 3 }, BB: { visited: 1, total: 2 } });
  });
  test('planned trips do not count; a country without regions has no count', () => {
    const r = visitedRegions([trip([step(0.5, 0.5)], 'planned'), trip([step(1.5, 0.5)], 'ongoing')], { AA, CC: [] });
    expect(r.ids).toEqual(['AA:2']);
    expect(r.counts).toEqual({ AA: { visited: 1, total: 3 } });
  });
});

test('regionsToGeoJSON marks the visited regions', () => {
  const fc = regionsToGeoJSON({ AA }, ['AA:2']);
  expect(fc.features.map((f) => [f.properties.id, f.properties.visited])).toEqual([['AA:1', false], ['AA:2', true], ['AA:3', false]]);
});

test('regionCountText', () => {
  expect(regionCountText({ visited: 7, total: 13 }, 'fr')).toBe('7 régions sur 13');
  expect(regionCountText({ visited: 1, total: 18 }, 'fr')).toBe('1 région sur 18');
  expect(regionCountText({ visited: 7, total: 13 }, 'en')).toBe('7 of 13 regions');
});

describe('the region store', () => {
  test('asks for each country once and keeps what came back', async () => {
    const calls: string[] = [];
    const { store, load } = createRegionStore(async (code) => { calls.push(code); return code === 'AA' ? AA : []; });
    await load(['AA', 'CC']);
    await load(['AA', 'CC', 'not a code']);
    expect(calls.sort()).toEqual(['AA', 'CC']);
    expect(store.getState().by).toEqual({ AA, CC: [] });
  });
  test('a country that failed is asked again the next time', async () => {
    let down = true;
    const { store, load } = createRegionStore(async () => { if (down) throw new Error('down'); return BB; });
    await load(['BB']);
    expect(store.getState().by).toEqual({});
    down = false;
    await load(['BB']);
    expect(store.getState().by).toEqual({ BB });
  });
});
