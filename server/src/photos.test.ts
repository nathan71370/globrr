import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';
import { AlbumFailure, type AlbumListing, type AlbumSource, type Photo } from './albums/index.ts';
import type { Albums } from './photos.ts';

const KEY = 'k'.repeat(40);
const IMMICH = `https://photos.example.com/share/${KEY}`;
const ICLOUD = 'https://www.icloud.com/sharedalbum/#B0aGWZuqDGlvwvM';
const GOOGLE = 'https://photos.app.goo.gl/AbCdEf123';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const photos = (n: number, from = 1): Photo[] => Array.from({ length: n }, (_, i) => ({ id: uuid(from + i), width: 4032, height: 3024, takenAt: new Date(Date.UTC(2025, 3, 2) + i * 60_000).toISOString(), video: false }));

/** A fake source: `listing` per album key or token, images answered by `image`. */
function source(listing: (key: string) => AlbumListing | Promise<AlbumListing>, image?: (id: string, size: string) => Response) {
  const calls = { list: 0, image: [] as string[] };
  const s: AlbumSource<any> = {
    async list(ref) { calls.list++; return listing(ref.key ?? ref.token); },
    async image(_ref, id, size) { calls.image.push(`${id}:${size}`); return image ? image(id, size) : new Response(`img ${id} ${size}`, { headers: { 'content-type': 'image/jpeg' } }); },
  };
  return { s, calls };
}
function setup(listing: (key: string) => AlbumListing | Promise<AlbumListing> = () => ({ photos: photos(3), total: 3, title: 'Japan 2025' }), image?: (id: string, size: string) => Response) {
  const immich = source(listing, image);
  const icloud = source(listing, image);
  const albums: Albums = { immich: immich.s, icloud: icloud.s };
  const r = rig({ albums });
  return { r, immich: immich.calls, icloud: icloud.calls };
}
async function trip(r: ReturnType<typeof rig>, albumUrl: string | null, title = 'Japan') {
  return (await r.post('/api/trips', { title, albumUrl })).body.trip;
}

test('no link: provider null; Google or any other link: open only', async () => {
  const { r, immich } = setup();
  const none = await trip(r, null);
  assert.deepEqual((await r.get(`/api/trips/${none.id}/photos`)).body, { provider: null, openUrl: null, title: null, total: 0, page: 1, pages: 0, photos: null, error: null });
  const g = await trip(r, GOOGLE);
  assert.deepEqual((await r.get(`/api/trips/${g.id}/photos`)).body, { provider: 'google', openUrl: GOOGLE, title: null, total: 0, page: 1, pages: 0, photos: null, error: null });
  const other = await trip(r, 'https://example.com/my-holiday');
  const o = (await r.get(`/api/trips/${other.id}/photos`)).body;
  assert.equal(o.provider, 'link');
  assert.equal(o.openUrl, 'https://example.com/my-holiday');
  assert.equal(o.photos, null);
  assert.equal(immich.list, 0);
});
test('Immich link: photos, total, pages of 120', async () => {
  const { r } = setup(() => ({ photos: photos(250), total: 2600, title: 'Japan 2025' }));
  const t = await trip(r, IMMICH);
  const p1 = (await r.get(`/api/trips/${t.id}/photos`)).body;
  assert.equal(p1.provider, 'immich');
  assert.equal(p1.openUrl, IMMICH);
  assert.equal(p1.title, 'Japan 2025');
  assert.equal(p1.total, 2600);
  assert.equal(p1.pages, 3);
  assert.equal(p1.page, 1);
  assert.equal(p1.photos.length, 120);
  assert.deepEqual(p1.photos[0], photos(1)[0]);
  assert.equal(p1.error, null);
  const p3 = (await r.get(`/api/trips/${t.id}/photos?page=3`)).body;
  assert.equal(p3.page, 3);
  assert.equal(p3.photos.length, 10);
  assert.equal(p3.photos[9].id, uuid(250));
  assert.equal((await r.get(`/api/trips/${t.id}/photos?page=4`)).body.photos.length, 0);
  for (const bad of ['0', '-1', 'x', '1.5']) assert.equal((await r.get(`/api/trips/${t.id}/photos?page=${bad}`)).status, 400, bad);
});
test('steps carry their own album; iCloud goes to the iCloud source', async () => {
  const { r, icloud, immich } = setup();
  const t = await trip(r, IMMICH);
  const s = (await r.post(`/api/trips/${t.id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, albumUrl: ICLOUD })).body.trip.steps[0];
  const out = (await r.get(`/api/steps/${s.id}/photos`)).body;
  assert.equal(out.provider, 'icloud');
  assert.equal(out.openUrl, ICLOUD);
  assert.equal(out.photos.length, 3);
  assert.deepEqual([icloud.list, immich.list], [1, 0]);
  assert.equal((await r.get(`/api/steps/${s.id}/photos/${uuid(2)}?size=full`)).body, `img ${uuid(2)} full`);
  assert.deepEqual(icloud.image, [`${uuid(2)}:full`]);
  assert.equal((await r.get('/api/steps/9999/photos')).status, 404);
});
test('any member reads the photos of another member’s trip; unknown trip is 404', async () => {
  const { r } = setup();
  const t = await trip(r, IMMICH);
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.photos.length, 3);
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}`)).status, 200);
  assert.equal((await r.get('/api/trips/9999/photos')).status, 404);
  assert.equal((await r.get('/api/trips/abc/photos')).status, 404);
  r.setMembers([{ userId: 2, pseudo: 'Bob' }]);   // Camille is no longer a member of the app
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).status, 404);
});
test('a failing source: 200 with the error, the link still offered', async () => {
  const { r } = setup(() => { throw new AlbumFailure('gone'); });
  const t = await trip(r, IMMICH);
  assert.deepEqual((await r.get(`/api/trips/${t.id}/photos`)).body, { provider: 'immich', openUrl: IMMICH, title: null, total: 0, page: 1, pages: 0, photos: null, error: 'gone' });
  const { r: r2 } = setup(() => { throw new Error('surprise'); });
  const t2 = await trip(r2, IMMICH);
  const log = mock.method(console, 'error', () => {});
  try {
    assert.equal((await r2.get(`/api/trips/${t2.id}/photos`)).body.error, 'unreachable');
    assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]), ['album immich: surprise']);   // the provider and the error, never the address
  } finally {
    log.mock.restore();
  }
});
test('listings are cached 10 minutes, failures 1 minute', async () => {
  let fail = false;
  const { r, immich } = setup(() => { if (fail) throw new AlbumFailure('unreachable'); return { photos: photos(3), total: 3, title: null }; });
  const t = await trip(r, IMMICH);
  await r.get(`/api/trips/${t.id}/photos`);
  await r.get(`/api/trips/${t.id}/photos?page=2`);
  assert.equal(immich.list, 1);
  r.advance(9 * 60_000);
  await r.get(`/api/trips/${t.id}/photos`);
  assert.equal(immich.list, 1);
  r.advance(2 * 60_000);
  fail = true;
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.error, 'unreachable');
  assert.equal(immich.list, 2);
  fail = false;
  r.advance(30_000);
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.error, 'unreachable');
  assert.equal(immich.list, 2);
  r.advance(31_000);
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.error, null);
  assert.equal(immich.list, 3);
});
test('the image route streams the bytes with cache and safety headers', async () => {
  const { r, immich } = setup();
  const t = await trip(r, IMMICH);
  const res = await r.app.request(`/api/trips/${t.id}/photos/${uuid(1)}?size=thumb`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), `img ${uuid(1)} thumb`);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cache-control'), 'private, max-age=86400');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('content-disposition'), 'inline');
  assert.equal(immich.list, 1, 'listed to know the photo');
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}`)).body, `img ${uuid(1)} thumb`);   // thumb by default
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}?size=original`)).status, 400);
  assert.equal(immich.list, 1);
});
test('the image route: only photos of that album, only images, upstream headers not passed through', async () => {
  const { r, immich } = setup((key) => ({ photos: key === KEY ? photos(2) : photos(2, 100), total: 2, title: null }), (id) => {
    if (id === uuid(2)) return new Response('<html><script>alert(1)</script>', { headers: { 'content-type': 'text/html' } });
    if (id === uuid(101)) return new Response('<svg onload="alert(1)"/>', { headers: { 'content-type': 'image/svg+xml' } });
    return new Response('jpeg', { headers: { 'content-type': 'image/jpeg; charset=binary', 'set-cookie': 'a=b', 'access-control-allow-origin': '*', location: 'https://evil.example.com', 'content-security-policy': 'none' } });
  });
  const a = await trip(r, IMMICH, 'A');
  const b = await trip(r, `https://photos.example.com/share/${'b'.repeat(40)}`, 'B');
  assert.equal((await r.get(`/api/trips/${a.id}/photos/${uuid(9)}`)).status, 404);
  assert.equal((await r.get(`/api/trips/${b.id}/photos/${uuid(1)}`)).status, 404);   // a photo of trip A asked through trip B
  assert.deepEqual(immich.image, [], 'a photo outside the album never reaches the source');
  assert.equal((await r.get(`/api/trips/${a.id}/photos/${uuid(2)}`)).status, 502);   // text/html
  assert.equal((await r.get(`/api/trips/${b.id}/photos/${uuid(101)}`)).status, 502);   // SVG can carry script
  const ok = await r.get(`/api/trips/${a.id}/photos/${uuid(1)}`);
  assert.equal(ok.status, 200);
  for (const h of ['set-cookie', 'access-control-allow-origin', 'location']) assert.equal(ok.headers.get(h), null, h);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  const g = await trip(r, GOOGLE, 'G');
  const before = immich.image.length;
  assert.equal((await r.get(`/api/trips/${g.id}/photos/${uuid(1)}`)).status, 404);
  assert.equal(immich.image.length, before);
});
test('the cache follows the album, not the spelling of its link', async () => {
  const { r, immich, icloud } = setup();
  const a = await trip(r, IMMICH, 'A');
  const b = await trip(r, `${IMMICH}/`, 'B');
  const c = await trip(r, `${IMMICH}?x=1#y`, 'C');
  for (const t of [a, b, c]) assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.photos.length, 3);
  assert.equal(immich.list, 1);
  const d = await trip(r, ICLOUD, 'D');
  const e = await trip(r, 'https://www.icloud.com/sharedalbum/fr-fr/#B0aGWZuqDGlvwvM', 'E');
  for (const t of [d, e]) assert.equal((await r.get(`/api/trips/${t.id}/photos`)).body.photos.length, 3);
  assert.equal(icloud.list, 1);
  // the same key on another server is another album
  const other = await trip(r, `https://other.example.com/share/${KEY}`, 'F');
  await r.get(`/api/trips/${other.id}/photos`);
  assert.equal(immich.list, 2);
});
test('the image route: a source failure is 404 when gone, 502 otherwise', async () => {
  let reason: 'gone' | 'unreachable' = 'gone';
  const { r } = setup(undefined, () => { throw new AlbumFailure(reason); });
  const t = await trip(r, IMMICH);
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}`)).status, 404);
  reason = 'unreachable';
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}`)).status, 502);
});
test('rate limits per member: 60 listings and 1 200 images a minute', async () => {
  const { r } = setup();
  const t = await trip(r, IMMICH);
  for (let i = 0; i < 60; i++) assert.equal((await r.get(`/api/trips/${t.id}/photos`)).status, 200);
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).status, 429);
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).status, 200, 'per member');
  r.as(1, 'Camille');
  r.advance(60_000);
  assert.equal((await r.get(`/api/trips/${t.id}/photos`)).status, 200);
  for (let i = 0; i < 1200; i++) assert.equal((await r.app.request(`/api/trips/${t.id}/photos/${uuid(1)}`)).status, 200);
  assert.equal((await r.get(`/api/trips/${t.id}/photos/${uuid(1)}`)).status, 429);
});
test('signed out: 401 on both routes', async () => {
  const { r } = setup();
  const t = await trip(r, IMMICH);
  const s = (await r.post(`/api/trips/${t.id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, albumUrl: IMMICH })).body.trip.steps[0];
  r.setAuth({ status: 'signedOut' });
  for (const p of [`/api/trips/${t.id}/photos`, `/api/trips/${t.id}/photos/${uuid(1)}`, `/api/steps/${s.id}/photos`, `/api/steps/${s.id}/photos/${uuid(1)}`])
    assert.equal((await r.get(p)).status, 401, p);
});
test('without album sources (no configuration) a known provider reports unreachable', async () => {
  const r = rig();
  const t = await trip(r, IMMICH);
  const out = (await r.get(`/api/trips/${t.id}/photos`)).body;
  assert.equal(out.error, 'unreachable');
  assert.equal(out.openUrl, IMMICH);
});
test('concurrent requests for one album share one listing', async () => {
  let release!: () => void;
  const gate = new Promise<void>((ok) => { release = ok; });
  const { r, immich } = setup(async () => { await gate; return { photos: photos(3), total: 3, title: null }; });
  const t = await trip(r, IMMICH);
  const all = Promise.all([r.get(`/api/trips/${t.id}/photos`), r.get(`/api/trips/${t.id}/photos/${uuid(1)}`), r.get(`/api/trips/${t.id}/photos`)]);
  await new Promise((ok) => setTimeout(ok, 10));
  release();
  assert.deepEqual((await all).map((x) => x.status), [200, 200, 200]);
  assert.equal(immich.list, 1);
});
