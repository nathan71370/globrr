import type { Hono } from 'hono';
import { viewerOf } from './auth.ts';
import { fail, type Ctx } from './app.ts';
import { countryAt } from './countries.ts';
import { haversineKm } from './geo.ts';
import { langOf, m } from './i18n.ts';
import type { Geocoder, Place } from './types.ts';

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
export function photonGeocoder(opts: { baseUrl: string; fetch?: typeof fetch; now?: () => number }): Geocoder {
  const { baseUrl, fetch: doFetch = fetch, now = () => Date.now() } = opts;
  const cache = new Map<string, { at: number; places: Place[] }>();
  return async (q, lang) => {
    const query = q.trim();
    const key = `${lang}\n${query.toLowerCase()}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_TTL_MS) return hit.places;
    cache.delete(key);
    const url = `${baseUrl.replace(/\/+$/, '')}/api?q=${encodeURIComponent(query.toLowerCase())}&lang=${lang}&limit=${ASKED}`;
    const res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`photon answered ${res.status}`);
    const data: any = await res.json();
    const places = distinct((Array.isArray(data?.features) ? data.features : []).map(toPlace).filter((p: Place | null): p is Place => !!p)).slice(0, GIVEN);
    cache.set(key, { at: now(), places });
    // Oldest entries first (insertion order): keep the cache bounded.
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    return places;
  };
}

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
