import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AlbumFailure } from './index.ts';
import { icloudSource, partitionHost } from './icloud.ts';
import { BlockedAddress, type SafeFetch } from './safeFetch.ts';

const TOKEN = 'B0aGWZuqDGlvwvM';   // partition "0a" in base 62 = 36
const ref = { provider: 'icloud' as const, token: TOKEN };
const BASE = `https://p36-sharedstreams.icloud.com/${TOKEN}/sharedstreams`;
const G = ['1F6DA863-398D-4BA6-9980-350C982F6276', '50E5E216-C43E-4A7A-BF1B-0E89F300E0BB', 'CCD5E104-BB18-4651-B529-6ED056857D96'];

/** Derivatives as webstream gives them: keyed by height (photos) or quality (videos), numbers as strings. */
const der = (checksum: string, w: number, h: number) => ({ checksum, width: String(w), height: String(h), fileSize: String(w * h) });
const photo = (guid: string, date: string, over: Record<string, unknown> = {}) => ({
  batchGuid: '5ADA58B9-F8A5-4DB9-981E-8691D8BE7596', photoGuid: guid, dateCreated: date, batchDateCreated: '2025-05-01T07:19:44Z',
  contributorFirstName: 'Camille', contributorLastName: 'Example', contributorFullName: 'Camille Example', caption: '', width: '3024', height: '4032',
  derivatives: { '342': der(`${guid}-342`, 257, 342), '2049': der(`${guid}-2049`, 1537, 2049), '1024': der(`${guid}-1024`, 768, 1024) },
  ...over,
});
const video = (guid: string, date: string) => photo(guid, date, {
  mediaAssetType: 'video', width: '1920', height: '1080',
  derivatives: { PosterFrame: der(`${guid}-poster`, 1920, 1080), '720p': der(`${guid}-720p`, 1280, 720), '360p': der(`${guid}-360p`, 640, 360) },
});
const stream = (photos: unknown[]) => ({ streamName: 'Japan 2025', userFirstName: 'Camille', userLastName: 'Example', streamCtag: 'FT=-@RU=x@S=9', itemsReturned: String(photos.length), locations: {}, photos });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

type Call = { url: string; body: any; method: string };
function fake(handler: (url: string, body: any) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f: SafeFetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, method: init.method ?? 'GET' });
    return handler(url, body);
  };
  return { f, calls };
}

test('partition host from the token', () => {
  assert.equal(partitionHost('B0aGWZuqDGlvwvM'), 'p36-sharedstreams.icloud.com');   // "0a" = 36
  assert.equal(partitionHost('B05GWZuqDGlvwvM'), 'p05-sharedstreams.icloud.com');   // padded to two digits
  assert.equal(partitionHost('A5abcdefghijklm'), 'p05-sharedstreams.icloud.com');   // after "A", one character
  assert.equal(partitionHost('B1gJq4WnLJFqiGq'), 'p104-sharedstreams.icloud.com');  // "1g" = 62 + 42
  assert.equal(partitionHost('B2T5oqs3q2VPkhS'), 'p153-sharedstreams.icloud.com');  // above 99: three digits
});
test('a stream of 3 photos (one video) lists oldest first, with title and sizes', async () => {
  const { f, calls } = fake((url) => {
    assert.equal(url, `${BASE}/webstream`);
    return json(stream([photo(G[2], '2025-04-10T08:00:00Z'), video(G[1], '2025-04-05T08:00:00Z'), photo(G[0], '2025-04-02T08:00:00Z')]));
  });
  const out = await icloudSource(f).list(ref);
  assert.deepEqual(out, {
    title: 'Japan 2025',
    total: 3,
    photos: [
      { id: G[0], width: 1537, height: 2049, takenAt: '2025-04-02T08:00:00.000Z', video: false },
      { id: G[1], width: 1920, height: 1080, takenAt: '2025-04-05T08:00:00.000Z', video: true },
      { id: G[2], width: 1537, height: 2049, takenAt: '2025-04-10T08:00:00.000Z', video: false },
    ],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  // A made-up but well-formed tag: with `null`, Apple may answer an empty list to a client it thinks is up to date.
  assert.match(calls[0].body.streamCtag, /^FT=-@RU=/);
});
test('a tag refused by Apple falls back to null', async () => {
  const { f, calls } = fake((_url, body) => (body.streamCtag === null ? json(stream([photo(G[0], '2025-04-02T08:00:00Z')])) : json({}, 400)));
  assert.equal((await icloudSource(f).list(ref)).total, 1);
  assert.deepEqual(calls.map((c) => c.body.streamCtag === null), [false, true]);
});
test('an empty list for the made-up tag is asked once more with null', async () => {
  const { f, calls } = fake((_url, body) => json(stream(body.streamCtag === null ? [photo(G[0], '2025-04-02T08:00:00Z')] : [])));
  assert.equal((await icloudSource(f).list(ref)).total, 1);
  assert.deepEqual(calls.map((c) => c.body.streamCtag === null), [false, true]);
  // empty both ways: the album is empty, asked twice only
  const empty = fake(() => json(stream([])));
  assert.equal((await icloudSource(empty.f).list(ref)).total, 0);
  assert.equal(empty.calls.length, 2);
  // already asked with null after a refused tag: not a third time
  const refused = fake((_url, body) => (body.streamCtag === null ? json(stream([])) : json({}, 400)));
  assert.equal((await icloudSource(refused.f).list(ref)).total, 0);
  assert.equal(refused.calls.length, 2);
});
test('a 330 answer is retried once on the announced host, which must be under icloud.com', async () => {
  const moved = (host: string, inBody = true) => json(inBody ? { 'X-Apple-MMe-Host': host } : {}, 330, inBody ? {} : { 'X-Apple-MMe-Host': host });
  {
    const { f, calls } = fake((url) => (url.startsWith('https://p36-') ? moved('p104-sharedstreams.icloud.com') : json(stream([photo(G[0], '2025-04-02T08:00:00Z')]))));
    assert.equal((await icloudSource(f).list(ref)).total, 1);
    assert.deepEqual(calls.map((c) => c.url), [`${BASE}/webstream`, `https://p104-sharedstreams.icloud.com/${TOKEN}/sharedstreams/webstream`]);
  }
  {
    const { f, calls } = fake((url) => (url.startsWith('https://p36-') ? moved('p23-sharedstreams.icloud.com', false) : json(stream([]))));
    assert.equal((await icloudSource(f).list(ref)).total, 0);   // the host may come in a header only
    assert.equal(calls[1].url, `https://p23-sharedstreams.icloud.com/${TOKEN}/sharedstreams/webstream`);
  }
  for (const host of ['evil.example.com', 'p23-sharedstreams.icloud.com.evil.example', 'icloud.com@evil.example', 'p23.icloud.com/x', 'p23.icloud.com:8443', '']) {
    const { f, calls } = fake(() => moved(host));
    await assert.rejects(icloudSource(f).list(ref), (e: unknown) => e instanceof AlbumFailure && e.reason === 'unreachable', host);
    assert.equal(calls.length, 1, host);
  }
  {
    const { f, calls } = fake(() => moved('p104-sharedstreams.icloud.com'));   // a second 330 is not followed
    await assert.rejects(icloudSource(f).list(ref), AlbumFailure);
    assert.equal(calls.length, 2);
  }
});
test('image(): asks webasseturls for the guid, picks the derivative, fetches the returned address; cached', async () => {
  let clock = 0;
  const assetUrl = (checksum: string) => ({ url_location: 'cvws.icloud-content.com', url_path: `/S/${checksum}/IMG.JPG?o=x&e=1` });
  const { f, calls } = fake((url, body) => {
    if (url.endsWith('/webstream')) return json(stream([photo(G[0], '2025-04-02T08:00:00Z'), video(G[1], '2025-04-05T08:00:00Z')]));
    if (url.endsWith('/webasseturls')) {
      const items: Record<string, unknown> = {};
      for (const g of body.photoGuids) for (const s of ['342', '1024', '2049', 'poster', '720p', '360p']) items[`${g}-${s}`] = assetUrl(`${g}-${s}`);
      return json({ locations: { 'cvws.icloud-content.com': { scheme: 'https', hosts: ['cvws.icloud-content.com'] } }, items });
    }
    return new Response(`bytes of ${new URL(url).pathname}`, { headers: { 'content-type': 'image/jpeg' } });
  });
  const src = icloudSource(f, { now: () => clock });
  // thumb: the smallest derivative at least 300 px high; full: the largest
  assert.equal(await (await src.image(ref, G[0], 'thumb')).text(), `bytes of /S/${G[0]}-342/IMG.JPG`);
  assert.equal(calls[0].url, `${BASE}/webstream`);
  assert.equal(calls[1].url, `${BASE}/webasseturls`);
  assert.deepEqual(calls[1].body.photoGuids, [G[0], G[1]]);   // a batch around the photo asked for
  assert.equal(calls[2].url, `https://cvws.icloud-content.com/S/${G[0]}-342/IMG.JPG?o=x&e=1`);
  assert.equal(await (await src.image(ref, G[0], 'full')).text(), `bytes of /S/${G[0]}-2049/IMG.JPG`);
  // a video shows its poster frame, never the film
  assert.equal(await (await src.image(ref, G[1], 'full')).text(), `bytes of /S/${G[1]}-poster/IMG.JPG`);
  assert.equal(calls.filter((c) => c.url.endsWith('/webasseturls')).length, 1, 'addresses are kept');
  assert.equal(calls.filter((c) => c.url.endsWith('/webstream')).length, 1, 'the stream is kept');
  clock += 11 * 60_000;
  await src.image(ref, G[0], 'thumb');
  assert.equal(calls.filter((c) => c.url.endsWith('/webasseturls')).length, 2, 'addresses expire after 10 minutes');
  await assert.rejects(src.image(ref, 'NOT-IN-ALBUM', 'thumb'), (e: unknown) => e instanceof AlbumFailure && e.reason === 'gone');
  await assert.rejects(src.image(ref, '../x', 'thumb'), AlbumFailure);
});
test('an asset address outside Apple’s domains is refused', async () => {
  for (const loc of ['evil.example.com', 'cvws.icloud-content.com.evil.example', 'cvws.icloud-content.com:444', 'user@cvws.icloud-content.com', '']) {
    const { f, calls } = fake((url, body) => {
      if (url.endsWith('/webstream')) return json(stream([photo(G[0], '2025-04-02T08:00:00Z')]));
      if (url.endsWith('/webasseturls')) return json({ items: Object.fromEntries(['342', '1024', '2049'].map((s) => [`${body.photoGuids[0]}-${s}`, { url_location: loc, url_path: '/S/x.jpg' }])) });
      return new Response('x');
    });
    await assert.rejects(icloudSource(f).image(ref, G[0], 'thumb'), AlbumFailure, loc);
    assert.equal(calls.length, 2, loc);
  }
  const { f, calls } = fake((url, body) => {
    if (url.endsWith('/webstream')) return json(stream([photo(G[0], '2025-04-02T08:00:00Z')]));
    return json({ items: Object.fromEntries(['342', '1024', '2049'].map((s) => [`${body.photoGuids[0]}-${s}`, { url_location: 'cvws.icloud-content.com', url_path: '@evil.example/x' }])) });
  });
  await assert.rejects(icloudSource(f).image(ref, G[0], 'thumb'), AlbumFailure);
  assert.equal(calls.length, 2);
});
test('failures: 404 is gone, an unreadable stream or 5xx is unreachable, refusals are blocked', async () => {
  const reason = async (f: SafeFetch) => {
    try { await icloudSource(f).list(ref); } catch (e) { assert.ok(e instanceof AlbumFailure, String(e)); return e.reason; }
    assert.fail('should have failed');
  };
  assert.equal(await reason(async () => new Response(null, { status: 404 })), 'gone');
  assert.equal(await reason(async () => new Response(null, { status: 410 })), 'gone');
  assert.equal(await reason(async () => json({ streamName: 'x' })), 'unreachable');
  assert.equal(await reason(async () => new Response('<html>', { status: 200 })), 'unreachable');
  assert.equal(await reason(async () => new Response(null, { status: 503 })), 'unreachable');
  assert.equal(await reason(async () => { throw new TypeError('fetch failed'); }), 'unreachable');
  assert.equal(await reason(async () => { throw new BlockedAddress(); }), 'blocked');
});
test('an empty album is an empty listing; items without a usable derivative are left out; 2 500 photos cap at 2 000', async () => {
  const { f } = fake(() => json(stream([])));
  assert.deepEqual(await icloudSource(f).list(ref), { title: 'Japan 2025', total: 0, photos: [] });
  const many = Array.from({ length: 2500 }, (_, i) => photo(`0000${String(i).padStart(4, '0')}-0000-0000-0000-000000000000`, new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString()));
  const broken = [{ photoGuid: 'X', derivatives: {} }, { photoGuid: 42 }, null];
  const { f: g } = fake(() => json(stream([...broken, ...many.reverse()])));
  const out = await icloudSource(g).list(ref);
  assert.equal(out.total, 2500);
  assert.equal(out.photos.length, 2000);
  assert.equal(out.photos[0].id, '00000000-0000-0000-0000-000000000000');
});
test('120 concurrent thumbnails of a cold album: one stream read, one webasseturls call per block of 25', async () => {
  const guids = Array.from({ length: 120 }, (_, i) => `0000${String(i).padStart(4, '0')}-0000-0000-0000-000000000000`);
  const { f, calls } = fake(async (url, body) => {
    await new Promise((ok) => setTimeout(ok, 5));
    if (url.endsWith('/webstream')) return json(stream(guids.map((g, i) => photo(g, new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString()))));
    if (url.endsWith('/webasseturls')) {
      const items: Record<string, unknown> = {};
      for (const g of body.photoGuids) for (const s of ['342', '1024', '2049']) items[`${g}-${s}`] = { url_location: 'cvws.icloud-content.com', url_path: `/S/${g}-${s}.jpg` };
      return json({ items });
    }
    return new Response('img', { headers: { 'content-type': 'image/jpeg' } });
  });
  const src = icloudSource(f);
  const out = await Promise.all(guids.map((g) => src.image(ref, g, 'thumb').then((r) => r.text())));
  assert.equal(out.length, 120);
  assert.equal(calls.filter((c) => c.url.endsWith('/webstream')).length, 1);
  const batches = calls.filter((c) => c.url.endsWith('/webasseturls')).map((c) => c.body.photoGuids);
  assert.equal(batches.length, 5);
  assert.deepEqual(batches.map((b) => b[0]).sort(), [0, 25, 50, 75, 100].map((i) => guids[i]));   // aligned blocks, no overlap
});
test('one deadline over the stream read, its 330 retry and its fallback', async () => {
  const signals: (AbortSignal | undefined)[] = [];
  const f: SafeFetch = async (url, init = {}) => {
    signals.push(init.signal);
    if (url.startsWith('https://p36-')) return json({ 'X-Apple-MMe-Host': 'p104-sharedstreams.icloud.com' }, 330);
    return new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(init.signal!.reason)));
  };
  const t0 = Date.now();
  await assert.rejects(icloudSource(f, { deadlineMs: 80 }).list(ref), (e: unknown) => e instanceof AlbumFailure && e.reason === 'unreachable');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(signals.length, 2);
  assert.ok(signals[0] && signals[0] === signals[1]);
});
test('iCloud images are fetched as streamed bodies', async () => {
  const inits: any[] = [];
  const { f } = fake((url, body) => {
    if (url.endsWith('/webstream')) return json(stream([photo(G[0], '2025-04-02T08:00:00Z')]));
    if (url.endsWith('/webasseturls')) return json({ items: Object.fromEntries(['342', '1024', '2049'].map((s) => [`${body.photoGuids[0]}-${s}`, { url_location: 'cvws.icloud-content.com', url_path: '/S/x.jpg' }])) });
    return new Response('img', { headers: { 'content-type': 'image/jpeg' } });
  });
  await icloudSource(async (url, init) => { inits.push(init); return f(url, init); }).image(ref, G[0], 'thumb');
  assert.equal(inits[inits.length - 1].streamBody, true);
});
