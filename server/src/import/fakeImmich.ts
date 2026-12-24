// Test helper (not built): an Immich server as the import reads it, behind the real guarded fetch.
// Shapes copied from Immich 3.4 (GET /api/server/version, /api/timeline/buckets, /api/timeline/bucket).
import { createSafeFetch, type SafeFetch } from '../albums/safeFetch.ts';

export const ORIGIN = 'https://immich.example.com';
export const API_KEY = 'TestKey0123456789abcdefghijklmnopqrstuvwxyzAB';

/** One asset: UTC time of capture (no zone, as Immich sends it), offset of the local time in hours, place. */
export type FakeAsset = { at: string; offset?: number | null; lat: number | null; lng: number | null; city?: string | null; country?: string | null; trashed?: boolean };

export type FakeOptions = {
  assets: FakeAsset[];
  /** answer of /api/server/version; `'html'`: a web page instead */
  version?: { major: number; minor: number; patch: number } | 'html' | 404;
  /** the key's refusal: wrong key, or a permission missing */
  refuse?: 401 | 403 | '403html';
  /** a proxy or CDN in front answers every request: a Cloudflare challenge (403 + `cf-mitigated`), an HTML 503 page, or a 403 page in plain text */
  proxy?: 'challenge' | '503html' | '403text';
  /** every request hangs until aborted */
  hang?: boolean;
  /** the network fails */
  down?: boolean;
  /** what the host name resolves to */
  address?: string;
  /** a body for 401 answers (to check it is not passed on) */
  refusalBody?: unknown;
  /** each timeline answer waits this long (to see requests overlap) */
  delayMs?: number;
  /** the key may not show images (no `asset.view`): thumbnails answer 403 */
  noView?: boolean;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = (status: number, headers: Record<string, string> = {}) => new Response('<!doctype html><title>Hello</title>', { status, headers: { 'content-type': 'text/html', ...headers } });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const localMonth = (a: FakeAsset) => new Date(Date.parse(`${a.at}Z`) + (a.offset ?? 0) * 3_600_000).toISOString().slice(0, 7);

export function fakeImmich(opts: FakeOptions) {
  const calls: { url: string; key: string | null }[] = [];
  let inFlight = 0;
  let peak = 0;
  /** Assets not in the trash, by month of local time (worked out once per list of assets). */
  let grouped: { of: FakeAsset[]; months: Map<string, { a: FakeAsset; i: number }[]> } | null = null;
  const byMonth = () => {
    if (grouped?.of !== opts.assets) {
      const months = new Map<string, { a: FakeAsset; i: number }[]>();
      opts.assets.forEach((a, i) => {
        if (a.trashed) return;
        const k = localMonth(a);
        if (!months.has(k)) months.set(k, []);
        months.get(k)!.push({ a, i });
      });
      grouped = { of: opts.assets, months };
    }
    return grouped.months;
  };
  const answer = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const key = new Headers(init.headers).get('x-api-key');
    calls.push({ url, key });
    if (opts.down) throw new TypeError('fetch failed');
    if (opts.hang) {
      return new Promise((_, reject) => {
        const s = init.signal!;
        if (s.aborted) reject(s.reason);
        s.addEventListener('abort', () => reject(s.reason), { once: true });
      });
    }
    if (opts.proxy === 'challenge') return html(403, { 'cf-mitigated': 'challenge' });
    if (opts.proxy === '503html') return html(503);
    if (opts.proxy === '403text') return new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain' } });
    if (u.pathname === '/api/server/version') {
      const v = opts.version ?? { major: 3, minor: 4, patch: 2 };
      if (v === 'html') return html(200);
      if (v === 404) return html(404);
      return json({ ...v, prerelease: null, featureLevel: 2 });
    }
    const thumb = /^\/api\/assets\/([0-9a-f-]{36})\/thumbnail$/.exec(u.pathname);
    if (thumb) {
      if (key !== API_KEY) return json({ message: 'Invalid API key', error: 'Unauthorized', statusCode: 401 }, 401);
      if (opts.noView) return json({ message: 'Missing required permission: asset.view', error: 'Forbidden', statusCode: 403 }, 403);
      return new Response(`img ${thumb[1]} ${u.searchParams.get('size')}`, { headers: { 'content-type': 'image/jpeg' } });
    }
    if (!u.pathname.startsWith('/api/timeline/')) return json({ message: 'Cannot GET' }, 404);
    if (key !== API_KEY || opts.refuse === 401) return json(opts.refusalBody ?? { message: 'Invalid API key', error: 'Unauthorized', statusCode: 401 }, 401);
    if (opts.refuse === 403) return json({ message: 'Missing required permission: asset.read', error: 'Forbidden', statusCode: 403 }, 403);
    if (opts.refuse === '403html') return html(403);
    const months = byMonth();
    if (opts.delayMs) {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((ok) => setTimeout(ok, opts.delayMs));
      inFlight--;
    }
    if (u.pathname === '/api/timeline/buckets') {
      const order = u.searchParams.get('order') === 'asc' ? 1 : -1;
      return json([...months].sort(([x], [y]) => order * x.localeCompare(y)).map(([m, list]) => ({ timeBucket: `${m}-01`, count: list.length })));
    }
    if (u.pathname === '/api/timeline/bucket') {
      const inBucket = months.get((u.searchParams.get('timeBucket') ?? '').slice(0, 7)) ?? [];
      const coords = u.searchParams.get('withCoordinates') === 'true';
      const col = <T>(f: (a: FakeAsset, i: number) => T) => inBucket.map(({ a, i }) => f(a, i));
      return json({
        id: col((_, i) => uuid(i + 1)), ownerId: col(() => uuid(999)), ratio: col(() => 1.333), isFavorite: col(() => false), visibility: col(() => 'timeline'),
        isTrashed: col(() => false), isImage: col(() => true), thumbhash: col(() => null), createdAt: col((a) => a.at), fileCreatedAt: col((a) => a.at),
        localOffsetHours: col((a) => (a.offset === undefined ? 0 : a.offset)), duration: col(() => null), projectionType: col(() => null), livePhotoVideoId: col(() => null),
        city: col((a) => a.city ?? null), country: col((a) => a.country ?? null),
        ...(coords ? { latitude: col((a) => a.lat), longitude: col((a) => a.lng) } : {}),
      });
    }
    return json({ message: 'Not found' }, 404);
  };
  const fetch: SafeFetch = createSafeFetch({
    allowedHosts: [],
    lookup: async () => [opts.address ?? '93.184.216.34'],
    fetch: (url, init) => answer(String(url), init ?? {}),
  });
  return { fetch, calls, maxInFlight: () => peak };
}
