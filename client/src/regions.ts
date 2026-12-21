// Regions visited: the first-level divisions (French regions, American states, provinces…) of the countries one has
// been to, which of them hold a step, and the count per country. The outlines come from the server, one country at
// a time (GET /api/regions/:code), and are kept for the session.
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { createStore } from 'zustand/vanilla';
import type { Trip } from './types.ts';

export type RegionProps = { id: string; country: string; name: string };
export type Region = Feature<Polygon | MultiPolygon, RegionProps>;
/** The regions of each country loaded so far, by country code (an empty list: the country has none). */
export type RegionsByCountry = Record<string, Region[]>;

/** How far from a region's outline a step still counts as in it, in degrees (the outlines are simplified: a harbour often falls just off them). */
export const NEAR_DEG = 0.2;

type Ring = number[][];
type Box = [number, number, number, number];
const polygonsOf = (r: Region): Ring[][] => (r.geometry.type === 'Polygon' ? [r.geometry.coordinates] : r.geometry.coordinates);

const boxes = new WeakMap<Region, Box>();
function boxOf(r: Region): Box {
  let b = boxes.get(r);
  if (b) return b;
  b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of polygonsOf(r)) {
    for (const [x, y] of poly[0] ?? []) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  }
  boxes.set(r, b);
  return b;
}

function inRing(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function contains(r: Region, lng: number, lat: number): boolean {
  const b = boxOf(r);
  if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) return false;
  return polygonsOf(r).some((poly) => poly.length > 0 && inRing(poly[0], lng, lat) && !poly.slice(1).some((h) => inRing(h, lng, lat)));
}

/** Distance from a point to the nearest edge of a region, in degrees of latitude (longitudes scaled at that latitude). */
function distance(r: Region, lng: number, lat: number): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const poly of polygonsOf(r)) {
    for (const ring of poly) {
      for (let i = 1; i < ring.length; i++) {
        const ax = (ring[i - 1][0] - lng) * k, ay = ring[i - 1][1] - lat;
        const bx = (ring[i][0] - lng) * k, by = ring[i][1] - lat;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best) best = d;
      }
    }
  }
  return best;
}

/** The region holding the point; else the nearest one within `NEAR_DEG`; else `null`. */
export function regionAt(regions: Region[], lng: number, lat: number): Region | null {
  for (const r of regions) if (contains(r, lng, lat)) return r;
  const padLng = NEAR_DEG / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  let best: Region | null = null;
  let bestD = NEAR_DEG;
  for (const r of regions) {
    const b = boxOf(r);
    if (lng < b[0] - padLng || lng > b[2] + padLng || lat < b[1] - NEAR_DEG || lat > b[3] + NEAR_DEG) continue;
    const d = distance(r, lng, lat);
    if (d < bestD) { bestD = d; best = r; }
  }
  return best;
}

/** The region holding the point among the loaded countries, the one named first when it has regions (`null`: none). */
export function regionOfPoint(by: RegionsByCountry, lng: number, lat: number, country?: string | null): Region | null {
  const own = country ? by[country] : undefined;
  if (own?.length) {
    const r = regionAt(own, lng, lat);
    if (r) return r;
  }
  for (const [code, regions] of Object.entries(by)) {
    if (code === country) continue;
    for (const r of regions) if (contains(r, lng, lat)) return r;
  }
  return null;
}

export type RegionCount = { visited: number; total: number };

/**
 * The regions holding a step of a trip made or under way (planned trips do not count, as for countries), and for
 * each loaded country with regions how many of them that makes.
 */
export function visitedRegions(trips: Trip[], by: RegionsByCountry): { ids: string[]; counts: Record<string, RegionCount> } {
  const ids = new Set<string>();
  const counts: Record<string, RegionCount> = {};
  for (const [code, regions] of Object.entries(by)) if (regions.length) counts[code] = { visited: 0, total: regions.length };
  for (const t of trips) {
    if (t.state === 'planned') continue;
    for (const s of t.steps) {
      const r = regionOfPoint(by, s.lng, s.lat, s.countryCode);
      if (!r || ids.has(r.properties.id)) continue;
      ids.add(r.properties.id);
      counts[r.properties.country].visited++;
    }
  }
  return { ids: [...ids], counts };
}

/** What the globe draws: every region of the loaded countries, each saying whether it is visited. */
export function regionsToGeoJSON(by: RegionsByCountry, ids: string[]): FeatureCollection<Polygon | MultiPolygon, RegionProps & { visited: boolean }> {
  const visited = new Set(ids);
  return {
    type: 'FeatureCollection',
    features: Object.values(by).flat().map((r) => ({ type: 'Feature', geometry: r.geometry, properties: { ...r.properties, visited: visited.has(r.properties.id) } })),
  };
}

/** "7 régions sur 13" / "7 of 13 regions". */
export const regionCountText = (c: RegionCount, lang: 'fr' | 'en'): string =>
  lang === 'fr' ? `${c.visited} ${c.visited > 1 ? 'régions' : 'région'} sur ${c.total}` : `${c.visited} of ${c.total} ${c.total === 1 ? 'region' : 'regions'}`;

type Fetcher = (code: string) => Promise<Region[]>;
const fetchRegions: Fetcher = async (code) => {
  const res = await fetch(`/api/regions/${code}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`regions ${res.status}`);
  return ((await res.json()) as FeatureCollection<Polygon | MultiPolygon, RegionProps>).features;
};

/** The regions loaded so far. `load` asks for the countries not yet there (each once; a failed one is asked again next time). */
export function createRegionStore(fetcher: Fetcher = fetchRegions) {
  const asked = new Set<string>();
  const store = createStore<{ by: RegionsByCountry }>(() => ({ by: {} }));
  const load = async (codes: string[]): Promise<void> => {
    await Promise.all(codes.filter((c) => /^[A-Z]{2}$/.test(c) && !asked.has(c)).map(async (code) => {
      asked.add(code);
      try {
        const regions = await fetcher(code);
        store.setState((s) => ({ by: { ...s.by, [code]: regions } }));
      } catch {
        asked.delete(code);
      }
    }));
  };
  return { store, load };
}
export const regionStore = createRegionStore();
