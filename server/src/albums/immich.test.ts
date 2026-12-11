import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AlbumFailure } from './index.ts';
import { immichSource } from './immich.ts';
import { BlockedAddress, type SafeFetch } from './safeFetch.ts';

const ORIGIN = 'https://photos.example.com';
const KEY = 'aBcDeFgHiJkLmNoPqRsTuVwXyZ012345_-6789';
const ALBUM_ID = '1f0e5b9c-2d3a-4b6c-8d7e-9f0a1b2c3d4e';
const ref = { provider: 'immich' as const, origin: ORIGIN, key: KEY, slug: false };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** An asset as Immich returns it (AssetResponseDto, the fields read here plus a few others). */
function asset(n: number, over: Record<string, unknown> = {}) {
  return {
    id: uuid(n), type: 'IMAGE', originalFileName: `IMG_${n}.jpg`, ownerId: uuid(999), isFavorite: false, isTrashed: false,
    fileCreatedAt: `2025-04-${String(2 + (n % 20)).padStart(2, '0')}T08:00:00.000Z`, localDateTime: `2025-04-${String(2 + (n % 20)).padStart(2, '0')}T17:00:00.000Z`,
    exifInfo: { exifImageWidth: 4032, exifImageHeight: 3024, orientation: '1', make: 'Camera' },
    ...over,
  };
}
const link = (type: 'ALBUM' | 'INDIVIDUAL', assets: unknown[] = []) => ({
  id: uuid(500), key: KEY, slug: null, type, password: null, description: null, userId: uuid(999), allowDownload: true, allowUpload: false, showMetadata: true,
  createdAt: '2025-01-01T00:00:00.000Z', expiresAt: null, assets,
  album: type === 'ALBUM' ? { id: ALBUM_ID, albumName: 'Japan 2025', assetCount: 3, description: '', shared: true, hasSharedLink: true } : undefined,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake SafeFetch answering from a table of `path?query` → response, recording each address. */
function fake(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const f: SafeFetch = async (url) => {
    calls.push(url);
    const u = new URL(url);
    assert.equal(u.origin, ORIGIN);
    const route = routes[`${u.pathname}${u.search}`];
    if (!route) return json({ message: 'Not found' }, 404);
    return route();
  };
  return { f, calls };
}

test('album link (Immich before 3.0: the album lists its assets): 3 photos oldest first, with title', async () => {
  const assets = [
    asset(3, { fileCreatedAt: '2025-04-10T08:00:00.000Z' }),
    asset(1, { fileCreatedAt: '2025-04-02T08:00:00.000Z', exifInfo: { exifImageWidth: 4032, exifImageHeight: 3024, orientation: '6' } }),
    asset(2, { type: 'VIDEO', fileCreatedAt: '2025-04-05T08:00:00.000Z', exifInfo: { exifImageWidth: 1920, exifImageHeight: 1080 } }),
  ];
  const { f, calls } = fake({
    [`/api/shared-links/me?key=${KEY}`]: () => json(link('ALBUM')),
    [`/api/albums/${ALBUM_ID}?key=${KEY}`]: () => json({ ...link('ALBUM').album, assets }),
  });
  const out = await immichSource(f).list(ref);
  assert.deepEqual(out, {
    title: 'Japan 2025',
    total: 3,
    photos: [
      { id: uuid(1), width: 3024, height: 4032, takenAt: '2025-04-02T08:00:00.000Z', video: false },   // rotated by its EXIF orientation
      { id: uuid(2), width: 1920, height: 1080, takenAt: '2025-04-05T08:00:00.000Z', video: true },
      { id: uuid(3), width: 4032, height: 3024, takenAt: '2025-04-10T08:00:00.000Z', video: false },
    ],
  });
  assert.equal(calls.length, 2);
});
test('album link (Immich 3.0 and later: assets come from the album timeline)', async () => {
  const bucket = (ids: number[], dates: string[], images: boolean[]) => ({
    id: ids.map(uuid), fileCreatedAt: dates, isImage: images, ratio: images.map(() => 1.5), isTrashed: ids.map(() => false), isFavorite: ids.map(() => false),
    ownerId: ids.map(() => uuid(999)), thumbhash: ids.map(() => null), localOffsetHours: ids.map(() => 9), duration: images.map((i) => (i ? null : 12000)),
    livePhotoVideoId: ids.map(() => null), projectionType: ids.map(() => null), createdAt: dates, visibility: ids.map(() => 'timeline'),
  });
  const q = `albumId=${ALBUM_ID}&key=${KEY}`;
  const { f, calls } = fake({
    [`/api/shared-links/me?key=${KEY}`]: () => json(link('ALBUM')),
    [`/api/albums/${ALBUM_ID}?key=${KEY}`]: () => json(link('ALBUM').album),   // no `assets` since 3.0
    [`/api/timeline/buckets?${q}&order=asc`]: () => json([{ timeBucket: '2025-04-01', count: 2 }, { timeBucket: '2025-05-01', count: 1 }]),
    [`/api/timeline/bucket?${q}&order=asc&timeBucket=2025-04-01`]: () => json(bucket([2, 1], ['2025-04-09T08:00:00.000Z', '2025-04-02T08:00:00'], [true, false])),
    [`/api/timeline/bucket?${q}&order=asc&timeBucket=2025-05-01`]: () => json(bucket([3], ['2025-05-01T08:00:00.000Z'], [true])),
  });
  const out = await immichSource(f).list(ref);
  assert.equal(out.title, 'Japan 2025');
  assert.equal(out.total, 3);
  assert.deepEqual(out.photos.map((p) => [p.id, p.takenAt, p.video]), [
    [uuid(1), '2025-04-02T08:00:00.000Z', true],
    [uuid(2), '2025-04-09T08:00:00.000Z', false],
    [uuid(3), '2025-05-01T08:00:00.000Z', false],
  ]);
  assert.deepEqual([out.photos[0].width, out.photos[0].height], [1500, 1000]);   // only the ratio is known
  assert.equal(calls.length, 5);
});
test('an INDIVIDUAL link lists its own assets; slug links use ?slug=', async () => {
  const { f, calls } = fake({
    '/api/shared-links/me?slug=japan-2025': () => json({ ...link('INDIVIDUAL', [asset(2), asset(1, { exifInfo: undefined, width: 800, height: 600 })]), slug: 'japan-2025' }),
  });
  const out = await immichSource(f).list({ provider: 'immich', origin: ORIGIN, key: 'japan-2025', slug: true });
  assert.equal(out.title, null);
  assert.equal(out.total, 2);
  assert.deepEqual(out.photos.map((p) => [p.id, p.width, p.height]), [[uuid(1), 800, 600], [uuid(2), 4032, 3024]]);
  assert.equal(calls.length, 1);
});
test('failures: password, gone, blocked, unreachable', async () => {
  const reason = async (f: SafeFetch) => {
    try { await immichSource(f).list(ref); } catch (e) { assert.ok(e instanceof AlbumFailure, String(e)); return e.reason; }
    assert.fail('should have failed');
  };
  assert.equal(await reason(async () => json({ message: 'Password required', error: 'Unauthorized', statusCode: 401 }, 401)), 'protected');
  assert.equal(await reason(async () => json({ message: 'Invalid share key', error: 'Unauthorized', statusCode: 401 }, 401)), 'gone');
  assert.equal(await reason(async () => json({ message: 'Not found' }, 404)), 'gone');
  assert.equal(await reason(async () => json({ message: 'Forbidden' }, 403)), 'gone');
  // a 403 that is not Immich speaking (a CDN or firewall challenge page in front of it): not "gone"
  assert.equal(await reason(async () => new Response('<html>Checking your browser…</html>', { status: 403, headers: { 'content-type': 'text/html' } })), 'unreachable');
  assert.equal(await reason(async () => { throw new BlockedAddress(); }), 'blocked');
  assert.equal(await reason(async () => { throw new TypeError('fetch failed'); }), 'unreachable');
  assert.equal(await reason(async () => json({ message: 'boom' }, 502)), 'unreachable');
  assert.equal(await reason(async () => new Response('<html>not immich</html>', { headers: { 'content-type': 'text/html' } })), 'unreachable');
  assert.equal(await reason(async () => json({ type: 'ALBUM', album: { id: '../../etc' } })), 'unreachable');   // an album id that is not a UUID never reaches an address
});
test('2 500 assets: 2 000 photos, total 2 500', async () => {
  const many = Array.from({ length: 2500 }, (_, i) => asset(i + 1, { fileCreatedAt: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString() }));
  const { f } = fake({ [`/api/shared-links/me?key=${KEY}`]: () => json(link('INDIVIDUAL', many.reverse())) });
  const out = await immichSource(f).list(ref);
  assert.equal(out.photos.length, 2000);
  assert.equal(out.total, 2500);
  assert.equal(out.photos[0].id, uuid(1));
});
test('image: a photo id must be a UUID; thumbnail and preview sizes, never the original', async () => {
  const { f, calls } = fake({
    [`/api/assets/${uuid(1)}/thumbnail?size=thumbnail&key=${KEY}`]: () => new Response('thumb', { headers: { 'content-type': 'image/webp' } }),
    [`/api/assets/${uuid(1)}/thumbnail?size=preview&key=${KEY}`]: () => new Response('preview', { headers: { 'content-type': 'image/jpeg' } }),
    [`/api/assets/${uuid(1)}/thumbnail?size=preview&slug=japan-2025`]: () => new Response('slugged', { headers: { 'content-type': 'image/jpeg' } }),
  });
  const src = immichSource(f);
  for (const bad of ['../../x', `${uuid(1)}?size=original`, `${uuid(1)}/original`, '', uuid(1).toUpperCase() + '0'])
    await assert.rejects(src.image(ref, bad, 'thumb'), AlbumFailure, bad);
  assert.equal(calls.length, 0);
  assert.equal(await (await src.image(ref, uuid(1), 'thumb')).text(), 'thumb');
  assert.equal(await (await src.image(ref, uuid(1), 'full')).text(), 'preview');
  assert.equal(await (await src.image({ provider: 'immich', origin: ORIGIN, key: 'japan-2025', slug: true }, uuid(1), 'full')).text(), 'slugged');
  await assert.rejects(src.image(ref, uuid(2), 'thumb'), (e: unknown) => e instanceof AlbumFailure && e.reason === 'gone');
});
test('keys and slugs are encoded into the query', async () => {
  const { f, calls } = fake({});
  await assert.rejects(immichSource(f).list({ provider: 'immich', origin: ORIGIN, key: 'a b&c=d#e', slug: true }));
  assert.equal(calls[0], `${ORIGIN}/api/shared-links/me?slug=a+b%26c%3Dd%23e`);
});
test('one deadline for the whole listing: a host that answers slowly makes it unreachable', async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const q = `albumId=${ALBUM_ID}&key=${KEY}`;
  const f: SafeFetch = async (url, init = {}) => {
    signals.push(init.signal);
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    if (path === `/api/shared-links/me?key=${KEY}`) return json(link('ALBUM'));
    if (path === `/api/albums/${ALBUM_ID}?key=${KEY}`) return json(link('ALBUM').album);
    if (path === `/api/timeline/buckets?${q}&order=asc`) return json(Array.from({ length: 100 }, (_, i) => ({ timeBucket: `2020-01-${String((i % 28) + 1).padStart(2, '0')}`, count: 1 })));
    // each bucket takes 20 ms: 100 of them would take 2 s
    await new Promise((ok, no) => { const t = setTimeout(ok, 20); init.signal?.addEventListener('abort', () => { clearTimeout(t); no(init.signal!.reason); }); });
    return json({ id: [], isImage: [], fileCreatedAt: [], ratio: [] });
  };
  const t0 = Date.now();
  await assert.rejects(immichSource(f, { deadlineMs: 100 }).list(ref), (e: unknown) => e instanceof AlbumFailure && e.reason === 'unreachable');
  assert.ok(Date.now() - t0 < 1000, 'stopped at the deadline');
  assert.ok(signals.length > 3 && signals.every((s) => s && s === signals[0]), 'every call shares the listing deadline');
});
test('the bytes of one listing are capped, and each bucket asks for a few MB at most', async () => {
  const caps: number[] = [];
  const q = `albumId=${ALBUM_ID}&key=${KEY}`;
  const bucketBody = JSON.stringify({ id: [uuid(1)], isImage: [true], fileCreatedAt: ['2025-04-02T08:00:00.000Z'], ratio: [1.5], pad: 'x'.repeat(300) });
  const f: SafeFetch = async (url, init = {}) => {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    let body: string;
    if (path === `/api/shared-links/me?key=${KEY}`) body = JSON.stringify(link('ALBUM'));
    else if (path === `/api/albums/${ALBUM_ID}?key=${KEY}`) body = JSON.stringify(link('ALBUM').album);
    else if (path === `/api/timeline/buckets?${q}&order=asc`) body = JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ timeBucket: `2020-01-${String(i + 1).padStart(2, '0')}`, count: 1 })));
    else { caps.push(init.maxBytes!); body = bucketBody; }
    // the fake honours maxBytes like SafeFetch does
    if (init.maxBytes !== undefined && body.length > init.maxBytes) throw new Error('response too large');
    return new Response(body, { headers: { 'content-type': 'application/json' } });
  };
  await assert.rejects(immichSource(f, { budgetBytes: 3000 }).list(ref), (e: unknown) => e instanceof AlbumFailure && e.reason === 'unreachable');
  assert.ok(caps.length > 1 && caps.length < 10, `stopped once the budget was spent (${caps.length} buckets)`);
  const { f: g } = fake({ [`/api/shared-links/me?key=${KEY}`]: () => json(link('INDIVIDUAL', [asset(1)])) });
  let seen = 0;
  await immichSource(async (url, init) => { seen = init!.maxBytes!; return g(url, init); }).list(ref);
  assert.ok(seen > 0 && seen <= 40 * 1024 * 1024);
  caps.length = 0;
  await assert.rejects(immichSource(f, { budgetBytes: 1e9 }).list(ref).then(() => { throw new Error('done'); }), /done/);
  assert.ok(caps.every((c) => c <= 4 * 1024 * 1024), 'a bucket asks for 4 MB at most');
});
test('images are fetched as streamed bodies', async () => {
  const inits: any[] = [];
  const src = immichSource(async (_url, init) => { inits.push(init); return new Response('x', { headers: { 'content-type': 'image/jpeg' } }); });
  await src.image(ref, uuid(1), 'full');
  assert.equal(inits[0].streamBody, true);
});
