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
  { at: '2025-05-11T12:00:00', lat: 10.5, lng: -66.9, trashed: true },
];

async function read(opts: Partial<FakeOptions> = {}, extra: { signal?: AbortSignal; apiKey?: string; maxPoints?: number } = {}) {
  const fake = fakeImmich({ assets, ...opts });
  const progress: [number, number | null][] = [];
  const run = readLibrary({
    origin: ORIGIN, apiKey: extra.apiKey ?? API_KEY, fetch: fake.fetch, signal: extra.signal ?? AbortSignal.timeout(5000),
    onProgress: (done, total) => progress.push([done, total]),
    ...(extra.maxPoints ? { limits: { maxPoints: extra.maxPoints } } : {}),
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
  const points = (await run).sort((a, b) => a.t - b.t);
  assert.deepEqual(points, [
    { t: Date.parse('2025-04-02T10:00:00Z'), ...TOKYO, city: 'Tokyo', country: null },
    { t: Date.parse('2025-04-03T08:30:00.500Z'), ...TOKYO, city: 'Tokyo', country: null },
    { t: Date.parse('2025-05-10T07:30:00Z'), lat: 10.5, lng: -66.9, city: 'Caracas', country: null },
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
  assert.deepEqual(progress[0], [0, 4]);
  assert.deepEqual(progress.at(-1), [4, 4]);
});

test('large libraries: buckets read newest first, points capped', async () => {
  const many: FakeAsset[] = Array.from({ length: 40 }, (_, i) => ({ at: `20${10 + Math.floor(i / 4)}-0${1 + (i % 4)}-15T10:00:00`, lat: 1 + i, lng: 1 + i, city: null }));
  const { run } = await read({ assets: many }, { maxPoints: 10 });
  const points = await run;
  assert.ok(points.length >= 10 && points.length < 40, String(points.length));
  // The newest photos are the ones kept.
  assert.ok(points.every((p) => p.t >= Date.parse('2016-01-01T00:00:00Z')), JSON.stringify(points.map((p) => new Date(p.t).toISOString())));
});

test('each failure has its code, and never carries the key', async () => {
  assert.equal(await failure((await read({ refuse: 401, refusalBody: { message: `bad key ${API_KEY}` } })).run), 'unauthorized');
  assert.equal(await failure((await read({}, { apiKey: 'wrong-key-0123456789' })).run), 'unauthorized');
  assert.equal(await failure((await read({ refuse: 403 })).run), 'forbidden');
  // A 403 page that is not Immich's JSON: a firewall or CDN in front.
  assert.equal(await failure((await read({ refuse: '403html' })).run), 'unreachable');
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
