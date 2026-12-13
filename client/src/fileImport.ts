// Import of a file: a GPX or KML file, or a Google Maps Timeline export (JSON), read in the browser and turned
// into the steps of one trip. Nothing of the file is sent anywhere: only the steps kept become a trip.
import { haversineKm } from '../../server/src/geo.ts';
import type { TransportMode } from './types.ts';

/** A place or a recorded position of the file. Times in ms; `end` only for a stay. */
export type RawPoint = { lat: number; lng: number; name: string | null; start: number | null; end: number | null };
export type ParsedFile = {
  format: 'gpx' | 'kml' | 'google';
  title: string | null;
  /** places the file names or the stays it lists, in its order */
  places: RawPoint[];
  /** recorded lines (a track per outing), used when the file names no place */
  tracks: RawPoint[][];
  /** how one moved between the stays (a Timeline says it); absent: not known */
  moves?: Move[];
};
/** A journey of a Timeline: when, how, and how far. */
export type Move = { start: number; end: number; mode: TransportMode; km: number };
/** `transport`, `transportMinutes`: how one came from the step before, when the file tells. */
export type FileStep = { name: string | null; lat: number; lng: number; arriveDate: string | null; leaveDate: string | null; transport?: TransportMode; transportMinutes?: number };

/** Most steps a file gives one trip: beyond, neighbouring steps are merged. */
export const MAX_FILE_STEPS = 50;
/** Largest file read, in bytes (a Timeline export of several years weighs tens of MB). */
export const MAX_FILE_BYTES = 80 * 1024 * 1024;
const STAY_KM = 25;
const STAY_MS = 2 * 3600_000;
/** Unnamed stays of one trip this close are the same place, come back to. */
const SAME_PLACE_KM = 5;
const MAX_NAME = 120;

const ok = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const time = (v: unknown): number | null => { const t = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(t) ? t : null; };

// ---- XML (GPX, KML), without a DOM: these formats are flat enough for it ----

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string): string => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, e: string) => {
  if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENTITIES[e] ?? whole;
});
const clean = (s: string | null | undefined): string | null => { const t = s ? decode(s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : ''; return t || null; };
/** The blocks `<tag …>…</tag>` (and `<tag …/>`) of `xml`, with their attributes. */
function* blocks(xml: string, tag: string): Generator<{ attrs: string; inner: string }> {
  const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, 'gi');
  for (let m = re.exec(xml); m; m = re.exec(xml)) yield { attrs: m[1] ?? '', inner: m[2] ?? '' };
}
const first = (xml: string, tag: string): string | null => blocks(xml, tag).next().value?.inner ?? null;
const attr = (attrs: string, name: string): number => Number(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attrs)?.[1] ?? NaN);

function parseGpx(xml: string): ParsedFile {
  const point = (b: { attrs: string; inner: string }): RawPoint | null => {
    const lat = attr(b.attrs, 'lat'), lng = attr(b.attrs, 'lon');
    return ok(lat, lng) ? { lat, lng, name: clean(first(b.inner, 'name')), start: time(first(b.inner, 'time')?.trim()), end: null } : null;
  };
  const all = (src: string, tag: string) => [...blocks(src, tag)].map(point).filter((p): p is RawPoint => !!p);
  const places = [...all(xml.replace(/<trk\b[\s\S]*?<\/trk\s*>/gi, '').replace(/<rte\b[\s\S]*?<\/rte\s*>/gi, ''), 'wpt')];
  // a route is a list of places to go through, in order
  if (!places.length) for (const r of blocks(xml, 'rte')) places.push(...all(r.inner, 'rtept'));
  const tracks: RawPoint[][] = [];
  for (const trk of blocks(xml, 'trk')) {
    const name = clean(first(trk.inner.replace(/<trkseg\b[\s\S]*?<\/trkseg\s*>/gi, ''), 'name'));
    for (const seg of blocks(trk.inner, 'trkseg')) {
      const pts = all(seg.inner, 'trkpt');
      if (pts.length) { if (name) pts[0] = { ...pts[0], name: pts[0].name ?? name }; tracks.push(pts); }
    }
  }
  const meta = first(xml, 'metadata');
  return { format: 'gpx', title: clean(meta ? first(meta, 'name') : null) ?? clean(first(first(xml, 'trk') ?? '', 'name')), places, tracks };
}

function parseKml(xml: string): ParsedFile {
  const coords = (text: string): [number, number][] => text.trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => ok(c[1], c[0])).map((c) => [c[1], c[0]]);
  const places: RawPoint[] = [];
  const tracks: RawPoint[][] = [];
  for (const pm of blocks(xml, 'Placemark')) {
    const name = clean(first(pm.inner, 'name'));
    const span = first(pm.inner, 'TimeSpan');
    const start = time((span ? first(span, 'begin') : first(first(pm.inner, 'TimeStamp') ?? '', 'when'))?.trim());
    const end = span ? time(first(span, 'end')?.trim()) : null;
    const pt = first(pm.inner, 'Point');
    const at = pt ? coords(first(pt, 'coordinates') ?? '')[0] : undefined;
    if (at) { places.push({ lat: at[0], lng: at[1], name, start, end }); continue; }
    for (const line of blocks(pm.inner, 'LineString')) {
      const pts = coords(first(line.inner, 'coordinates') ?? '').map(([lat, lng], i): RawPoint => ({ lat, lng, name: i === 0 ? name : null, start: null, end: null }));
      if (pts.length) tracks.push(pts);
    }
    for (const tr of blocks(pm.inner, 'gx:Track')) {
      const whens = [...blocks(tr.inner, 'when')].map((w) => time(w.inner.trim()));
      const pts = [...blocks(tr.inner, 'gx:coord')].map((c, i): RawPoint | null => { const [lng, lat] = c.inner.trim().split(/\s+/).map(Number); return ok(lat, lng) ? { lat, lng, name: i === 0 ? name : null, start: whens[i] ?? null, end: null } : null; }).filter((p): p is RawPoint => !!p);
      if (pts.length) tracks.push(pts);
    }
  }
  const doc = first(xml, 'Document');
  return { format: 'kml', title: clean(doc ? first(doc.replace(/<(Placemark|Folder)\b[\s\S]*?<\/\1\s*>/gi, ''), 'name') : null), places, tracks };
}

// ---- Google Maps Timeline: the export of the phone (Timeline.json), of Takeout (Semantic Location History), and raw Records.json ----

/** "48.85°, 2.35°", "geo:48.85,2.35" or { latitudeE7, longitudeE7 }. */
function latLng(v: any): [number, number] | null {
  if (typeof v === 'string') { const m = /(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)/.exec(v); return m && ok(Number(m[1]), Number(m[2])) ? [Number(m[1]), Number(m[2])] : null; }
  if (v && typeof v === 'object') {
    if (typeof v.latitudeE7 === 'number' && typeof v.longitudeE7 === 'number') { const lat = v.latitudeE7 / 1e7, lng = v.longitudeE7 / 1e7; return ok(lat, lng) ? [lat, lng] : null; }
    if (v.latLng !== undefined) return latLng(v.latLng);
  }
  return null;
}

/** Google's activity types ("FLYING", "IN_PASSENGER_VEHICLE", "in train"…) as a means of transport; `null`: none of ours (cycling, unknown). */
export function modeOf(type: unknown): TransportMode | null {
  const t = typeof type === 'string' ? type.toLowerCase().replace(/[\s_]+/g, ' ').replace(/^in /, '') : '';
  if (/fly|plane/.test(t)) return 'plane';
  if (/train|subway|tram|rail/.test(t)) return 'train';
  if (/bus/.test(t)) return 'bus';
  if (/ferry|boat|sail/.test(t)) return 'boat';
  if (/vehicle|car|taxi|motorcycl/.test(t)) return 'car';
  if (/walk|run|hik|on foot/.test(t)) return 'walk';
  return null;
}

function parseGoogle(data: any): ParsedFile | null {
  const places: RawPoint[] = [];
  const tracks: RawPoint[][] = [];
  const moves: Move[] = [];
  const move = (type: unknown, from: [number, number] | null, to: [number, number] | null, metres: unknown, start: unknown, end: unknown) => {
    const mode = modeOf(type), a = time(start), b = time(end);
    if (!mode || a === null || b === null || b < a) return;
    const m = Number(metres);
    const km = Number.isFinite(m) && m > 0 ? m / 1000 : from && to ? haversineKm({ lat: from[0], lng: from[1] }, { lat: to[0], lng: to[1] }) : 0;
    moves.push({ start: a, end: b, mode, km });
  };
  const visit = (at: [number, number] | null, name: unknown, start: unknown, end: unknown) => { if (at) places.push({ lat: at[0], lng: at[1], name: clean(typeof name === 'string' ? name : null), start: time(start), end: time(end) }); };
  // the phone's export: { semanticSegments: [...] } on Android, a bare list on iOS
  const segments = Array.isArray(data) ? data : Array.isArray(data?.semanticSegments) ? data.semanticSegments : null;
  if (segments) for (const s of segments) {
    if (s?.visit) visit(latLng(s.visit.topCandidate?.placeLocation), null, s.startTime, s.endTime);
    else if (s?.activity) move(s.activity.topCandidate?.type, latLng(s.activity.start), latLng(s.activity.end), s.activity.distanceMeters, s.startTime, s.endTime);
  }
  // Takeout, one file per month
  if (Array.isArray(data?.timelineObjects)) for (const o of data.timelineObjects) {
    const v = o?.placeVisit, a = o?.activitySegment;
    if (v) visit(latLng(v.location), v.location?.name, v.duration?.startTimestamp ?? Number(v.duration?.startTimestampMs), v.duration?.endTimestamp ?? Number(v.duration?.endTimestampMs));
    else if (a) move(a.activityType, latLng(a.startLocation), latLng(a.endLocation), a.distance, a.duration?.startTimestamp ?? Number(a.duration?.startTimestampMs), a.duration?.endTimestamp ?? Number(a.duration?.endTimestampMs));
  }
  // every recorded position
  if (Array.isArray(data?.locations)) {
    const pts: RawPoint[] = [];
    for (const l of data.locations) { const at = latLng(l); if (at) pts.push({ lat: at[0], lng: at[1], name: null, start: time(l.timestamp ?? Number(l.timestampMs)), end: null }); }
    if (pts.length) tracks.push(pts);
  }
  return segments || Array.isArray(data?.timelineObjects) || Array.isArray(data?.locations) ? { format: 'google', title: null, places, tracks, moves } : null;
}

/** What the file holds, or `null` when it is none of the formats read (or holds no position). */
export function parseFile(text: string, fileName = ''): ParsedFile | null {
  const head = text.slice(0, 2000).replace(/^﻿/, '').trimStart();
  let out: ParsedFile | null = null;
  if (head[0] === '{' || head[0] === '[') { try { out = parseGoogle(JSON.parse(text)); } catch { out = null; } }
  else if (/<gpx\b/i.test(head) || /\.gpx$/i.test(fileName)) out = parseGpx(text);
  else if (/<kml\b/i.test(head) || /\.kml$/i.test(fileName)) out = parseKml(text);
  if (!out || !(out.places.length + out.tracks.length)) return null;
  return { ...out, title: out.title ?? clean(fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')) };
}

// ---- from positions to steps ----

type Stay = RawPoint & { weight: number };
/** The day of a time, in UTC (what the files are written in): the same answer wherever the file is read. */
const dayOf = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString().slice(0, 10));

/** The places one stayed at along a recorded line: where it starts, where it ends, and where it stood still for a while. */
function staysOfTrack(track: RawPoint[]): Stay[] {
  if (track.some((p) => p.start === null)) return track.length > 1 ? [{ ...track[0], weight: 0 }, { ...track.at(-1)!, weight: 0 }] : track.map((p) => ({ ...p, weight: 0 }));
  const groups: RawPoint[][] = [];
  for (const p of track) {
    const g = groups.at(-1);
    if (g && haversineKm(g[0], p) <= STAY_KM / 5) g.push(p); else groups.push([p]);
  }
  return groups
    .map((g): Stay => ({ ...g[0], end: g.at(-1)!.start, weight: g.at(-1)!.start! - g[0].start! }))
    .filter((s, i) => i === 0 || i === groups.length - 1 || s.weight >= STAY_MS);
}

/** Consecutive stays within `km` of each other become one: from the first arrival to the last departure, named after the longest. */
function merge(stays: Stay[], km: number): Stay[] {
  const out: Stay[] = [];
  for (const s of stays) {
    const last = out.at(-1);
    if (!last || haversineKm(last, s) > km) { out.push({ ...s }); continue; }
    const longer = s.weight > last.weight;
    out[out.length - 1] = {
      lat: longer ? s.lat : last.lat, lng: longer ? s.lng : last.lng, name: (longer ? s.name : last.name) ?? last.name ?? s.name,
      start: last.start ?? s.start, end: s.end ?? s.start ?? last.end, weight: Math.max(last.weight, s.weight),
    };
  }
  return out;
}

/** Whether any position of the file carries a time (the file can then be narrowed to some dates). */
export const hasTimes = (p: ParsedFile): boolean => (p.places.length ? p.places : p.tracks.flat()).some((x) => x.start !== null);
/** First and last day of the file, as dates; `null` without times. */
export function daysOfFile(p: ParsedFile): { from: string; to: string } | null {
  let a = Infinity, b = -Infinity;
  for (const x of p.places.length ? p.places : p.tracks.flat()) { if (x.start !== null) { a = Math.min(a, x.start); b = Math.max(b, x.end ?? x.start); } }
  return a === Infinity ? null : { from: dayOf(a)!, to: dayOf(b)! };
}

/** How one mostly travelled between two times: the means that covered the most distance, and the time spent on it. */
function legBetween(moves: Move[], from: number, to: number): Pick<FileStep, 'transport' | 'transportMinutes'> {
  const by = new Map<TransportMode, { km: number; ms: number }>();
  for (const m of moves) {
    if (m.start < from - 60_000 || m.start > to + 60_000) continue;
    const x = by.get(m.mode) ?? { km: 0, ms: 0 };
    by.set(m.mode, { km: x.km + m.km, ms: x.ms + (m.end - m.start) });
  }
  let best: [TransportMode, { km: number; ms: number }] | null = null;
  for (const e of by) if (!best || e[1].km > best[1].km) best = e;
  return best ? { transport: best[0], transportMinutes: Math.max(1, Math.round(best[1].ms / 60_000)) } : {};
}

/**
 * Stays as the steps of one trip: gathered by `km`, wider while there are more than `MAX_FILE_STEPS`; `keep`
 * can drop some of the gathered stays (a stopover). With `moves`, each step says how one came from the one before.
 */
function stepsOfStays(stays: Stay[], km: number, moves: Move[] = [], keep: (stays: Stay[]) => Stay[] = (s) => s): FileStep[] {
  stays = keep(merge(stays, km));
  while (stays.length > MAX_FILE_STEPS) { km = Math.max(km, STAY_KM / 2) * 2; stays = merge(stays, km); }
  const steps: FileStep[] = [];
  stays.forEach((s, i) => {
    const arriveDate = dayOf(s.start);
    const leaveDate = dayOf(s.end ?? s.start);
    const prev = stays[i - 1];
    const leg = prev && prev.start !== null && s.start !== null && moves.length ? legBetween(moves, prev.end ?? prev.start, s.start) : {};
    // back where one already stayed (the hotel between two outings): the very same point, not one a street away
    const before = s.name ? undefined : steps.find((x) => !x.name && haversineKm(x, s) <= SAME_PLACE_KM);
    steps.push({ name: s.name, lat: before?.lat ?? Math.round(s.lat * 1e5) / 1e5, lng: before?.lng ?? Math.round(s.lng * 1e5) / 1e5, arriveDate, leaveDate, ...leg });
  });
  return steps;
}

/**
 * The steps of the trip a file gives, between two days when asked (`from`, `to`: dates, both included).
 * Named places are steps as they are; a Timeline's visits and a recorded line are gathered into stays of about a
 * town; at most `MAX_FILE_STEPS`, neighbours merging further when there are more.
 */
export function stepsFrom(p: ParsedFile, range: { from?: string; to?: string } = {}): FileStep[] {
  const inRange = (x: RawPoint) => {
    if (x.start === null) return true;
    return !(range.from && dayOf(x.end ?? x.start)! < range.from) && !(range.to && dayOf(x.start)! > range.to);
  };
  const named = p.places.length > 0;
  let stays: Stay[] = named
    ? p.places.filter(inRange).map((x) => ({ ...x, weight: x.start !== null && x.end !== null ? x.end - x.start : 0 }))
    : p.tracks.flatMap((t) => staysOfTrack(t.filter(inRange)));
  if (stays.length && stays.every((s) => s.start !== null)) stays = [...stays].sort((a, b) => a.start! - b.start!);
  // a Timeline lists every shop and street: gathered by town. Named places of a GPX or KML are kept apart.
  return stepsOfStays(stays, p.format === 'google' || !named ? STAY_KM : 0.2, p.moves);
}

// ---- a whole history cut into trips ----

/** A trip found in a history: a period spent away from home. `minor`: over within the day. */
export type FileTrip = { start: string; end: string; days: number; minor: boolean; steps: FileStep[] };
/** Away = farther than this from every home (the Immich import's default). */
export const AWAY_KM = 100;
/** A trip ends after this long without any position (the phone was off, or the history paused). */
const TRIP_GAP_MS = 4 * 86_400_000;
/** A stopover: under this long in a place, this far from where one comes from and from where one goes next. */
const STOPOVER_MS = 12 * 3600_000;
const STOPOVER_KM = 500;

/**
 * The stays of a trip without its stopovers (an airport where one changes planes): short stays far from both
 * the stay before and the one after, home standing for those at the two ends. The trip keeps at least one stay.
 */
function withoutStopovers(stays: Stay[], homes: { lat: number; lng: number }[]): Stay[] {
  const fromHome = (s: Stay) => Math.min(...homes.map((h) => haversineKm(h, s)));
  const spent = (s: Stay) => (s.end ?? s.start!) - s.start!;
  const kept = stays.filter((s, i) => {
    if (spent(s) >= STOPOVER_MS) return true;
    const before = i > 0 ? haversineKm(stays[i - 1], s) : fromHome(s);
    const after = i < stays.length - 1 ? haversineKm(stays[i + 1], s) : fromHome(s);
    return before < STOPOVER_KM || after < STOPOVER_KM;
  });
  return kept.length ? kept : stays;
}

/**
 * Every trip of a dated history (a Timeline), oldest first: the stays farther than `awayKm` from every home,
 * from leaving home to coming back. A stay near a home ends the trip; time spent away under two hours in all
 * (a stray position) is no trip. A stopover on the way is no step; the trip's dates still count it.
 */
export function tripsFrom(p: ParsedFile, homes: { lat: number; lng: number }[], awayKm = AWAY_KM): FileTrip[] {
  if (!homes.length) return [];
  const stays: Stay[] = (p.places.length
    ? p.places.map((x): Stay => ({ ...x, weight: x.start !== null && x.end !== null ? x.end - x.start : 0 }))
    : p.tracks.flatMap((t) => (t.every((x) => x.start !== null) ? staysOfTrack(t) : []))
  ).filter((s) => s.start !== null).sort((a, b) => a.start! - b.start!);
  const trips: FileTrip[] = [];
  let run: Stay[] = [];
  const close = () => {
    if (run.reduce((ms, s) => ms + s.weight, 0) >= STAY_MS) {
      const steps = stepsOfStays(run, STAY_KM, p.moves, (s) => withoutStopovers(s, homes));
      const start = dayOf(run[0].start)!, end = run.reduce((d, s) => { const e = dayOf(s.end ?? s.start)!; return e > d ? e : d; }, start);
      const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
      trips.push({ start, end, days, minor: days < 2, steps });
    }
    run = [];
  };
  for (const s of stays) {
    if (homes.some((h) => haversineKm(h, s) <= awayKm)) { close(); continue; }
    const last = run.at(-1);
    if (last && s.start! - (last.end ?? last.start!) > TRIP_GAP_MS) close();
    run.push(s);
  }
  close();
  return trips;
}

type Ring = [number, number][];
type CountryShapes = { features: { properties: unknown; geometry: { type: string; coordinates?: unknown } | null }[] };
const inRing = (ring: Ring, lng: number, lat: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** ISO code of the country whose outline (the globe's) holds the point; `null` at sea or without outlines. */
export function countryOf(shapes: CountryShapes | null, lat: number, lng: number): string | null {
  for (const f of shapes?.features ?? []) {
    const g = f.geometry;
    const polys = (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []) as Ring[][];
    if (polys.some((rings) => rings.length > 0 && inRing(rings[0], lng, lat) && !rings.slice(1).some((h) => inRing(h, lng, lat)))) return (f.properties as { code?: string } | null)?.code ?? null;
  }
  return null;
}
