// Real routes between two steps travelled by road: the line to draw and the time it takes, asked from an OSRM
// server (https://router.project-osrm.org by default) and kept, so a leg is asked for once. Only the two points,
// rounded to about 100 m, are sent. Without a router, or when it does not answer, the leg stays a straight line.
import type { DatabaseSync } from 'node:sqlite';
import type { TransportMode } from './types.ts';

export type Point = { lat: number; lng: number };
export type Route = { line: [number, number][]; minutes: number };
/** Asks the route by road between two points; `null` when there is none (an island, the router down). */
export type Router = (from: Point, to: Point) => Promise<Route | null>;

export const TRANSPORT_MODES: readonly TransportMode[] = ['plane', 'train', 'car', 'bus', 'boat', 'walk'];
/** The modes that follow roads: their legs are drawn along the real route. */
export const ROAD_MODES: ReadonlySet<TransportMode> = new Set<TransportMode>(['car', 'bus']);
/** Most points kept for one leg's line. */
export const MAX_ROUTE_POINTS = 300;
const TIMEOUT_MS = 6_000;

const r3 = (v: number) => v.toFixed(3);
/** The cache key of a leg: its two ends, rounded as they are sent. */
export const legKey = (a: Point, b: Point): string => `${r3(a.lat)},${r3(a.lng)};${r3(b.lat)},${r3(b.lng)}`;

/** At most `max` points of a line, evenly taken, both ends kept. */
export function thin(line: [number, number][], max = MAX_ROUTE_POINTS): [number, number][] {
  if (line.length <= max) return line;
  const out: [number, number][] = [];
  for (let i = 0; i < max; i++) out.push(line[Math.round((i * (line.length - 1)) / (max - 1))]);
  return out;
}

export function osrmRouter(opts: { baseUrl: string; fetch?: typeof fetch }): Router {
  const { baseUrl, fetch: doFetch = fetch } = opts;
  return async (a, b) => {
    const url = `${baseUrl.replace(/\/+$/, '')}/route/v1/driving/${r3(a.lng)},${r3(a.lat)};${r3(b.lng)},${r3(b.lat)}?overview=full&geometries=geojson`;
    const res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json', 'user-agent': 'Globrr' } });
    if (!res.ok) { await res.body?.cancel().catch(() => {}); return null; }
    const data = await res.json() as any;
    const route = data?.code === 'Ok' ? data.routes?.[0] : null;
    const coords: unknown = route?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2 || typeof route.duration !== 'number') return null;
    const line = coords.filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number' && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)
      .map(([lng, lat]) => [Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5] as [number, number]);
    if (line.length < 2) return null;
    return { line: thin(line), minutes: Math.max(1, Math.round(route.duration / 60)) };
  };
}

/** The kept route of a leg, if any. */
export function keptRoute(db: DatabaseSync, a: Point, b: Point): Route | null {
  const r = db.prepare('SELECT line, minutes FROM routes WHERE key = ?').get(legKey(a, b)) as { line: string; minutes: number } | undefined;
  if (!r) return null;
  try { return { line: JSON.parse(r.line) as [number, number][], minutes: r.minutes }; } catch { return null; }
}

type StepRow = { id: number; lat: number; lng: number; transport: string | null; transport_minutes: number | null };
/**
 * Asks the router for the road legs of a trip that are not kept yet (all at once), and gives a leg without a
 * duration the router's. Never throws: a leg the router cannot give stays a straight line.
 */
export async function ensureRoutes(db: DatabaseSync, router: Router | undefined, tripId: number, at: number): Promise<void> {
  if (!router) return;
  const steps = db.prepare('SELECT id, lat, lng, transport, transport_minutes FROM steps WHERE trip_id = ? ORDER BY position, id').all(tripId) as StepRow[];
  const legs = steps.flatMap((s, i) => (i > 0 && s.transport && ROAD_MODES.has(s.transport as TransportMode) ? [{ from: steps[i - 1], to: s }] : []));
  await Promise.all(legs.map(async ({ from, to }) => {
    let route = keptRoute(db, from, to);
    if (!route) {
      try { route = await router(from, to); } catch { route = null; }
      if (route) db.prepare('INSERT OR REPLACE INTO routes (key, line, minutes, created_at) VALUES (?, ?, ?, ?)').run(legKey(from, to), JSON.stringify(route.line), route.minutes, at);
    }
    if (route && to.transport_minutes === null) db.prepare('UPDATE steps SET transport_minutes = ? WHERE id = ? AND transport_minutes IS NULL').run(route.minutes, to.id);
  }));
}
