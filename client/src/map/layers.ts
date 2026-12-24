import type { Feature, FeatureCollection, MultiLineString, MultiPolygon, Point } from 'geojson';
import type { TransportMode, Trip } from '../types.ts';
import { greatCircle } from './arcs.ts';

export type LineProps = { tripId: number; planned: boolean; selected: boolean };
/** `minZoom`: from where the leg is long enough on screen to carry its pictogram between its two dots. */
export type LegProps = { tripId: number; mode: TransportMode; selected: boolean; minZoom: number };
export type PointProps = { tripId: number; stepId: number; name: string; planned: boolean; selected: boolean };

const RAD = Math.PI / 180;
const km = (a: [number, number], b: [number, number]): number => {
  const h = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
/** The leg has to be about this long on screen for its pictogram to fit between the two steps. */
const LEG_PX = 64;

/** Half-way along a leg drawn as `pieces` (several when it crosses the antimeridian), and its length in km. */
export function midOfLeg(pieces: [number, number][][]): { at: [number, number]; km: number } | null {
  let total = 0;
  for (const p of pieces) for (let i = 1; i < p.length; i++) total += km(p[i - 1], p[i]);
  if (!(total > 0)) return null;
  let left = total / 2;
  for (const p of pieces) {
    for (let i = 1; i < p.length; i++) {
      const d = km(p[i - 1], p[i]);
      if (d >= left && d > 0) { const t = left / d; return { at: [p[i - 1][0] + t * (p[i][0] - p[i - 1][0]), p[i - 1][1] + t * (p[i][1] - p[i - 1][1])], km: total }; }
      left -= d;
    }
  }
  return null;
}

/**
 * One line per trip with at least two steps (its legs between consecutive steps: real routes by road, great circles
 * otherwise), one point per step, and one point half-way along each leg whose means of transport is said.
 * `stepsOnly`: the steps alone, nothing joining them (the favourites: steps picked out of their trips).
 */
export function tripsToGeoJSON(trips: Trip[], selectedId: number | null, stepsOnly = false): { lines: FeatureCollection<MultiLineString, LineProps>; points: FeatureCollection<Point, PointProps>; legs: FeatureCollection<Point, LegProps> } {
  const legs: Feature<Point, LegProps>[] = [];
  const lines: Feature<MultiLineString, LineProps>[] = [];
  const points: Feature<Point, PointProps>[] = [];
  for (const t of trips) {
    const planned = t.state === 'planned';
    const selected = t.id === selectedId;
    if (t.steps.length >= 2 && !stepsOnly) {
      const coordinates: MultiLineString['coordinates'] = [];
      for (let i = 1; i < t.steps.length; i++) {
        const a = t.steps[i - 1];
        const b = t.steps[i];
        // a leg travelled by road follows its real route; any other is the shortest path on the globe
        const pieces = b.route && b.route.length > 1 ? [b.route] : greatCircle([a.lng, a.lat], [b.lng, b.lat]);
        coordinates.push(...pieces);
        const mid = b.transport ? midOfLeg(pieces) : null;
        // a world 512 px wide at zoom 0: the zoom from which the leg spans LEG_PX at its latitude
        if (mid) legs.push({ type: 'Feature', geometry: { type: 'Point', coordinates: mid.at }, properties: { tripId: t.id, mode: b.transport!, selected, minZoom: Math.max(0, Math.log2((LEG_PX * 40075 * Math.cos(mid.at[1] * RAD)) / (512 * mid.km))) } });
      }
      lines.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates }, properties: { tripId: t.id, planned, selected } });
    }
    for (const s of t.steps) {
      points.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { tripId: t.id, stepId: s.id, name: s.name, planned, selected } });
    }
  }
  return { lines: { type: 'FeatureCollection', features: lines }, points: { type: 'FeatureCollection', features: points }, legs: { type: 'FeatureCollection', features: legs } };
}

/** Country codes of the steps of trips already made or under way (planned trips do not tint the map). */
export function countryTints(trips: Trip[]): { visited: string[] } {
  const visited = new Set<string>();
  for (const t of trips) {
    if (t.state === 'planned') continue;
    for (const s of t.steps) if (s.countryCode) visited.add(s.countryCode);
  }
  return { visited: [...visited] };
}

/** Half the side of the box around a step in which the base map's own place labels are hidden, in degrees of latitude. */
export const ZONE_DEG = 0.15;

/**
 * Boxes around the given steps (about 17 km each way), so the base map's label for the same city
 * ("Lisboa") does not sit on the step's own name ("Lisbon"). `null` without steps.
 */
export function stepZones(steps: { lat: number; lng: number }[]): MultiPolygon | null {
  if (!steps.length) return null;
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  return {
    type: 'MultiPolygon',
    coordinates: steps.map(({ lat, lng }) => {
      const dx = ZONE_DEG / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
      const [w, e, s, n] = [clamp(lng - dx, 180), clamp(lng + dx, 180), clamp(lat - ZONE_DEG, 90), clamp(lat + ZONE_DEG, 90)];
      return [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
    }),
  };
}
