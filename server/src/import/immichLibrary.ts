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
// - A wrong key: 401 `{"message":"Invalid API key"}`; a key without `asset.read`: 403
//   `{"message":"Missing required permission: asset.read"}`.
// The key travels in the `x-api-key` header only, never in an address, and is never kept or logged.
import { BlockedAddress, type SafeFetch } from '../albums/safeFetch.ts';
import { fetchJson, NotJson, type Budget } from '../albums/json.ts';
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
const MAX_BUCKET_BYTES = 32 * 1024 * 1024;
const MAX_LIST_BYTES = 2 * 1024 * 1024;
/** A month of a large library can take a while to come. */
const REQUEST_TIMEOUT_MS = 60_000;
/** Months read at the same time. */
const PARALLEL = 3;
const MIN_MAJOR = 2;
/** What an HTTP header value may hold (and an Immich key is made of). */
const HEADER_SAFE = /^[\x21-\x7e]{1,512}$/;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const label = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);

/** One month in columns: its geotagged photos as points, and how many photos it held. */
function fromBucket(b: any): { points: PhotoPoint[]; read: number } {
  if (!b || typeof b !== 'object' || !Array.isArray(b.id)) throw new LibraryFailure('not_immich');
  const n = b.id.length;
  if (n === 0) return { points: [], read: 0 };
  // No coordinate columns although asked for: not a timeline this reader knows.
  if (!Array.isArray(b.latitude) || !Array.isArray(b.longitude)) throw new LibraryFailure('not_immich');
  const col = (name: string): unknown[] => (Array.isArray(b[name]) ? b[name] : []);
  const [created, offset, lat, lng, city, trashed] = [col('fileCreatedAt'), col('localOffsetHours'), b.latitude, b.longitude, col('city'), col('isTrashed')];
  const points: PhotoPoint[] = [];
  for (let i = 0; i < n; i++) {
    const la = num(lat[i]);
    const lo = num(lng[i]);
    const iso = isoDate(created[i]);
    if (la === null || lo === null || !iso || trashed[i] === true) continue;
    const off = num(offset[i]);
    const t = Date.parse(iso) + (off !== null && Math.abs(off) <= 15 ? off * 3_600_000 : 0);
    // Immich names the country in English; the step's country is worked out from its position instead.
    points.push({ t, lat: la, lng: lo, city: label(city[i]), country: null });
  }
  return { points, read: n };
}

function codeOf(err: unknown, signal: AbortSignal): LibraryError {
  if (err instanceof LibraryFailure) return err.code;
  if (err instanceof BlockedAddress) return 'blocked';
  if (err instanceof NotJson) return 'not_immich';
  if (signal.aborted || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))) return 'timeout';
  return 'unreachable';
}

/** A refusal of the timeline, as an error code. */
async function refusal(res: Response): Promise<LibraryFailure> {
  if (res.status === 403) {
    // Immich answers its refusals in JSON; anything else is a firewall or CDN in front of it.
    const body: unknown = await res.json().catch(() => null);
    return new LibraryFailure(body && typeof body === 'object' ? 'forbidden' : 'unreachable');
  }
  await res.body?.cancel().catch(() => {});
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
  limits?: { maxPoints?: number; budgetBytes?: number };
}): Promise<PhotoPoint[]> {
  const { origin, fetch, signal, onProgress } = opts;
  const maxPoints = opts.limits?.maxPoints ?? MAX_POINTS;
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
    if (!version.ok) {
      await version.res.body?.cancel().catch(() => {});
      throw new LibraryFailure(version.res.status >= 500 ? 'unreachable' : 'not_immich');
    }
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
    let next = 0;
    const worker = async () => {
      while (next < months.length && points.length < maxPoints) {
        const { timeBucket } = months[next++];
        const { points: found, read } = fromBucket(await timeline('bucket', [['order', 'desc'], ['timeBucket', timeBucket]], MAX_BUCKET_BYTES));
        for (const p of found) points.push(p);
        done += read;
        total = Math.max(total, done);
        onProgress(done, total);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    return points;
  } catch (err) {
    const code = codeOf(err, signal);
    stop.abort();
    throw new LibraryFailure(code);
  }
}
