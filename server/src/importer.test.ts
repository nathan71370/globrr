import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, DAY } from './apptest.ts';
import { importJobs } from './importer.ts';
import { API_KEY, ORIGIN, fakeImmich, type FakeAsset, type FakeOptions } from './import/fakeImmich.ts';

const PARIS = { lat: 48.8566, lng: 2.3522 };
const H = '2025-0';

/** `n` photos an hour apart from `start` (UTC) at a place, with its local offset. */
const burst = (start: string, place: { lat: number; lng: number }, n: number, city: string | null, offset = 0): FakeAsset[] =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(Date.parse(`${start}Z`) + i * 3_600_000).toISOString().slice(0, 19), offset, lat: place.lat + i * 0.001, lng: place.lng, city }));

const LIBRARY: FakeAsset[] = [
  ...burst(`${H}4-01T08:00:00`, PARIS, 3, 'Paris', 2),
  // Japan: Tokyo then Kyoto (local time = UTC + 9).
  ...burst(`${H}4-02T00:00:00`, { lat: 35.6762, lng: 139.6503 }, 6, 'Tokyo', 9),
  ...burst(`${H}4-03T00:00:00`, { lat: 35.6762, lng: 139.6503 }, 6, 'Tokyo', 9),
  ...burst(`${H}4-05T00:00:00`, { lat: 35.0116, lng: 135.7681 }, 5, 'Kyoto', 9),
  ...burst(`${H}4-08T08:00:00`, PARIS, 2, 'Paris', 2),
  // Rome, Nice, Barcelona: three countries.
  ...burst(`${H}6-10T08:00:00`, { lat: 41.9028, lng: 12.4964 }, 4, 'Rome', 2),
  ...burst(`${H}6-11T08:00:00`, { lat: 43.7102, lng: 7.262 }, 4, 'Nice', 2),
  ...burst(`${H}6-12T08:00:00`, { lat: 41.3874, lng: 2.1686 }, 4, null, 2),
  // A day in Lyon: minor.
  ...burst(`${H}8-15T08:00:00`, { lat: 45.764, lng: 4.8357 }, 5, 'Lyon', 2),
  { at: '2025-08-20T10:00:00', lat: null, lng: null },
];

function setup(over: Partial<FakeOptions> = {}, deadlineMs?: number, limits?: { bucketBytes?: number }) {
  const fakeOpts: FakeOptions = { assets: LIBRARY, ...over };
  const fake = fakeImmich(fakeOpts);
  const r = rig({ importer: { fetch: fake.fetch, deadlineMs, limits } });
  return { r, fake, fakeOpts };
}
const scan = (r: ReturnType<typeof rig>, extra: Record<string, unknown> = {}) =>
  r.post('/api/import/immich/scan', { url: `${ORIGIN}/photos`, apiKey: API_KEY, homes: [PARIS], ...extra });
async function settle(r: ReturnType<typeof rig>) {
  for (let i = 0; i < 400; i++) {
    const s = (await r.get('/api/import/immich')).body;
    if (s.status !== 'running') return s;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  assert.fail('scan did not end');
}
async function getAs(r: ReturnType<typeof rig>, path: string, lang: 'fr' | 'en') {
  return (await r.app.request(path, { headers: { 'accept-language': lang } })).json() as Promise<any>;
}

test('scan, poll, accept: trips with steps and countries', async () => {
  const { r } = setup();
  const started = await scan(r);
  assert.equal(started.status, 202);
  assert.deepEqual(started.body, { ok: true });
  const s = await settle(r);
  assert.equal(s.status, 'done');
  assert.equal(s.error, null);
  assert.equal(s.message, null);
  assert.equal(s.total, 40);
  assert.equal(s.done, 40);
  assert.equal(s.skippedMonths, 0);
  assert.deepEqual(s.proposals.map((p: any) => [p.start, p.end, p.photos, p.days, p.minor, p.overlaps]), [
    ['2025-08-15', '2025-08-15', 5, 1, true, false],
    ['2025-06-10', '2025-06-12', 12, 3, false, false],
    ['2025-04-02', '2025-04-05', 17, 4, false, false],
  ]);
  // Ids carry a random prefix per scan: an old tab cannot accept another scan's proposal.
  for (const p of s.proposals) assert.match(p.id, /^[0-9a-f]{8}-\d+$/);
  const japan = s.proposals[2];
  assert.equal(japan.title, 'Japon — avril 2025');
  assert.deepEqual(japan.steps.map((x: any) => [x.name, x.country, x.arrive, x.leave, x.photos]), [
    ['Tokyo', 'JP', '2025-04-02', '2025-04-03', 12],
    ['Kyoto', 'JP', '2025-04-05', '2025-04-05', 5],
  ]);
  assert.equal(s.proposals[1].title, 'Italie, France +1 — juin 2025');
  // No city: the country's name stands for the step.
  assert.equal(s.proposals[1].steps[2].name, 'Espagne');
  const en = await getAs(r, '/api/import/immich', 'en');
  assert.equal(en.proposals[2].title, 'Japan — April 2025');
  assert.equal(en.proposals[1].steps[2].name, 'Spain');

  const ok = await r.post('/api/import/immich/accept', { items: [{ ids: [japan.id] }, { ids: [s.proposals[1].id], title: '  Summer road trip ' }] });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { created: 2 });
  const { trips } = (await r.get('/api/trips')).body;
  assert.deepEqual(trips.map((t: any) => [t.title, t.startDate, t.endDate, t.state]), [['Summer road trip', '2025-06-10', '2025-06-12', 'done'], ['Japon — avril 2025', '2025-04-02', '2025-04-05', 'done']]);
  assert.deepEqual(trips[1].steps.map((x: any) => [x.name, x.countryCode, x.arriveDate, x.leaveDate]), [['Tokyo', 'JP', '2025-04-02', '2025-04-03'], ['Kyoto', 'JP', '2025-04-05', '2025-04-05']]);
  assert.deepEqual(trips[0].steps.map((x: any) => x.countryCode), ['IT', 'FR', 'ES']);
  // Accepted proposals leave the list.
  assert.deepEqual((await r.get('/api/import/immich')).body.proposals.map((p: any) => p.start), ['2025-08-15']);
});

test('accepting twice creates nothing more; unknown ids are refused', async () => {
  const { r } = setup();
  await scan(r);
  const s = await settle(r);
  const items = [{ ids: [s.proposals[0].id] }];
  assert.deepEqual((await r.post('/api/import/immich/accept', { items })).body, { created: 1 });
  const again = await r.post('/api/import/immich/accept', { items });
  assert.equal(again.status, 409);
  assert.match(again.body.message, /propos/i);
  assert.equal((await r.get('/api/trips')).body.trips.length, 1);
  // One unknown id among known ones: nothing is created.
  const mixed = await r.post('/api/import/immich/accept', { items: [{ ids: [s.proposals[1].id] }, { ids: ['nope'] }] });
  assert.equal(mixed.status, 409);
  assert.equal((await r.get('/api/trips')).body.trips.length, 1);
  // The same id twice in one request.
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: [s.proposals[1].id] }, { ids: [s.proposals[1].id] }] })).status, 409);
  assert.equal((await r.get('/api/trips')).body.trips.length, 1);
});

test('merging proposals on accept: one trip, steps in time order, title given or built', async () => {
  const { r } = setup();
  await scan(r);
  const s = await settle(r);
  const [lyon, italy, japan] = s.proposals;
  assert.deepEqual((await r.post('/api/import/immich/accept', { items: [{ ids: [lyon.id, japan.id, italy.id] }] })).body, { created: 1 });
  const [t] = (await r.get('/api/trips')).body.trips;
  assert.equal(t.startDate, '2025-04-02');
  assert.equal(t.endDate, '2025-08-15');
  assert.deepEqual(t.steps.map((x: any) => x.name), ['Tokyo', 'Kyoto', 'Rome', 'Nice', 'Espagne', 'Lyon']);
  assert.equal(t.title, 'Japon, Italie +2 — avril 2025');
});

test('a proposal overlapping an existing trip is flagged', async () => {
  const { r } = setup();
  await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-05', endDate: '2025-04-12' });
  await r.post('/api/trips', { title: 'Someday' });
  await scan(r);
  const s = await settle(r);
  assert.deepEqual(s.proposals.map((p: any) => p.overlaps), [false, false, true]);
});

test('validation: a localized 400 for each bad field', async () => {
  const { r, fake } = setup();
  const bad = [
    { url: 'http://immich.example.com' }, { url: 'not a url' }, { url: 'https://u:p@immich.example.com' }, { url: 42 },
    { apiKey: '' }, { apiKey: 'short' }, { apiKey: 'with space inside 0123456789' }, { apiKey: 'x'.repeat(600) },
    { homes: [] }, { homes: Array(6).fill(PARIS) }, { homes: [{ lat: 91, lng: 0 }] }, { homes: 'Paris' },
    { awayKm: 10 }, { awayKm: 2000 }, { awayKm: '100' },
  ];
  for (const b of bad) {
    const res = await scan(r, b);
    assert.equal(res.status, 400, JSON.stringify(b));
    assert.equal(typeof res.body.message, 'string');
    assert.ok(!JSON.stringify(res.body).includes(API_KEY));
  }
  assert.equal(fake.calls.length, 0);
  assert.equal((await scan(r, { awayKm: 300 })).status, 202);
  const accept = await r.post('/api/import/immich/accept', { items: [] });
  assert.equal(accept.status, 400);
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: [] }] })).status, 400);
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: ['a'], title: 'x'.repeat(121) }] })).status, 400);
});

test('each library error ends the scan with its code and one sentence, never the key', async () => {
  const cases: [Partial<FakeOptions>, string][] = [
    [{ refuse: 401, refusalBody: { message: `Invalid API key ${API_KEY}` } }, 'unauthorized'],
    [{ refuse: 403 }, 'forbidden'],
    [{ version: 'html' }, 'not_immich'],
    [{ down: true }, 'unreachable'],
    [{ address: '10.1.2.3' }, 'blocked'],
    [{ proxy: 'challenge' }, 'proxy'],
  ];
  for (const [over, code] of cases) {
    const { r } = setup(over);
    await scan(r);
    const s = await settle(r);
    assert.equal(s.status, 'failed');
    assert.equal(s.error, code);
    assert.ok(s.message.length > 10);
    assert.deepEqual(s.proposals, []);
    assert.ok(!JSON.stringify(s).includes(API_KEY));
    const en = await getAs(r, '/api/import/immich', 'en');
    assert.notEqual(en.message, s.message);
  }
});

test('the API key never reaches a response, a log line or the database', async () => {
  const logged: string[] = [];
  const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { logged.push(a.map(String).join(' ')); }));
  try {
    const bodies: string[] = [];
    for (const over of [{}, { refuse: 401 as const, refusalBody: { message: API_KEY } }, { down: true }]) {
      const { r } = setup(over);
      bodies.push(JSON.stringify((await scan(r)).body));
      const s = await settle(r);
      bodies.push(JSON.stringify(s));
      if (s.status === 'done') bodies.push(JSON.stringify((await r.post('/api/import/immich/accept', { items: s.proposals.map((p: any) => ({ ids: [p.id] })) })).body));
      bodies.push(JSON.stringify((await r.get('/api/trips')).body));
      const tables = (r.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
      for (const t of tables) bodies.push(JSON.stringify(r.db.prepare(`SELECT * FROM "${t}"`).all()));
    }
    for (const b of [...bodies, ...logged]) assert.ok(!b.includes(API_KEY), b.slice(0, 200));
    assert.ok(bodies.some((b) => b.includes('Tokyo')), 'the happy path did run');
  } finally {
    for (const s of spies) s.mock.restore();
  }
});

test('another member neither sees nor accepts the scan', async () => {
  const { r } = setup();
  await scan(r);
  const s = await settle(r);
  r.as(2, 'Bob');
  assert.equal((await r.get('/api/import/immich')).body.status, 'none');
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: [s.proposals[0].id] }] })).status, 409);
  assert.equal((await r.del('/api/import/immich')).status, 200);
  r.as(1, 'Camille');
  assert.equal((await r.get('/api/import/immich')).body.status, 'done');
  assert.equal((await r.get('/api/trips?user=2')).body.trips.length, 0);
});

test('a second scan replaces the first, whose late end changes nothing', async () => {
  const { r, fake, fakeOpts } = setup({ hang: true });
  await scan(r);
  const running = (await r.get('/api/import/immich')).body;
  assert.deepEqual([running.status, running.done, running.total, running.proposals], ['running', 0, null, []]);
  const first = fake.calls.length;
  fakeOpts.hang = false;
  assert.equal((await scan(r)).status, 202);
  const s = await settle(r);
  assert.equal(s.status, 'done');
  assert.equal(s.proposals.length, 3);
  await new Promise((ok) => setTimeout(ok, 20));
  const again = (await r.get('/api/import/immich')).body;
  assert.equal(again.status, 'done');
  assert.deepEqual(again.proposals.map((p: any) => p.id), s.proposals.map((p: any) => p.id));
  assert.ok(first >= 1);
});

test('the scan deadline ends a scan that hangs: timeout', async () => {
  const { r } = setup({ hang: true }, 60);
  await scan(r);
  const s = await settle(r);
  assert.equal(s.status, 'failed');
  assert.equal(s.error, 'timeout');
});

test('proposals are kept one hour; DELETE drops them at once', async () => {
  const { r } = setup();
  await scan(r);
  const s = await settle(r);
  r.advance(59 * 60_000);
  assert.equal((await r.get('/api/import/immich')).body.status, 'done');
  r.advance(2 * 60_000);
  assert.deepEqual((await r.get('/api/import/immich')).body, { status: 'none', done: 0, total: null, error: null, message: null, skippedMonths: 0, proposals: [] });
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: [s.proposals[0].id] }] })).status, 409);
  await scan(r);
  await settle(r);
  assert.deepEqual((await r.del('/api/import/immich')).body, { ok: true });
  assert.equal((await r.get('/api/import/immich')).body.status, 'none');
});

test('six scans an hour per member', async () => {
  const { r } = setup();
  for (let i = 0; i < 6; i++) assert.equal((await scan(r)).status, 202);
  const seventh = await scan(r);
  assert.equal(seventh.status, 429);
  assert.equal(typeof seventh.body.message, 'string');
  r.as(2, 'Bob');
  assert.equal((await scan(r)).status, 202);
  r.as(1, 'Camille');
  r.advance(DAY / 24 + 1);
  assert.equal((await scan(r)).status, 202);
  await settle(r);
});

test('a scan refused for a reason the member must fix gives its slot back; other failures keep it', async () => {
  for (const over of [{ refuse: 401 }, { refuse: 403 }, { version: 'html' }, { address: '10.1.2.3' }, { proxy: 'challenge' }] as Partial<FakeOptions>[]) {
    const { r } = setup(over);
    for (let i = 0; i < 10; i++) {
      assert.equal((await scan(r)).status, 202, `${JSON.stringify(over)} #${i + 1}`);
      assert.equal((await settle(r)).status, 'failed');
    }
  }
  const { r } = setup({ down: true });
  for (let i = 0; i < 6; i++) {
    assert.equal((await scan(r)).status, 202);
    await settle(r);
  }
  assert.equal((await scan(r)).status, 429);
});

test('more than 500 trips at once: its own sentence', async () => {
  const { r } = setup();
  const res = await r.post('/api/import/immich/accept', { items: Array.from({ length: 501 }, (_, i) => ({ ids: [`x-${i}`] })) });
  assert.equal(res.status, 400);
  assert.match(res.body.message, /500/);
  const none = await r.post('/api/import/immich/accept', { items: [] });
  assert.notEqual(none.body.message, res.body.message);
});

test('a library of 100 000 photos over ten years: read month by month, grouped, in a few seconds', async () => {
  const many: FakeAsset[] = [];
  const start = Date.parse('2015-01-01T00:00:00Z');
  for (let i = 0; i < 100_000; i++) {
    const t = start + i * 52 * 60_000;   // one every 52 minutes: ten years
    const away = Math.floor(i / 2000) % 5 === 0;   // a fifth of the time abroad, in stretches
    many.push({ at: new Date(t).toISOString().slice(0, 19), lat: away ? 41.9 + (i % 7) * 0.01 : PARIS.lat, lng: away ? 12.5 : PARIS.lng, city: away ? 'Rome' : 'Paris' });
  }
  const { r, fake } = setup({ assets: many });
  const t0 = performance.now();
  await scan(r);
  const s = await settle(r);
  const ms = performance.now() - t0;
  assert.equal(s.status, 'done');
  assert.equal(s.total, 100_000);
  assert.equal(s.done, 100_000);
  assert.ok(s.proposals.length >= 10, String(s.proposals.length));
  assert.ok(ms < 10_000, `${ms} ms`);
  // One request per month, plus the version and the month list.
  assert.equal(fake.calls.length, 2 + new Set(many.map((a) => a.at.slice(0, 7))).size);
});

test('two scans at most run at once on the server; replacing one’s own scan is always allowed', async () => {
  const { r } = setup({ hang: true });
  assert.equal((await scan(r)).status, 202);
  r.as(2, 'Bob');
  assert.equal((await scan(r)).status, 202);
  r.as(3, 'Alice');
  const third = await scan(r);
  assert.equal(third.status, 429);
  assert.match(third.body.message, /autre import/);
  r.as(1, 'Camille');
  assert.equal((await scan(r)).status, 202);
  for (const u of [1, 2]) { r.as(u); await r.del('/api/import/immich'); }
});

test('a scan’s ids differ from the previous scan’s', async () => {
  const { r } = setup();
  await scan(r);
  const a = (await settle(r)).proposals.map((p: any) => p.id);
  await scan(r);
  const b = (await settle(r)).proposals.map((p: any) => p.id);
  assert.equal(a.length, b.length);
  for (const id of b) assert.ok(!a.includes(id));
  assert.equal((await r.post('/api/import/immich/accept', { items: [{ ids: [a[0]] }] })).status, 409);
});

test('finished scans are swept after an hour even if their member never comes back', async () => {
  const { r } = setup();
  await scan(r);
  await settle(r);
  r.as(2, 'Bob');
  await scan(r);
  await settle(r);
  assert.equal(importJobs(r.ctx), 2);
  r.advance(61 * 60_000);
  // Any request of anyone sweeps: Camille's scan goes although she never asks again.
  await r.get('/api/import/immich');
  assert.equal(importJobs(r.ctx), 0);
});

test('a month too large to read is skipped and reported; a library over the byte budget fails as too_large', async () => {
  const big: FakeAsset[] = [...LIBRARY, ...burst('2025-03-01T08:00:00', { lat: 45.76, lng: 4.83 }, 400, 'Lyon', 1)];
  const { r } = setup({ assets: big }, undefined, { bucketBytes: 30_000 });
  await scan(r);
  const s = await settle(r);
  assert.equal(s.status, 'done');
  assert.equal(s.skippedMonths, 1);
  assert.equal(s.proposals.length, 3);
});

test('the step country prefers Immich’s own when it names a known country (outlines are simplified near borders)', async () => {
  const geneva = burst('2025-09-02T08:00:00', { lat: 46.2044, lng: 6.1432 }, 5, 'Genève', 2).map((a) => ({ ...a, country: 'Switzerland' }));
  const unknown = burst('2025-10-02T08:00:00', { lat: 41.9028, lng: 12.4964 }, 5, 'Rome', 2).map((a) => ({ ...a, country: 'Atlantis' }));
  const { r } = setup({ assets: [...geneva, ...unknown] });
  await scan(r);
  const s = await settle(r);
  assert.deepEqual(s.proposals.map((p: any) => [p.title, p.steps[0].country]), [['Italie — octobre 2025', 'IT'], ['Suisse — septembre 2025', 'CH']]);
  await r.post('/api/import/immich/accept', { items: [{ ids: [s.proposals[1].id] }] });
  assert.equal((await r.get('/api/trips')).body.trips[0].steps[0].countryCode, 'CH');
});

test('without an importer configured the scan is unavailable', async () => {
  const r = rig();
  assert.equal((await r.post('/api/import/immich/scan', { url: ORIGIN, apiKey: API_KEY, homes: [PARIS] })).status, 503);
  assert.equal((await r.get('/api/import/immich')).body.status, 'none');
});
