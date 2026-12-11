// Immich shared links (https://api.immich.app), read with the link's own key or slug, as a visitor of the link would.
//
// - GET /api/shared-links/me?key=…|slug=…  (getMySharedLink): link type, album id and name, assets of an INDIVIDUAL link.
//   401 {"message":"Password required"} when the link has a password (not supported here: `protected`).
// - ALBUM links: GET /api/albums/:id?key=… (getAlbumInfo) lists `assets` up to Immich 2.x; from 3.0 it no longer
//   does, and the assets come from the album timeline: GET /api/timeline/buckets?albumId=…&key=… then
//   GET /api/timeline/bucket?albumId=…&timeBucket=…&key=… (column arrays: id[], isImage[], fileCreatedAt[], ratio[]…).
// - Images: GET /api/assets/:id/thumbnail?size=thumbnail|preview&key=… (viewAsset); never the original file.
import { MAX_PHOTOS, AlbumFailure, asFailure, dimension, isoDate, oldestFirst, type AlbumListing, type AlbumSource, type Photo } from './index.ts';
import type { AlbumRef } from './detect.ts';
import type { SafeFetch } from './safeFetch.ts';

type ImmichRef = Extract<AlbumRef, { provider: 'immich' }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One JSON answer read at most this large (a whole album before Immich 3.0), one time bucket at most this large. */
const MAX_JSON_BYTES = 20 * 1024 * 1024;
const MAX_BUCKET_BYTES = 4 * 1024 * 1024;
/** One listing, all its requests together: at most this long and this many bytes. */
const LIST_DEADLINE_MS = 45_000;
const LIST_BUDGET_BYTES = 40 * 1024 * 1024;

/** What one listing may still spend: its deadline and the bytes left. */
type Budget = { signal: AbortSignal; left: number };
/** Time buckets (months) read at most for one album. */
const MAX_BUCKETS = 120;

/** The link's credential as query parameters (`key` for /share/ links, `slug` for /s/ links). */
const credential = (ref: ImmichRef): [string, string] => [ref.slug ? 'slug' : 'key', ref.key];

function address(ref: ImmichRef, path: string, params: [string, string][]): string {
  const q = new URLSearchParams(params);
  return `${ref.origin}/api/${path}?${q}`;
}

/** An answer that is not a success, as the reason the album cannot be shown. */
async function refusal(res: Response): Promise<AlbumFailure> {
  if (res.status === 401) {
    const body: any = await res.json().catch(() => null);
    return new AlbumFailure(typeof body?.message === 'string' && /password/i.test(body.message) ? 'protected' : 'gone');
  }
  if (res.status === 403) {
    // Immich answers its refusals in JSON; anything else is a CDN or firewall in front of it (a challenge page).
    const body: any = await res.json().catch(() => null);
    return new AlbumFailure(body && typeof body === 'object' ? 'gone' : 'unreachable');
  }
  await res.body?.cancel().catch(() => {});
  return new AlbumFailure([400, 404, 410].includes(res.status) ? 'gone' : 'unreachable');
}

async function getJson(fetch: SafeFetch, url: string, budget: Budget, cap = MAX_JSON_BYTES): Promise<any> {
  let res: Response;
  let bytes: ArrayBuffer;
  try {
    if (budget.left <= 0) throw new Error('listing too large');
    res = await fetch(url, { headers: { accept: 'application/json' }, maxBytes: Math.min(cap, budget.left), signal: budget.signal });
    if (!res.ok) throw await refusal(res);
    bytes = await res.arrayBuffer();
  } catch (err) {
    throw asFailure(err);
  }
  budget.left -= bytes.byteLength;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AlbumFailure('unreachable');
  }
}

/** An asset as getMySharedLink / getAlbumInfo return it (AssetResponseDto). */
function fromAsset(a: any): Photo | null {
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !UUID.test(a.id) || a.isTrashed === true) return null;
  let width = dimension(a.width);
  let height = dimension(a.height);
  if (width === null || height === null) {
    // Before Immich 3.0 the size is only in EXIF, as stored: orientations 5 to 8 are turned a quarter.
    width = dimension(a.exifInfo?.exifImageWidth);
    height = dimension(a.exifInfo?.exifImageHeight);
    if (['5', '6', '7', '8'].includes(String(a.exifInfo?.orientation))) [width, height] = [height, width];
  }
  return { id: a.id.toLowerCase(), width, height, takenAt: isoDate(a.fileCreatedAt) ?? isoDate(a.localDateTime), video: a.type === 'VIDEO' };
}

/** One time bucket of the album timeline (TimeBucketAssetResponseDto: one array per field). */
function fromBucket(b: any): Photo[] {
  const ids: unknown[] = Array.isArray(b?.id) ? b.id : [];
  const col = (name: string): unknown[] => (Array.isArray(b?.[name]) ? b[name] : []);
  const [isImage, created, ratio, trashed] = [col('isImage'), col('fileCreatedAt'), col('ratio'), col('isTrashed')];
  const out: Photo[] = [];
  ids.forEach((id, i) => {
    if (typeof id !== 'string' || !UUID.test(id) || trashed[i] === true) return;
    // Only the aspect ratio is given: a 1000-pixel-high box of that shape.
    const r = typeof ratio[i] === 'number' && Number.isFinite(ratio[i]) && (ratio[i] as number) > 0 ? (ratio[i] as number) : null;
    out.push({ id: id.toLowerCase(), width: r ? dimension(r * 1000) : null, height: r ? 1000 : null, takenAt: isoDate(created[i]), video: isImage[i] === false });
  });
  return out;
}

const assetsOf = (list: unknown): Photo[] => (Array.isArray(list) ? list.map(fromAsset).filter((p): p is Photo => !!p) : []);

export function immichSource(fetch: SafeFetch, opts: { deadlineMs?: number; budgetBytes?: number } = {}): AlbumSource<ImmichRef> {
  const deadlineMs = opts.deadlineMs ?? LIST_DEADLINE_MS;
  const budgetBytes = opts.budgetBytes ?? LIST_BUDGET_BYTES;

  async function timeline(ref: ImmichRef, albumId: string, budget: Budget): Promise<{ photos: Photo[]; total: number }> {
    const base: [string, string][] = [['albumId', albumId], credential(ref), ['order', 'asc']];
    const buckets = await getJson(fetch, address(ref, 'timeline/buckets', base), budget);
    if (!Array.isArray(buckets)) throw new AlbumFailure('unreachable');
    let total = 0;
    for (const b of buckets) if (typeof b?.count === 'number' && b.count > 0) total += b.count;
    const photos: Photo[] = [];
    // Oldest buckets first: once MAX_PHOTOS are in hand the newer ones would be cut anyway.
    for (const b of buckets.slice(0, MAX_BUCKETS)) {
      if (photos.length >= MAX_PHOTOS) break;
      if (typeof b?.timeBucket !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(b.timeBucket)) continue;
      photos.push(...fromBucket(await getJson(fetch, address(ref, 'timeline/bucket', [...base, ['timeBucket', b.timeBucket]]), budget, MAX_BUCKET_BYTES)));
    }
    return { photos, total: Math.max(total, photos.length) };
  }

  return {
    async list(ref): Promise<AlbumListing> {
      // One deadline and one byte budget for every request of the listing: past it, `unreachable`.
      const budget: Budget = { signal: AbortSignal.timeout(deadlineMs), left: budgetBytes };
      const link = await getJson(fetch, address(ref, 'shared-links/me', [credential(ref)]), budget);
      if (!link || typeof link !== 'object') throw new AlbumFailure('unreachable');
      if (link.type === 'ALBUM' || link.album) {
        const albumId = link.album?.id;
        if (typeof albumId !== 'string' || !UUID.test(albumId)) throw new AlbumFailure('unreachable');
        const title = typeof link.album.albumName === 'string' && link.album.albumName.trim() ? link.album.albumName.trim().slice(0, 200) : null;
        const album = await getJson(fetch, address(ref, `albums/${albumId}`, [credential(ref)]), budget);
        if (Array.isArray(album?.assets)) {
          const photos = assetsOf(album.assets);
          return { title, total: photos.length, photos: oldestFirst(photos) };
        }
        const { photos, total } = await timeline(ref, albumId, budget);
        return { title, total, photos: oldestFirst(photos) };
      }
      const photos = assetsOf(link.assets);
      return { title: null, total: photos.length, photos: oldestFirst(photos) };
    },

    async image(ref, photoId, size) {
      if (typeof photoId !== 'string' || !UUID.test(photoId)) throw new AlbumFailure('gone');
      const url = address(ref, `assets/${photoId.toLowerCase()}/thumbnail`, [['size', size === 'thumb' ? 'thumbnail' : 'preview'], credential(ref)]);
      let res: Response;
      try {
        res = await fetch(url, { headers: { accept: 'image/*' }, streamBody: true });
      } catch (err) {
        throw asFailure(err);
      }
      if (!res.ok) throw await refusal(res);
      return res;
    },
  };
}
