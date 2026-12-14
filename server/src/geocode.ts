import type { Hono } from 'hono';
import { viewerOf } from './auth.ts';
import { fail, type Ctx } from './app.ts';
import { countryAt } from './countries.ts';
import { haversineKm } from './geo.ts';
import { langOf, m } from './i18n.ts';
import type { Geocoder, Place, PlaceNamer } from './types.ts';

const CACHE_TTL_MS = 24 * 3600_000;
const CACHE_MAX = 500;
const TIMEOUT_MS = 5_000;
const LIMIT_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
/** Places asked upstream, and places given: the spare ones make up for the look-alikes dropped. */
const ASKED = 10;
const GIVEN = 6;
/** Two results with the same name and label this close are one place (a city, its commune, its district…). */
const SAME_PLACE_KM = 50;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** What a trip step is never set on: streets and paths, buildings, shops, offices, plots of land that only share a town's name. */
const NOT_A_PLACE = new Set(['highway', 'building', 'shop', 'office', 'craft', 'landuse']);

function toPlace(f: any): Place | null {
  if (NOT_A_PLACE.has(str(f?.properties?.osm_key))) return null;
  const [lng, lat] = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates : [];
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const p = f.properties ?? {};
  const name = str(p.name) || str(p.city) || str(p.state) || str(p.country);
  if (!name) return null;
  const label = [str(p.city), str(p.state), str(p.country)].filter((x, i, all) => x && x !== name && all.indexOf(x) === i).join(', ');
  return { name, label, lat, lng, countryCode: countryAt(lat, lng) };
}

/**
 * A place is listed once. Upstream gives a city several times (the city, its administrative area, its district…),
 * all reading the same in the list but a few kilometres apart: choosing "the same place" twice then gave two points.
 * The first of them, the best ranked, is kept.
 */
function distinct(places: Place[]): Place[] {
  const kept: Place[] = [];
  for (const p of places) {
    if (!kept.some((k) => k.name === p.name && k.label === p.label && haversineKm(k, p) < SAME_PLACE_KM)) kept.push(p);
  }
  return kept;
}

/** Place search through a Photon server (https://photon.komoot.io by default). Only the query text and language are sent upstream. */
export function photonGeocoder(opts: { baseUrl: string; fetch?: typeof fetch; now?: () => number; fallback?: Geocoder }): Geocoder {
  const { baseUrl, fetch: doFetch = fetch, now = () => Date.now(), fallback } = opts;
  const cache = new Map<string, { at: number; places: Place[] }>();
  const first = resting(now);
  const keep = (key: string, places: Place[]) => {
    cache.set(key, { at: now(), places });
    // Oldest entries first (insertion order): keep the cache bounded.
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    return places;
  };
  const ask = async (query: string, lang: 'fr' | 'en'): Promise<Place[]> => {
    const url = `${baseUrl.replace(/\/+$/, '')}/api?q=${encodeURIComponent(query.toLowerCase())}&lang=${lang}&limit=${ASKED}`;
    const res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`photon answered ${res.status}`);
    const data: any = await res.json();
    return distinct((Array.isArray(data?.features) ? data.features : []).map(toPlace).filter((p: Place | null): p is Place => !!p)).slice(0, GIVEN);
  };
  return async (q, lang) => {
    const query = q.trim();
    const key = `${lang}\n${query.toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_TTL_MS) return hit.places;
    cache.delete(key);
    if (!fallback) return keep(key, await ask(query, lang));
    return keep(key, await first.or(() => ask(query, lang), () => fallback(query, lang)));
  };
}

/** How long a server that did not answer is left alone: meanwhile the second one is asked straight away. */
const REST_MS = 60_000;

/** Asks a first server, and a second one when the first fails; a first server that failed is not asked again for a minute. */
function resting(now: () => number) {
  let until = 0;
  return {
    or: async <T>(ask: () => Promise<T>, other: () => Promise<T>): Promise<T> => {
      if (now() < until) return other();
      try { return await ask(); } catch { until = now() + REST_MS; return other(); }
    },
  };
}

/**
 * A Nominatim server (https://nominatim.openstreetmap.org), asked when the Photon server does not answer: the same
 * things are sent to it, and nothing else. One request at a time, a second apart, as its usage policy asks.
 */
export function nominatim(opts: { baseUrl: string; fetch?: typeof fetch; gapMs?: number }): { search: Geocoder; name: PlaceNamer } {
  const { baseUrl, fetch: doFetch = fetch, gapMs = 1_000 } = opts;
  const root = baseUrl.replace(/\/+$/, '');
  let line: Promise<unknown> = Promise.resolve();
  const get = (path: string): Promise<any> => {
    const turn = line.then(async () => {
      const res = await doFetch(`${root}${path}`, { headers: { 'User-Agent': 'Globrr (https://github.com/nathan71370/globrr)' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`nominatim answered ${res.status}`);
      return res.json();
    });
    line = turn.catch(() => {}).then(() => new Promise((r) => setTimeout(r, gapMs)));
    return turn;
  };
  return {
    search: async (q, lang) => {
      const data = await get(`/search?q=${encodeURIComponent(q.trim().toLowerCase())}&format=jsonv2&addressdetails=1&limit=${ASKED}&accept-language=${lang}`);
      const features = (Array.isArray(data) ? data : []).map((r: any) => {
        const a = r?.address ?? {};
        return { geometry: { coordinates: [Number(r?.lon), Number(r?.lat)] }, properties: { osm_key: r?.category, name: r?.name, city: str(a.city) || str(a.town) || str(a.village), state: a.state, country: a.country } };
      });
      return distinct(features.map(toPlace).filter((p: Place | null): p is Place => !!p)).slice(0, GIVEN);
    },
    name: async (lat, lng, lang) => {
      const data = await get(`/reverse?lat=${coarse(lat)}&lon=${coarse(lng)}&format=jsonv2&zoom=10&accept-language=${lang}`);
      const a = data?.address ?? {};
      const town = str(a.city) || str(a.town) || str(a.village) || str(a.municipality) || str(a.county) || str(a.state) || str(a.country);
      return town.slice(0, 120) || null;
    },
  };
}

/** To 0.01° (about 1 km): what is asked upstream never pinpoints an address. */
const coarse = (deg: number) => Math.round(deg * 100) / 100 || 0;

/**
 * The town a position is in, through a Photon server's reverse search. Only the position, rounded to about a
 * kilometre, and the language are sent upstream.
 */
export function photonNamer(opts: { baseUrl: string; fetch?: typeof fetch; now?: () => number; retryMs?: number; fallback?: PlaceNamer }): PlaceNamer {
  const { baseUrl, fetch: doFetch = fetch, now = () => Date.now() } = opts;
  const { retryMs = 500, fallback } = opts;
  const first = resting(now);
  const cache = new Map<string, { at: number; name: string | null }>();
  /** the positions being asked: the same one asked twice at once is one request */
  const asking = new Map<string, Promise<string | null>>();
  const ask = async (la: number, lo: number, lang: string): Promise<string | null> => {
    const res = await doFetch(`${baseUrl.replace(/\/+$/, '')}/reverse?lat=${la}&lon=${lo}&lang=${lang}&limit=1`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`photon answered ${res.status}`);
    const data: any = await res.json();
    const p = data?.features?.[0]?.properties ?? {};
    // the nearest thing is often a street or a house: its town is what names a step
    const town = str(p.city) || (str(p.osm_key) === 'place' ? str(p.name) : '') || str(p.county) || str(p.state) || str(p.country);
    // an administrative suffix is not part of a town's name (« Grand Baie VCA, West »: a village council area)
    return town.replace(/\s+VCA\b.*$/, '').slice(0, 120) || null;
  };
  return (lat, lng, lang) => {
    const la = coarse(lat), lo = coarse(lng);
    const key = `${lang}\n${la},${lo}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_TTL_MS) return Promise.resolve(hit.name);
    cache.delete(key);
    let going = asking.get(key);
    if (!going) {
      // a public server turns a burst away now and then: one more try, a moment later
      const twice = () => ask(la, lo, lang).catch(() => new Promise((r) => setTimeout(r, retryMs)).then(() => ask(la, lo, lang)));
      going = (fallback ? first.or(twice, () => fallback(la, lo, lang)) : twice()).then((name) => {
        cache.set(key, { at: now(), name });
        while (cache.size > CACHE_MAX * 4) cache.delete(cache.keys().next().value!);
        return name;
      }).finally(() => asking.delete(key));
      asking.set(key, going);
    }
    return going;
  };
}

/** Positions named in one request, and by one member in a minute. */
const NAMES_MAX = 60;
const NAMES_PER_MINUTE = 300;
const NAMES_AT_ONCE = 2;

export function registerGeocode(app: Hono, ctx: Ctx): void {
  /** request times of each member over the last minute */
  const recent = new Map<number, number[]>();
  const allowed = (userId: number): boolean => {
    const t = ctx.now();
    const times = (recent.get(userId) ?? []).filter((x) => t - x < WINDOW_MS);
    if (times.length >= LIMIT_PER_MINUTE) { recent.set(userId, times); return false; }
    times.push(t);
    recent.set(userId, times);
    if (recent.size > 1000) for (const [id, xs] of recent) if (xs.every((x) => t - x >= WINDOW_MS)) recent.delete(id);
    return true;
  };

  /** positions named for each member over the last minute: [time, how many] */
  const named = new Map<number, [number, number][]>();

  // The towns of some positions (the steps of an imported file); `null` where nothing is known, or upstream failed.
  app.post('/api/geocode/names', async (c) => {
    if (!ctx.placeNamer) return fail(c, 503, 'geocoder', m('La recherche de lieux n’est pas disponible.', 'Place search is not available.'));
    const b: any = await c.req.json().catch(() => null);
    const points: any[] = Array.isArray(b?.points) ? b.points : [];
    const ok = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
    if (points.length < 1 || points.length > NAMES_MAX || !points.every((p) => p && ok(p.lat, 90) && ok(p.lng, 180))) {
      return fail(c, 400, 'requete_invalide', m(`Donne entre 1 et ${NAMES_MAX} positions.`, `Give between 1 and ${NAMES_MAX} positions.`));
    }
    const userId = viewerOf(c).userId;
    const t = ctx.now();
    const past = (named.get(userId) ?? []).filter(([at]) => t - at < WINDOW_MS);
    if (past.reduce((n, [, k]) => n + k, 0) + points.length > NAMES_PER_MINUTE) return fail(c, 429, 'trop_de_requetes', m('Trop de recherches, réessaie dans une minute.', 'Too many searches, try again in a minute.'));
    named.set(userId, [...past, [t, points.length]]);
    const lang = langOf(c);
    const names: (string | null)[] = Array(points.length).fill(null);
    let failed: string | null = null;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(NAMES_AT_ONCE, points.length) }, async () => {
      while (next < points.length) {
        const i = next++;
        try { names[i] = await ctx.placeNamer!(points[i].lat, points[i].lng, lang); } catch (err) { failed = err instanceof Error ? err.message : 'failed'; }
      }
    }));
    // Upstream trouble only: the status or error message, never the positions or the member.
    if (failed) console.error(`geocoder: ${failed}`);
    return c.json({ names });
  });

  app.get('/api/geocode', async (c) => {
    if (!ctx.geocoder) return fail(c, 503, 'geocoder', m('La recherche de lieux n’est pas disponible.', 'Place search is not available.'));
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2 || q.length > 100) return fail(c, 400, 'requete_invalide', m('Saisis entre 2 et 100 caractères.', 'Enter between 2 and 100 characters.'));
    if (!allowed(viewerOf(c).userId)) return fail(c, 429, 'trop_de_requetes', m('Trop de recherches, réessaie dans une minute.', 'Too many searches, try again in a minute.'));
    try {
      return c.json({ places: await ctx.geocoder(q, langOf(c)) });
    } catch (err) {
      // Upstream trouble only: the status or error message, never the query or the member.
      console.error(`geocoder: ${err instanceof Error ? err.message : 'failed'}`);
      return fail(c, 503, 'geocoder', m('La recherche de lieux ne répond pas.', 'Place search is not responding.'));
    }
  });
}
