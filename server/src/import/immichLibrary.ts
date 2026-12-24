// The time and place of every geotagged photo of an Immich library, read with the owner's API key.
//
// Checked in Immich's source (2.7, 3.4 and 4.0-rc) and live on demo.immich.app (3.4.2):
// - GET /api/server/version (public): `{ major, minor, patch }`. Read first, without the key, so the
//   key only goes to a server that answers like Immich. Before 2.0 the timeline had another shape.
// - GET /api/timeline/buckets (permission `asset.read`): `[{ timeBucket: 'YYYY-MM-DD', count }]`, one per
//   month of local capture time, for the key's owner only (no partners, no trash, archive included).
// - GET /api/timeline/bucket?timeBucket=… (`asset.read`): one month, in columns (`id[]`,
//   `fileCreatedAt[]` in UTC without zone, `localOffsetHours[]`, `city[]`, `country[]` and, with
//   `withCoordinates=true`, `latitude[]`/`longitude[]`). A month comes whole, there are no pages.
// - `hasCoordinates=true` keeps only geotagged photos from 4.0 on; older versions ignore it (unknown
//   query parameters are dropped), so photos without a position are skipped here as well.
// - A proxy or CDN in front (Cloudflare's `cf-mitigated` header, or a 403/503 HTML page) is `proxy`.
// - A wrong key: 401 `{"message":"Invalid API key"}`; a key without `asset.read`: 403
//   `{"message":"Missing required permission: asset.read"}`.
// - `localOffsetHours` is computed by Immich from the local capture time it stored; when it is missing
//   or absurd, the offset is guessed from the longitude (15° an hour), so day labels stay sensible.
// - `country` is an English GeoNames name: mapped to an ISO code through the country list when the
//   name is known (Immich's reverse geocoding is finer than Globrr's simplified outlines near borders).
// A month above MAX_BUCKET_BYTES is skipped and counted, not fatal; the whole scan past BUDGET_BYTES
// fails as `too_large`.
// The key travels in the `x-api-key` header only, never in an address, and is never kept or logged.
import { BlockedAddress, TooLarge, type SafeFetch } from '../albums/safeFetch.ts';
import { BudgetSpent, fetchJson, NotJson, type Budget } from '../albums/json.ts';
import { countryCodeOfName } from '../countries.ts';
import { isoDate } from '../albums/index.ts';
import type { ImportError } from '../types.ts';
import type { PhotoPoint } from './group.ts';

export type LibraryError = ImportError;

export class LibraryFailure extends Error {
  code: LibraryError;
  constructor(code: LibraryError) {
    super(`immich library ${code}`);
    this.name = 'LibraryFailure';
    this.code = code;
  }
}

/** Points kept at most: the newest months are read first, older ones are left out past this. */
const MAX_POINTS = 300_000;
/** Bytes read at most for one scan, for one month, for the list of months. */
const BUDGET_BYTES = 512 * 1024 * 1024;
const MAX_BUCKET_BYTES = 8 * 1024 * 1024;
const MAX_LIST_BYTES = 2 * 1024 * 1024;
/** A month of a large library can take a while to come. */
const REQUEST_TIMEOUT_MS = 60_000;
/** Months read at the same time. */
const PARALLEL = 2;
const MIN_MAJOR = 2;
/** What an HTTP header value may hold (and an Immich key is made of). */
const HEADER_SAFE = /^[\x21-\x7e]{1,512}$/;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** At most `n` characters (code points: an emoji is never cut in half). */
export const cut = (s: string, n: number): string => (s.length <= n ? s : [...s].slice(0, n).join(''));
const label = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? cut(v.trim(), 120) : null);

/** Hours between local and UTC time for a photo: Immich's own when sensible, else guessed from the longitude (15° an hour). */
export function offsetHours(given: unknown, lng: number): number {
  const g = num(given);
  return g !== null && Math.abs(g) <= 15 ? g : Math.round(lng / 15);
}

/** One month in columns: its geotagged photos as points, and how many photos it held. */
function fromBucket(b: any): { points: PhotoPoint[]; read: number } {
  if (!b || typeof b !== 'object' || !Array.isArray(b.id)) throw new LibraryFailure('not_immich');
  const n = b.id.length;
  if (n === 0) return { points: [], read: 0 };
  // No coordinate columns although asked for: not a timeline this reader knows.
  if (!Array.isArray(b.latitude) || !Array.isArray(b.longitude)) throw new LibraryFailure('not_immich');
  const col = (name: string): unknown[] => (Array.isArray(b[name]) ? b[name] : []);
  const [created, offset, lat, lng, city, country, trashed] = [col('fileCreatedAt'), col('localOffsetHours'), b.latitude, b.longitude, col('city'), col('country'), col('isTrashed')];
  const points: PhotoPoint[] = [];
  for (let i = 0; i < n; i++) {
    const la = num(lat[i]);
    const lo = num(lng[i]);
    const iso = isoDate(created[i]);
    if (la === null || lo === null || !iso || trashed[i] === true) continue;
    const utc = Date.parse(iso);
    const off = offsetHours(offset[i], lo);
    points.push({ t: utc + off * 3_600_000, utc, lat: la, lng: lo, city: label(city[i]), country: countryCodeOfName(country[i]) });
  }
  return { points, read: n };
}

export function codeOf(err: unknown, signal: AbortSignal): LibraryError {
  if (err instanceof LibraryFailure) return err.code;
  if (err instanceof BlockedAddress) return 'blocked';
  if (err instanceof NotJson) return 'not_immich';
  if (err instanceof BudgetSpent) return 'too_large';
  if (signal.aborted || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))) return 'timeout';
  return 'unreachable';
}

/**
 * What a refusal's body is: Immich answers in JSON; an HTML page on a 403 or 503 (or Cloudflare's
 * `cf-mitigated` header on any answer) is a proxy or CDN in front of it. The body is read (bounded by the
 * guarded fetch) only for those two statuses.
 */
async function bodyKind(res: Response): Promise<'json' | 'proxy' | 'other'> {
  if (res.headers.has('cf-mitigated')) {
    await res.body?.cancel().catch(() => {});
    return 'proxy';
  }
  if (res.status !== 403 && res.status !== 503) {
    await res.body?.cancel().catch(() => {});
    return 'other';
  }
  const text = await res.text().catch(() => '');
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === 'object') return 'json';
  } catch { /* not JSON */ }
  return /^\s*</.test(text) || /html/i.test(res.headers.get('content-type') ?? '') ? 'proxy' : 'other';
}

/** A refusal of the version check, as an error code. */
export async function versionRefusal(res: Response): Promise<LibraryFailure> {
  if ((await bodyKind(res)) === 'proxy') return new LibraryFailure('proxy');
  return new LibraryFailure(res.status >= 500 ? 'unreachable' : 'not_immich');
}

/** A refusal of the timeline, as an error code. */
export async function refusal(res: Response): Promise<LibraryFailure> {
  const kind = await bodyKind(res);
  if (kind === 'proxy') return new LibraryFailure('proxy');
  if (res.status === 403) return new LibraryFailure(kind === 'json' ? 'forbidden' : 'unreachable');
  if (res.status === 401) return new LibraryFailure('unauthorized');
  return new LibraryFailure(res.status === 400 || res.status === 404 ? 'not_immich' : 'unreachable');
}

export async function readLibrary(opts: {
  origin: string;
  apiKey: string;
  fetch: SafeFetch;
  signal: AbortSignal;
  onProgress(done: number, total: number | null): void;
  /** tests make these smaller */
  limits?: { maxPoints?: number; budgetBytes?: number; bucketBytes?: number };
}): Promise<{ points: PhotoPoint[]; skippedMonths: number }> {
  const { origin, fetch, signal, onProgress } = opts;
  const maxPoints = opts.limits?.maxPoints ?? MAX_POINTS;
  const bucketBytes = opts.limits?.bucketBytes ?? MAX_BUCKET_BYTES;
  if (!HEADER_SAFE.test(opts.apiKey)) throw new LibraryFailure('unauthorized');
  const headers = { 'x-api-key': opts.apiKey };
  // The first failure stops the requests still running.
  const stop = new AbortController();
  const budget: Budget = { signal: AbortSignal.any([signal, stop.signal]), left: opts.limits?.budgetBytes ?? BUDGET_BYTES };
  const timeline = async (path: string, params: [string, string][], cap: number): Promise<unknown> => {
    const q = new URLSearchParams([['withCoordinates', 'true'], ['hasCoordinates', 'true'], ...params]);
    const out = await fetchJson(fetch, `${origin}/api/timeline/${path}?${q}`, budget, { cap, headers, timeoutMs: REQUEST_TIMEOUT_MS });
    if (!out.ok) throw await refusal(out.res);
    return out.value;
  };

  try {
    const version = await fetchJson(fetch, `${origin}/api/server/version`, budget, { cap: 64 * 1024 });
    if (!version.ok) throw await versionRefusal(version.res);
    const major = num((version.value as any)?.major);
    if (major === null || major < MIN_MAJOR) throw new LibraryFailure('not_immich');

    const list = await timeline('buckets', [['order', 'desc']], MAX_LIST_BYTES);
    if (!Array.isArray(list)) throw new LibraryFailure('not_immich');
    const months = list
      .filter((b) => typeof b?.timeBucket === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.timeBucket) && (num(b.count) ?? 0) > 0)
      .map((b) => ({ timeBucket: b.timeBucket as string, count: b.count as number }))
      .sort((a, b) => b.timeBucket.localeCompare(a.timeBucket));
    let total = months.reduce((s, b) => s + b.count, 0);
    let done = 0;
    onProgress(done, total);

    const points: PhotoPoint[] = [];
    let skippedMonths = 0;
    let next = 0;
    const worker = async () => {
      while (next < months.length && points.length < maxPoints) {
        const { timeBucket, count } = months[next++];
        let body: unknown;
        try {
          body = await timeline('bucket', [['order', 'desc'], ['timeBucket', timeBucket]], bucketBytes);
        } catch (err) {
          if (!(err instanceof TooLarge)) throw err;
          // One month too large to hold: left out, the rest of the library still counts.
          skippedMonths++;
          done += count;
          onProgress(done, total);
          continue;
        }
        const { points: found, read } = fromBucket(body);
        for (const p of found) points.push(p);
        done += read;
        total = Math.max(total, done);
        onProgress(done, total);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return { points, skippedMonths };
  } catch (err) {
    const code = codeOf(err, signal);
    stop.abort();
    throw new LibraryFailure(code);
  }
}
