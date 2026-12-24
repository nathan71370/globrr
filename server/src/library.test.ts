import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';
import { keyBoxFromSecret } from './ai/keyBox.ts';
import { librarySource, LibraryRefusal, type LibraryPhoto, type LibrarySource } from './albums/library.ts';
import { API_KEY, fakeImmich, ORIGIN, type FakeAsset } from './import/fakeImmich.ts';
import { monthsBetween, select } from './library.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TOKYO = { lat: 35.68, lng: 139.76 };
const KYOTO = { lat: 35.01, lng: 135.77 };
/** A photo of the fake library: `at` in UTC, taken in Japan (UTC+9). */
const shot = (at: string, where = TOKYO, extra: Partial<FakeAsset> = {}): FakeAsset => ({ at, offset: 9, ...where, ...extra });

const ASSETS: FakeAsset[] = [
  shot('2025-03-30T02:00:00'),          // 1: before the trip
  shot('2025-04-01T01:00:00'),          // 2: Tokyo, first day
  shot('2025-04-02T03:00:00'),          // 3: Tokyo
  shot('2025-04-03T04:00:00', KYOTO),   // 4: Kyoto
  shot('2025-04-03T18:00:00', KYOTO),   // 5: Kyoto, 3 am on the 4th there
  shot('2025-04-04T05:00:00', { lat: null as any, lng: null as any }), // 6: no position
  shot('2025-05-02T05:00:00', KYOTO),   // 7: after the trip
];

function setup(opts: Parameters<typeof fakeImmich>[0] = { assets: ASSETS }) {
  const immich = fakeImmich(opts);
  const box = keyBoxFromSecret('test secret');
  const r = rig({ library: { box, source: librarySource(immich.fetch) } });
  return { r, immich, box, opts };
}
const link = (r: ReturnType<typeof rig>, apiKey = API_KEY) => r.put('/api/immich', { url: `${ORIGIN}/photos`, apiKey });
async function japan(r: ReturnType<typeof rig>, fields: Record<string, unknown> = {}) {
  const trip = (await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-01', endDate: '2025-04-05', ...fields })).body.trip;
  const tokyo = (await r.post(`/api/trips/${trip.id}/steps`, { name: 'Tokyo', ...TOKYO, arriveDate: '2025-04-01', leaveDate: '2025-04-03' })).body.trip.steps[0];
  const kyoto = (await r.post(`/api/trips/${trip.id}/steps`, { name: 'Kyoto', ...KYOTO, arriveDate: '2025-04-03', leaveDate: '2025-04-05' })).body.trip.steps[1];
  return { trip, tokyo, kyoto };
}
const idsOf = (body: any): string[] => body.photos.map((p: any) => p.id);

test('monthsBetween: every month of the days, with a day of slack at each end', () => {
  assert.deepEqual(monthsBetween('2025-04-01', '2025-04-05'), ['2025-03', '2025-04']);
  assert.deepEqual(monthsBetween('2024-12-20', '2025-01-31'), ['2024-12', '2025-01', '2025-02']);
  assert.deepEqual(monthsBetween('2025-06-10', '2025-06-12'), ['2025-06']);
});

test('select: a photo of a day two steps share goes to the nearer step', () => {
  const p = (n: number, day: string, at: { lat: number; lng: number }): LibraryPhoto => ({ photo: { id: uuid(n), width: null, height: null, takenAt: `${day}T10:00:00.000Z`, video: false }, day, ...at });
  const all = [p(1, '2025-04-02', TOKYO), p(2, '2025-04-03', TOKYO), p(3, '2025-04-03', KYOTO), p(4, '2025-04-06', KYOTO)];
  const tokyo = { ...TOKYO, start: '2025-04-01', end: '2025-04-03' };
  const kyoto = { ...KYOTO, start: '2025-04-03', end: '2025-04-05' };
  assert.deepEqual(select(all, { start: '2025-04-01', end: '2025-04-05' }).map((x) => x.photo.id), [uuid(1), uuid(2), uuid(3)]);
  assert.deepEqual(select(all, { start: tokyo.start, end: tokyo.end, near: { step: tokyo, others: [kyoto] } }).map((x) => x.photo.id), [uuid(1), uuid(2)]);
  assert.deepEqual(select(all, { start: kyoto.start, end: kyoto.end, near: { step: kyoto, others: [tokyo] } }).map((x) => x.photo.id), [uuid(3)]);
});

test('no key kept on this server: says so, and nothing can be saved', async () => {
  const r = rig();
  assert.deepEqual((await r.get('/api/immich')).body, { available: false, linked: false, host: null, last4: null, readable: false, failed: false });
  assert.equal((await r.put('/api/immich', { url: ORIGIN, apiKey: API_KEY })).status, 404);
});

test('linking: the key is checked, kept encrypted, and never sent back', async () => {
  const { r, immich, box } = setup();
  assert.equal((await r.get('/api/immich')).body.linked, false);
  assert.equal((await r.put('/api/immich', { url: 'http://immich.example.com', apiKey: API_KEY })).status, 400);
  assert.equal((await r.put('/api/immich', { url: ORIGIN, apiKey: 'short' })).status, 400);
  const saved = await link(r);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { available: true, linked: true, host: 'immich.example.com', last4: API_KEY.slice(-4), readable: true, failed: false });
  assert.ok(!JSON.stringify(saved.body).includes(API_KEY));
  // the version is asked without the key; the timeline and one image with it, in a header only
  assert.equal(immich.calls[0].key, null);
  assert.ok(immich.calls.some((c) => c.url.includes('/thumbnail') && c.key === API_KEY));
  assert.ok(immich.calls.every((c) => !c.url.includes(API_KEY)));
  const row = r.db.prepare('SELECT * FROM immich_links WHERE user_id = 1').get() as any;
  assert.equal(row.origin, ORIGIN);
  assert.ok(!Buffer.from(row.key_cipher).toString('latin1').includes(API_KEY));
  assert.equal(box.open(row.key_cipher, 1, 'immich'), API_KEY);
  // sealed for this use and this account only
  assert.equal(box.open(row.key_cipher, 1, 'ai'), null);
  assert.equal(box.open(row.key_cipher, 2, 'immich'), null);
  assert.deepEqual((await r.del('/api/immich')).body.linked, false);
  assert.equal(r.db.prepare('SELECT count(*) AS n FROM immich_links').get()!.n, 0);
});

test('linking refused: a wrong key, a key that cannot show images, a server that is not Immich', async () => {
  const wrong = setup();
  const bad = await link(wrong.r, 'WrongKey0123456789abcdefghijklmnopqrstuvwxyz');
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error, 'unauthorized');
  const noView = setup({ assets: ASSETS, noView: true });
  const nv = await link(noView.r);
  assert.equal(nv.body.error, 'no_view');
  assert.match(nv.body.message, /asset\.view/);
  assert.equal((await link(setup({ assets: ASSETS, refuse: 403 }).r)).body.error, 'forbidden');
  assert.equal((await link(setup({ assets: ASSETS, version: 'html' }).r)).body.error, 'not_immich');
  assert.equal((await link(setup({ assets: ASSETS, address: '192.168.1.10' }).r)).body.error, 'blocked');
  assert.equal(noView.r.db.prepare('SELECT count(*) AS n FROM immich_links').get()!.n, 0);
});

test('a trip shows the geotagged photos taken between its dates, a step those taken near it', async () => {
  const { r } = setup();
  const before = await japan(r);
  assert.equal(before.trip.library, false);
  assert.equal((await r.get(`/api/trips/${before.trip.id}/photos`)).body.photos, null);
  await link(r);
  const { trip, tokyo, kyoto } = before;
  assert.equal((await r.get('/api/trips')).body.trips[0].library, true);

  const all = (await r.get(`/api/trips/${trip.id}/photos`)).body;
  assert.equal(all.provider, 'immich');
  assert.equal(all.openUrl, null);
  assert.equal(all.error, null);
  // oldest first; not the one without a position, nor those of other days
  assert.deepEqual(idsOf(all), [uuid(2), uuid(3), uuid(4), uuid(5)]);
  assert.equal(all.total, 4);
  assert.deepEqual(Object.keys(all.photos[0]).sort(), ['height', 'id', 'takenAt', 'video', 'width']);
  // the 3rd is shared by both steps: each photo goes to the nearer one
  assert.deepEqual(idsOf((await r.get(`/api/steps/${tokyo.id}/photos`)).body), [uuid(2), uuid(3)]);
  assert.deepEqual(idsOf((await r.get(`/api/steps/${kyoto.id}/photos`)).body), [uuid(4), uuid(5)]);
});

test('images pass through the server with the key, for the listed photos only', async () => {
  const { r, immich } = setup();
  await link(r);
  const { trip, tokyo } = await japan(r);
  await r.get(`/api/trips/${trip.id}/photos`);
  const img = await r.get(`/api/trips/${trip.id}/photos/${uuid(2)}?size=full`);
  assert.equal(img.status, 200);
  assert.equal(img.body, `img ${uuid(2)} preview`);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal(immich.calls.at(-1)!.key, API_KEY);
  // a photo of the library outside the trip's days, or of another step, is not served
  assert.equal((await r.get(`/api/trips/${trip.id}/photos/${uuid(1)}`)).status, 404);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos/${uuid(7)}`)).status, 404);
  assert.equal((await r.get(`/api/steps/${tokyo.id}/photos/${uuid(4)}`)).status, 404);
  assert.equal((await r.get(`/api/steps/${tokyo.id}/photos/${uuid(3)}`)).status, 200);
});

test('other members see them as they see the trip; someone outside the group does not', async () => {
  const { r } = setup();
  await link(r);
  const { trip } = await japan(r);
  r.as(2, 'Bob');
  assert.deepEqual(idsOf((await r.get(`/api/trips/${trip.id}/photos`)).body), [uuid(2), uuid(3), uuid(4), uuid(5)]);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos/${uuid(2)}`)).status, 200);
  // Bob's own trips of the same days show nothing: the library is Camille's
  const bobs = (await r.post('/api/trips', { title: 'Mine', startDate: '2025-04-01', endDate: '2025-04-05' })).body.trip;
  assert.equal(bobs.library, false);
  assert.equal((await r.get(`/api/trips/${bobs.id}/photos`)).body.photos, null);
  r.setMembers([{ userId: 2, pseudo: 'Bob' }]);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos`)).status, 404);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos/${uuid(2)}`)).status, 404);
});

test('an album link takes over; a trip without dates or yet to come shows nothing', async () => {
  const { r, immich } = setup();
  await link(r);
  const withAlbum = await japan(r, { albumUrl: 'https://photos.app.goo.gl/AbCdEf123' });
  const a = (await r.get(`/api/trips/${withAlbum.trip.id}/photos`)).body;
  assert.equal(a.provider, 'google');
  assert.equal(a.photos, null);
  const undated = (await r.post('/api/trips', { title: 'One day' })).body.trip;
  assert.equal((await r.get(`/api/trips/${undated.id}/photos`)).body.photos, null);
  const calls = immich.calls.length;
  const coming = (await r.post('/api/trips', { title: 'Next year', startDate: '2027-06-01', endDate: '2027-06-10' })).body.trip;
  const c = (await r.get(`/api/trips/${coming.id}/photos`)).body;
  assert.deepEqual(c.photos, []);
  assert.equal(immich.calls.length, calls);
});

test('months are read once for a trip and its steps, and again after ten minutes', async () => {
  const { r, immich } = setup();
  await link(r);
  const { trip, tokyo, kyoto } = await japan(r);
  const before = immich.calls.length;
  await r.get(`/api/trips/${trip.id}/photos`);
  await r.get(`/api/steps/${tokyo.id}/photos`);
  await r.get(`/api/steps/${kyoto.id}/photos`);
  // the list of months, March and April
  assert.equal(immich.calls.length - before, 3);
  r.advance(11 * 60_000);
  await r.get(`/api/trips/${trip.id}/photos`);
  assert.equal(immich.calls.length - before, 6);
});

test('Immich refuses the key later: the photos stop, Settings says so, a new key repairs it', async () => {
  const { r, opts } = setup();
  await link(r);
  const { trip } = await japan(r);
  opts.refuse = 401;
  const refused = (await r.get(`/api/trips/${trip.id}/photos`)).body;
  assert.equal(refused.photos, null);
  assert.equal(refused.error, 'gone');
  assert.equal((await r.get('/api/immich')).body.failed, true);
  r.advance(2 * 60_000);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos`)).body.provider, null);
  opts.refuse = undefined;
  assert.equal((await link(r)).body.failed, false);
  assert.equal((await r.get(`/api/trips/${trip.id}/photos`)).body.total, 4);
});

test('a key sealed with another secret no longer opens: said, and no photo', async () => {
  const immich = fakeImmich({ assets: ASSETS });
  const source = librarySource(immich.fetch);
  const first = rig({ library: { box: keyBoxFromSecret('one'), source } });
  await link(first);
  const row = first.db.prepare('SELECT * FROM immich_links').get() as any;
  const second = rig({ library: { box: keyBoxFromSecret('two'), source } });
  second.db.prepare('INSERT INTO immich_links (user_id, origin, key_cipher, key_last4, updated_at) VALUES (?, ?, ?, ?, ?)').run(1, row.origin, row.key_cipher, row.key_last4, 1);
  assert.equal((await second.get('/api/immich')).body.readable, false);
  const { trip } = await japan(second);
  assert.equal((await second.get(`/api/trips/${trip.id}/photos`)).body.error, 'gone');
});

test('the source asks Immich for timeline photos only, and a failure is a refusal with its reason', async () => {
  const immich = fakeImmich({ assets: ASSETS, down: true });
  const source: LibrarySource = librarySource(immich.fetch);
  await assert.rejects(source.months({ origin: ORIGIN, apiKey: API_KEY }), (err) => err instanceof LibraryRefusal && err.code === 'unreachable');
  const up = fakeImmich({ assets: ASSETS });
  await librarySource(up.fetch).months({ origin: ORIGIN, apiKey: API_KEY });
  assert.match(up.calls[0].url, /visibility=timeline/);
});
