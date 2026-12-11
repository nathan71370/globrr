import { test } from 'node:test';
import assert from 'node:assert/strict';
import { API_KEY, ORIGIN, fakeImmich, type FakeAsset, type FakeOptions } from './fakeImmich.ts';
import { LibraryFailure, readLibrary } from './immichLibrary.ts';

const TOKYO = { lat: 35.6762, lng: 139.6503 };
const assets: FakeAsset[] = [
  { at: '2025-04-02T01:00:00', offset: 9, ...TOKYO, city: 'Tokyo', country: 'Japan' },
  { at: '2025-04-02T23:30:00.5', offset: 9, ...TOKYO, city: 'Tokyo', country: 'Japan' },
  { at: '2025-04-03T02:00:00', offset: 9, lat: null, lng: null },
  { at: '2025-05-10T12:00:00', offset: -4.5, lat: 10.5, lng: -66.9, city: 'Caracas', country: 'Venezuela' },
  // No offset: the local time is guessed from the longitude (-66.9° → UTC-4).
  { at: '2025-05-12T12:00:00', offset: null, lat: 10.5, lng: -66.9, city: 'Caracas', country: 'Atlantis' },
  { at: '2025-05-11T12:00:00', lat: 10.5, lng: -66.9, trashed: true },
];

async function read(opts: Partial<FakeOptions> = {}, extra: { signal?: AbortSignal; apiKey?: string; maxPoints?: number; bucketBytes?: number; budgetBytes?: number } = {}) {
  const fake = fakeImmich({ assets, ...opts });
  const progress: [number, number | null][] = [];
  const run = readLibrary({
    origin: ORIGIN, apiKey: extra.apiKey ?? API_KEY, fetch: fake.fetch, signal: extra.signal ?? AbortSignal.timeout(5000),
    onProgress: (done, total) => progress.push([done, total]),
    limits: { maxPoints: extra.maxPoints, bucketBytes: extra.bucketBytes, budgetBytes: extra.budgetBytes },
  });
  return { run, fake, progress };
}
async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof LibraryFailure, String(err));
    assert.ok(!err.message.includes(API_KEY) && !(err.stack ?? '').includes(API_KEY));
    return err.code;
  }
  assert.fail('no failure');
}

test('reads time, place and city of every geotagged photo; local time from the offset', async () => {
  const { run, fake, progress } = await read();
  const { points, skippedMonths } = await run;
  points.sort((a, b) => a.utc - b.utc);
  assert.equal(skippedMonths, 0);
  // Immich's English country name becomes an ISO code when it is known.
  assert.deepEqual(points, [
    { t: Date.parse('2025-04-02T10:00:00Z'), utc: Date.parse('2025-04-02T01:00:00Z'), ...TOKYO, city: 'Tokyo', country: 'JP' },
    { t: Date.parse('2025-04-03T08:30:00.500Z'), utc: Date.parse('2025-04-02T23:30:00.500Z'), ...TOKYO, city: 'Tokyo', country: 'JP' },
    { t: Date.parse('2025-05-10T07:30:00Z'), utc: Date.parse('2025-05-10T12:00:00Z'), lat: 10.5, lng: -66.9, city: 'Caracas', country: 'VE' },
    { t: Date.parse('2025-05-12T08:00:00Z'), utc: Date.parse('2025-05-12T12:00:00Z'), lat: 10.5, lng: -66.9, city: 'Caracas', country: null },
  ]);
  // Version first, without the key; then the timeline with the key in its header, never in the address.
  assert.equal(new URL(fake.calls[0].url).pathname, '/api/server/version');
  assert.equal(fake.calls[0].key, null);
  for (const c of fake.calls.slice(1)) {
    assert.equal(c.key, API_KEY);
    assert.ok(!c.url.includes(API_KEY));
    const q = new URL(c.url).searchParams;
    assert.equal(q.get('withCoordinates'), 'true');
    assert.equal(q.get('hasCoordinates'), 'true');
  }
  assert.deepEqual(fake.calls.slice(1).map((c) => new URL(c.url).pathname).sort(), ['/api/timeline/bucket', '/api/timeline/bucket', '/api/timeline/buckets']);
  // Progress: the total from the buckets, then each bucket read.
  assert.deepEqual(progress[0], [0, 5]);
  assert.deepEqual(progress.at(-1), [5, 5]);
});

test('large libraries: buckets read newest first, points capped', async () => {
  const many: FakeAsset[] = Array.from({ length: 40 }, (_, i) => ({ at: `20${10 + Math.floor(i / 4)}-0${1 + (i % 4)}-15T10:00:00`, lat: 1 + i, lng: 1 + i, city: null }));
  const { run } = await read({ assets: many }, { maxPoints: 10 });
  const { points } = await run;
  assert.ok(points.length >= 10 && points.length < 40, String(points.length));
  // The newest photos are the ones kept.
  assert.ok(points.every((p) => p.t >= Date.parse('2016-01-01T00:00:00Z')), JSON.stringify(points.map((p) => new Date(p.t).toISOString())));
});

test('each failure has its code, and never carries the key', async () => {
  assert.equal(await failure((await read({ refuse: 401, refusalBody: { message: `bad key ${API_KEY}` } })).run), 'unauthorized');
  assert.equal(await failure((await read({}, { apiKey: 'wrong-key-0123456789' })).run), 'unauthorized');
  assert.equal(await failure((await read({ refuse: 403 })).run), 'forbidden');
  // A 403 page that is not Immich's JSON: a firewall or CDN in front.
  assert.equal(await failure((await read({ refuse: '403html' })).run), 'proxy');
  // A proxy in front refusing every request, the version check included.
  assert.equal(await failure((await read({ proxy: 'challenge' })).run), 'proxy');
  assert.equal(await failure((await read({ proxy: '503html' })).run), 'proxy');
  // Neither JSON nor HTML: not known to be a proxy.
  assert.equal(await failure((await read({ proxy: '403text' })).run), 'not_immich');
  assert.equal(await failure((await read({ version: 'html' })).run), 'not_immich');
  assert.equal(await failure((await read({ version: 404 })).run), 'not_immich');
  assert.equal(await failure((await read({ version: { major: 1, minor: 132, patch: 0 } })).run), 'not_immich');
  assert.equal(await failure((await read({ down: true })).run), 'unreachable');
  assert.equal(await failure((await read({ address: '192.168.1.20' })).run), 'blocked');
  assert.equal(await failure((await read({ hang: true }, { signal: AbortSignal.timeout(50) })).run), 'timeout');
});

test('a key with characters that cannot go in a header is refused before any request', async () => {
  const { run, fake } = await read({}, { apiKey: 'bad\nkey' });
  assert.equal(await failure(run), 'unauthorized');
  assert.equal(fake.calls.length, 0);
});

test('a server that ignores withCoordinates (too old) is not taken for a library without positions', async () => {
  const fake = fakeImmich({ assets });
  const f: typeof fake.fetch = (url, init) => fake.fetch(url.replace('withCoordinates=true', 'withCoordinates=false'), init);
  await assert.rejects(readLibrary({ origin: ORIGIN, apiKey: API_KEY, fetch: f, signal: AbortSignal.timeout(5000), onProgress: () => {} }), (e: any) => e.code === 'not_immich');
});

test('a month too large to read is skipped and counted; a spent overall budget is too_large', async () => {
  const big: FakeAsset[] = [
    ...Array.from({ length: 400 }, (_, i) => ({ at: `2025-03-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00`, lat: 10, lng: 10, city: 'Big month' })),
    { at: '2025-04-02T10:00:00', lat: 20, lng: 20, city: 'Small' },
    { at: '2025-05-02T10:00:00', lat: 30, lng: 30, city: 'Small' },
  ];
  const { run } = await read({ assets: big }, { bucketBytes: 20_000 });
  const { points, skippedMonths } = await run;
  assert.equal(skippedMonths, 1);
  assert.deepEqual(points.map((p) => p.lat).sort(), [20, 30]);
  assert.equal(await failure((await read({ assets: big }, { budgetBytes: 30_000 })).run), 'too_large');
});

test('at most two months are read at once', async () => {
  const many: FakeAsset[] = Array.from({ length: 12 }, (_, i) => ({ at: `2024-${String(1 + i).padStart(2, '0')}-10T10:00:00`, lat: 5, lng: 5, city: null }));
  const { run, fake } = await read({ assets: many, delayMs: 5 });
  await run;
  assert.equal(fake.maxInFlight(), 2);
});

test('a long city name is cut by characters, never inside an emoji', async () => {
  const city = `${'a'.repeat(119)}😀b`;
  const { run } = await read({ assets: [{ at: '2025-04-02T10:00:00', lat: 5, lng: 5, city }] });
  const [p] = (await run).points;
  assert.equal(p.city, `${'a'.repeat(119)}😀`);
});
