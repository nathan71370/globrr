import type { Feature, FeatureCollection, MultiLineString, MultiPolygon, Point } from 'geojson';
import type { Trip } from '../types.ts';
import { greatCircle } from './arcs.ts';

export type LineProps = { tripId: number; planned: boolean; selected: boolean };
export type PointProps = { tripId: number; stepId: number; name: string; planned: boolean; selected: boolean };

/** One line per trip with at least two steps (its legs between consecutive steps: real routes by road, great circles otherwise) and one point per step. */
export function tripsToGeoJSON(trips: Trip[], selectedId: number | null): { lines: FeatureCollection<MultiLineString, LineProps>; points: FeatureCollection<Point, PointProps> } {
  const lines: Feature<MultiLineString, LineProps>[] = [];
  const points: Feature<Point, PointProps>[] = [];
  for (const t of trips) {
    const planned = t.state === 'planned';
    const selected = t.id === selectedId;
    if (t.steps.length >= 2) {
      const coordinates: MultiLineString['coordinates'] = [];
      for (let i = 1; i < t.steps.length; i++) {
        const a = t.steps[i - 1];
        const b = t.steps[i];
        // a leg travelled by road follows its real route; any other is the shortest path on the globe
        if (b.route && b.route.length > 1) coordinates.push(b.route);
        else coordinates.push(...greatCircle([a.lng, a.lat], [b.lng, b.lat]));
      }
      lines.push({ type: 'Feature', geometry: { type: 'MultiLineString', coordinates }, properties: { tripId: t.id, planned, selected } });
    }
    for (const s of t.steps) {
      points.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { tripId: t.id, stepId: s.id, name: s.name, planned, selected } });
    }
  }
  return { lines: { type: 'FeatureCollection', features: lines }, points: { type: 'FeatureCollection', features: points } };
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
