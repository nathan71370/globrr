// iCloud shared albums with a public website (https://www.icloud.com/sharedalbum/#<token>), through
// Apple's unofficial web interface, the one the album's own web page uses:
//
// - POST https://pNN-sharedstreams.icloud.com/<token>/sharedstreams/webstream {"streamCtag": …}
//   → { streamName, photos: [{ photoGuid, dateCreated, mediaAssetType?, derivatives: { "<height>" | "PosterFrame" | "720p": { checksum, width, height, fileSize } } }] }
//   (numbers come as strings). NN comes from the token; the answer may be 330 with the right host in
//   X-Apple-MMe-Host (header and JSON body). 404 when the album is deleted or no longer public.
// - POST …/webasseturls {"photoGuids": […]} → { items: { "<checksum>": { url_location, url_path, url_expiry } } }:
//   signed addresses that expire (about 20 minutes), so they are resolved when an image is asked for.
import { MAX_PHOTOS, AlbumFailure, asFailure, dimension, isoDate, oldestFirst, type AlbumListing, type AlbumSource, type Photo } from './index.ts';
import type { AlbumRef } from './detect.ts';
import type { SafeFetch } from './safeFetch.ts';

type ICloudRef = Extract<AlbumRef, { provider: 'icloud' }>;

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const GUID = /^[A-Za-z0-9-]{1,64}$/;
const APPLE_API_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.icloud\.com$/;
const APPLE_ASSET_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(icloud-content\.com|icloud\.com)$/;
/**
 * A well-formed stream tag Apple never issued. Asked with `null`, Apple answers relative to the last
 * tag it saw for the album, and may send an empty list to everybody right after the album's own
 * page was opened; an unknown tag gets the whole album (reported by other clients of this interface).
 */
const WHOLE_ALBUM_CTAG = 'FT=-@RU=00000000-0000-0000-0000-000000000000@S=0';
const HEADERS = {
  'content-type': 'text/plain',
  accept: 'application/json',
  origin: 'https://www.icloud.com',
  // Some partitions refuse requests without a browser-like agent.
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Globrr',
};
/** webstream is slow on large albums (tens of seconds): one deadline for reading it, 330 retry and fallback included. */
const STREAM_DEADLINE_MS = 60_000;
const MAX_JSON_BYTES = 20 * 1024 * 1024;
const BATCH = 25;
const TTL_MS = 10 * 60_000;
const MAX_STREAMS = 200;
const MAX_URLS = 5000;
const MAX_HOSTS = 500;

/** The partition host a token names: base 62 of the character after an `A`, else of the two after the first. */
export function partitionHost(token: string): string {
  const digits = token[0] === 'A' ? token.slice(1, 2) : token.slice(1, 3);
  let n = 0;
  for (const ch of digits) n = n * 62 + Math.max(0, BASE62.indexOf(ch));
  return `p${String(n).padStart(2, '0')}-sharedstreams.icloud.com`;
}

type Derivative = { checksum: string; width: number | null; height: number; size: number };
type Entry = { thumb: string; full: string };
type Stream = { at: number; title: string | null; photos: Photo[]; entries: Map<string, Entry>; order: string[] };

/** Map insertion that keeps at most `max` entries (oldest out first). */
function put<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value as K);
}

function derivativesOf(raw: any, video: boolean): Derivative[] {
  if (!raw || typeof raw !== 'object') return [];
  const out: Derivative[] = [];
  for (const [key, d] of Object.entries<any>(raw)) {
    // Photos: keys are heights. Videos: "PosterFrame" is the image, "720p"… are films (never served here).
    if (video ? key !== 'PosterFrame' : !/^\d+$/.test(key)) continue;
    const height = dimension(Number(d?.height)) ?? (/^\d+$/.test(key) ? dimension(Number(key)) : null);
    if (typeof d?.checksum !== 'string' || !d.checksum || d.checksum.length > 200 || height === null) continue;
    out.push({ checksum: d.checksum, width: dimension(Number(d.width)), height, size: Number(d.fileSize) || 0 });
  }
  return out;
}

export function icloudSource(fetch: SafeFetch, opts: { now?: () => number; deadlineMs?: number } = {}): AlbumSource<ICloudRef> {
  const now = opts.now ?? (() => Date.now());
  const deadlineMs = opts.deadlineMs ?? STREAM_DEADLINE_MS;
  /** reads in progress, so concurrent requests share one: the stream per token, addresses per block of photos */
  const reading = new Map<string, Promise<Stream>>();
  const resolving = new Map<string, Promise<void>>();
  /** the host a 330 named, per token */
  const hosts = new Map<string, string>();
  const streams = new Map<string, Stream>();
  /** checksum → signed address */
  const urls = new Map<string, { url: string; until: number }>();

  async function post(token: string, endpoint: 'webstream' | 'webasseturls', body: unknown, deadline?: { signal: AbortSignal; ms: number }): Promise<Response> {
    const send = async (host: string) => {
      try {
        return await fetch(`https://${host}/${token}/sharedstreams/${endpoint}`, { method: 'POST', headers: HEADERS, body: JSON.stringify(body), maxBytes: MAX_JSON_BYTES, timeoutMs: deadline?.ms, signal: deadline?.signal, redirect: 'manual' });
      } catch (err) {
        throw asFailure(err);
      }
    };
    const res = await send(hosts.get(token) ?? partitionHost(token));
    if (res.status !== 330) return res;
    let host = res.headers.get('x-apple-mme-host');
    const data: any = await res.json().catch(() => null);
    if (typeof data?.['X-Apple-MMe-Host'] === 'string') host = data['X-Apple-MMe-Host'];
    host = (host ?? '').trim().toLowerCase();
    if (!APPLE_API_HOST.test(host)) throw new AlbumFailure('unreachable');
    put(hosts, token, host, MAX_HOSTS);
    const again = await send(host);
    if (again.status === 330) {
      hosts.delete(token);
      await again.body?.cancel().catch(() => {});
      throw new AlbumFailure('unreachable');
    }
    return again;
  }

  function readStream(token: string): Promise<Stream> {
    let p = reading.get(token);
    if (!p) {
      p = readStreamNow(token).finally(() => reading.delete(token));
      reading.set(token, p);
    }
    return p;
  }

  /** One webstream answer, read, and whether it was asked with `null`: its photo list checked. */
  async function webstream(token: string, ctag: string | null, deadline: { signal: AbortSignal; ms: number }): Promise<{ data: any; asNull: boolean }> {
    let asNull = ctag === null;
    let res = await post(token, 'webstream', { streamCtag: ctag }, deadline);
    if (ctag !== null && res.status >= 400 && res.status < 500 && ![404, 410, 429].includes(res.status)) {
      await res.body?.cancel().catch(() => {});
      res = await post(token, 'webstream', { streamCtag: null }, deadline);
      asNull = true;
    }
    if (res.status === 404 || res.status === 410) {
      hosts.delete(token);
      await res.body?.cancel().catch(() => {});
      throw new AlbumFailure('gone');
    }
    if (!res.ok) {
      hosts.delete(token);
      await res.body?.cancel().catch(() => {});
      throw new AlbumFailure('unreachable');
    }
    let data: any;
    try {
      data = await res.json();
    } catch (err) {
      throw asFailure(err);
    }
    // An answer without a photo list says nothing about the album: not "gone".
    if (!Array.isArray(data?.photos)) throw new AlbumFailure('unreachable');
    return { data, asNull };
  }

  async function readStreamNow(token: string): Promise<Stream> {
    // Each call may take up to the deadline, but all of them together end at the deadline too.
    const deadline = { signal: AbortSignal.timeout(deadlineMs), ms: deadlineMs };
    let { data, asNull } = await webstream(token, WHOLE_ALBUM_CTAG, deadline);
    // No photo for the made-up tag: asked once more the usual way (same deadline) before calling the album empty.
    if (!data.photos.length && !asNull) ({ data } = await webstream(token, null, deadline));
    const photos: Photo[] = [];
    const entries = new Map<string, Entry>();
    const order: string[] = [];
    for (const p of data.photos) {
      if (typeof p?.photoGuid !== 'string' || !GUID.test(p.photoGuid) || entries.has(p.photoGuid)) continue;
      const video = p.mediaAssetType === 'video';
      const ds = derivativesOf(p.derivatives, video);
      if (!ds.length) continue;
      const bySize = [...ds].sort((a, b) => a.height - b.height || a.size - b.size);
      const full = bySize[bySize.length - 1];
      const thumb = bySize.find((d) => d.height >= 300) ?? full;
      entries.set(p.photoGuid, { thumb: thumb.checksum, full: full.checksum });
      order.push(p.photoGuid);
      photos.push({ id: p.photoGuid, width: full.width, height: full.height, takenAt: isoDate(p.dateCreated), video });
    }
    const title = typeof data.streamName === 'string' && data.streamName.trim() ? data.streamName.trim().slice(0, 200) : null;
    const stream: Stream = { at: now(), title, photos, entries, order };
    put(streams, token, stream, MAX_STREAMS);
    return stream;
  }

  async function streamOf(token: string): Promise<Stream> {
    const kept = streams.get(token);
    return kept && now() - kept.at < TTL_MS ? kept : readStream(token);
  }

  /**
   * Signed addresses for the block of 25 photos holding `guid`, kept until they near expiry (10 minutes
   * at most). Blocks are aligned and shared while in progress: a page of thumbnails costs one call per block.
   */
  function resolve(token: string, stream: Stream, guid: string): Promise<void> {
    const block = Math.floor(stream.order.indexOf(guid) / BATCH) * BATCH;
    const key = `${token}:${stream.at}:${block}`;
    let p = resolving.get(key);
    if (!p) {
      p = resolveNow(token, stream.order.slice(block, block + BATCH)).finally(() => resolving.delete(key));
      resolving.set(key, p);
    }
    return p;
  }

  async function resolveNow(token: string, batch: string[]): Promise<void> {
    const res = await post(token, 'webasseturls', { photoGuids: batch });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new AlbumFailure(res.status === 404 || res.status === 410 ? 'gone' : 'unreachable');
    }
    let data: any;
    try {
      data = await res.json();
    } catch (err) {
      throw asFailure(err);
    }
    const t = now();
    for (const [checksum, item] of Object.entries<any>(data?.items && typeof data.items === 'object' ? data.items : {})) {
      const expiry = Date.parse(item?.url_expiry);
      const until = Math.min(t + TTL_MS, Number.isFinite(expiry) ? expiry - 60_000 : Infinity);
      put(urls, checksum, { url: assetAddress(item), until }, MAX_URLS);
    }
  }

  return {
    async list(ref): Promise<AlbumListing> {
      const s = await readStream(ref.token);
      return { title: s.title, total: s.photos.length, photos: oldestFirst(s.photos).slice(0, MAX_PHOTOS) };
    },

    async image(ref, photoId, size) {
      if (typeof photoId !== 'string' || !GUID.test(photoId)) throw new AlbumFailure('gone');
      const stream = await streamOf(ref.token);
      const entry = stream.entries.get(photoId);
      if (!entry) throw new AlbumFailure('gone');
      const checksum = size === 'thumb' ? entry.thumb : entry.full;
      let hit = urls.get(checksum);
      if (!hit || hit.until <= now()) {
        await resolve(ref.token, stream, photoId);
        hit = urls.get(checksum);
      }
      if (!hit) throw new AlbumFailure('gone');
      // An address that is not Apple's (checked when it was read) is never fetched.
      if (!hit.url) throw new AlbumFailure('blocked');
      let res: Response;
      try {
        res = await fetch(hit.url, { headers: { accept: 'image/*' }, streamBody: true });
      } catch (err) {
        throw asFailure(err);
      }
      if (!res.ok) {
        urls.delete(checksum);
        await res.body?.cancel().catch(() => {});
        throw new AlbumFailure([403, 404, 410].includes(res.status) ? 'gone' : 'unreachable');
      }
      return res;
    },
  };
}

/** `https://<url_location><url_path>` when the host is one of Apple's content hosts; '' otherwise. */
function assetAddress(item: any): string {
  const location = typeof item?.url_location === 'string' ? item.url_location.toLowerCase() : '';
  const path = typeof item?.url_path === 'string' ? item.url_path : '';
  if (!APPLE_ASSET_HOST.test(location) || !path.startsWith('/') || path.startsWith('//')) return '';
  try {
    const url = new URL(`https://${location}${path}`);
    return url.protocol === 'https:' && url.hostname === location && !url.port && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
