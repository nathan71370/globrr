// A member's own Immich library, read with the API key they chose to keep in Globrr (library.ts): the photos
// taken during a trip show on that trip without any album to make.
//
// Same endpoints as the import (import/immichLibrary.ts), checked in Immich's source (2.7, 3.4, 4.0-rc):
// - GET /api/timeline/buckets and /api/timeline/bucket (permission `asset.read`), with `visibility=timeline`:
//   the key's owner only, no partners, nothing archived, hidden, locked or in the trash. Archiving a photo in
//   Immich therefore takes it out of Globrr.
// - GET /api/assets/:id/thumbnail?size=thumbnail|preview (permission `asset.view`); never the original file.
// Only geotagged photos are kept (screenshots and scanned papers have no position), and no video.
// The key travels in the `x-api-key` header only, never in an address, and is never logged.
import { dimension, isoDate, type Photo } from './index.ts';
import { fetchJson, type Budget } from './json.ts';
import { BlockedAddress, TooLarge, type SafeFetch } from './safeFetch.ts';
import { codeOf, LibraryFailure, offsetHours, refusal, versionRefusal } from '../import/immichLibrary.ts';
import type { LibraryError as ImportCode } from '../import/immichLibrary.ts';

export type LibraryLink = { origin: string; apiKey: string };
/** A photo of the library: what the routes send (`photo`) and what places it on a trip (never sent). */
export type LibraryPhoto = { photo: Photo; /** local calendar day of capture, YYYY-MM-DD */ day: string; lat: number; lng: number };
/** Why a library cannot be read; `no_view`: the key reads the timeline but may not show images. */
export type LibraryCode = ImportCode | 'no_view';

export class LibraryRefusal extends Error {
  code: LibraryCode;
  constructor(code: LibraryCode) {
    super(`immich library ${code}`);
    this.name = 'LibraryRefusal';
    this.code = code;
  }
}

export interface LibrarySource {
  /** Throws a LibraryRefusal unless the key reads the timeline and shows images. */
  check(link: LibraryLink): Promise<void>;
  /** The months holding photos: `YYYY-MM` → the bucket name Immich gives it. */
  months(link: LibraryLink): Promise<Map<string, string>>;
  /** The geotagged photos of one month, oldest first. */
  month(link: LibraryLink, timeBucket: string): Promise<LibraryPhoto[]>;
  image(link: LibraryLink, photoId: string, size: 'thumb' | 'full'): Promise<Response>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADER_SAFE = /^[\x21-\x7e]{1,512}$/;
const MAX_LIST_BYTES = 2 * 1024 * 1024;
const MAX_BUCKET_BYTES = 8 * 1024 * 1024;
const DEADLINE_MS = 45_000;
const MIN_MAJOR = 2;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** One month in columns (TimeBucketAssetResponseDto): its geotagged images. */
export function photosOfBucket(b: any): LibraryPhoto[] {
  if (!b || typeof b !== 'object' || !Array.isArray(b.id)) throw new LibraryFailure('not_immich');
  if (b.id.length === 0) return [];
  if (!Array.isArray(b.latitude) || !Array.isArray(b.longitude)) throw new LibraryFailure('not_immich');
  const col = (name: string): unknown[] => (Array.isArray(b[name]) ? b[name] : []);
  const [created, offset, ratio, isImage, trashed] = [col('fileCreatedAt'), col('localOffsetHours'), col('ratio'), col('isImage'), col('isTrashed')];
  const out: LibraryPhoto[] = [];
  (b.id as unknown[]).forEach((id, i) => {
    const lat = num(b.latitude[i]);
    const lng = num(b.longitude[i]);
    const takenAt = isoDate(created[i]);
    if (typeof id !== 'string' || !UUID.test(id) || lat === null || lng === null || !takenAt || trashed[i] === true || isImage[i] === false) return;
    // 0,0 is where a missing position lands.
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01)) return;
    const day = new Date(Date.parse(takenAt) + offsetHours(offset[i], lng) * 3_600_000).toISOString().slice(0, 10);
    // Only the aspect ratio is given: a 1000-pixel-high box of that shape.
    const r = num(ratio[i]);
    out.push({ photo: { id: id.toLowerCase(), width: r && r > 0 ? dimension(r * 1000) : null, height: r && r > 0 ? 1000 : null, takenAt, video: false }, day, lat, lng });
  });
  return out.sort((x, y) => x.photo.takenAt!.localeCompare(y.photo.takenAt!));
}

export function librarySource(fetch: SafeFetch, opts: { deadlineMs?: number } = {}): LibrarySource {
  const budgetOf = (): Budget => ({ signal: AbortSignal.timeout(opts.deadlineMs ?? DEADLINE_MS), left: 64 * 1024 * 1024 });
  const headersOf = (link: LibraryLink) => {
    if (!HEADER_SAFE.test(link.apiKey)) throw new LibraryFailure('unauthorized');
    return { 'x-api-key': link.apiKey };
  };
  /** Runs a series of requests; every failure comes out as a LibraryRefusal. */
  async function guarded<T>(run: (budget: Budget) => Promise<T>): Promise<T> {
    const budget = budgetOf();
    try {
      return await run(budget);
    } catch (err) {
      if (err instanceof LibraryRefusal) throw err;
      throw new LibraryRefusal(err instanceof TooLarge ? 'too_large' : codeOf(err, budget.signal));
    }
  }
  async function timeline(link: LibraryLink, path: string, params: [string, string][], cap: number, budget: Budget): Promise<unknown> {
    const q = new URLSearchParams([['visibility', 'timeline'], ['withCoordinates', 'true'], ['hasCoordinates', 'true'], ['order', 'asc'], ...params]);
    const out = await fetchJson(fetch, `${link.origin}/api/timeline/${path}?${q}`, budget, { cap, headers: headersOf(link) });
    if (!out.ok) throw await refusal(out.res);
    return out.value;
  }
  async function monthsOf(link: LibraryLink, budget: Budget): Promise<Map<string, string>> {
    const list = await timeline(link, 'buckets', [], MAX_LIST_BYTES, budget);
    if (!Array.isArray(list)) throw new LibraryFailure('not_immich');
    const out = new Map<string, string>();
    for (const b of list) {
      if (typeof b?.timeBucket === 'string' && /^\d{4}-\d{2}-\d{2}/.test(b.timeBucket) && (num(b.count) ?? 0) > 0) out.set(b.timeBucket.slice(0, 7), b.timeBucket);
    }
    return out;
  }
  const monthOf = async (link: LibraryLink, timeBucket: string, budget: Budget) =>
    photosOfBucket(await timeline(link, 'bucket', [['timeBucket', timeBucket]], MAX_BUCKET_BYTES, budget));
  async function imageOf(link: LibraryLink, photoId: string, size: 'thumb' | 'full', signal?: AbortSignal): Promise<Response> {
    if (!UUID.test(photoId)) throw new LibraryRefusal('not_immich');
    const url = `${link.origin}/api/assets/${photoId.toLowerCase()}/thumbnail?size=${size === 'thumb' ? 'thumbnail' : 'preview'}`;
    return fetch(url, { headers: { accept: 'image/*', ...headersOf(link) }, streamBody: true, signal });
  }

  return {
    check: (link) => guarded(async (budget) => {
      // Without the key first, so the key only goes to a server that answers like Immich.
      const version = await fetchJson(fetch, `${link.origin}/api/server/version`, budget, { cap: 64 * 1024 });
      if (!version.ok) throw await versionRefusal(version.res);
      const major = num((version.value as any)?.major);
      if (major === null || major < MIN_MAJOR) throw new LibraryFailure('not_immich');
      const months = await monthsOf(link, budget);
      // One image asked for, to know the key may show them (`asset.view`); an empty library cannot tell.
      for (const timeBucket of [...months.values()].reverse().slice(0, 3)) {
        const first = (await monthOf(link, timeBucket, budget))[0];
        if (!first) continue;
        const res = await imageOf(link, first.photo.id, 'thumb', budget.signal);
        await res.body?.cancel().catch(() => {});
        if (res.status === 403 && !res.headers.has('cf-mitigated')) throw new LibraryRefusal('no_view');
        if (res.status === 401) throw new LibraryRefusal('unauthorized');
        break;
      }
    }),
    months: (link) => guarded((budget) => monthsOf(link, budget)),
    month: (link, timeBucket) => guarded((budget) => monthOf(link, timeBucket, budget)),
    async image(link, photoId, size) {
      let res: Response;
      try {
        res = await imageOf(link, photoId, size);
      } catch (err) {
        throw err instanceof LibraryRefusal ? err : new LibraryRefusal(err instanceof BlockedAddress ? 'blocked' : 'unreachable');
      }
      if (res.ok) return res;
      await res.body?.cancel().catch(() => {});
      throw new LibraryRefusal(res.status === 401 ? 'unauthorized' : res.status === 403 ? 'no_view' : 'unreachable');
    },
  };
}
