import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './db.ts';
import { seed } from './seed.ts';
import { createApp } from './app.ts';
import { createLocalAuth } from './local.ts';
import { createOidcIdentities } from './oidc.ts';
import { tripsOf } from './trips.ts';
import { todayOf } from './dates.ts';
import { countryAt } from './countries.ts';
import { detectAlbum } from './albums/detect.ts';
import { organizerOf } from './organizer.ts';
import { totalsOf } from './budget.ts';

const NOW = Date.parse('2026-12-11T12:00:00');
const n = (db: ReturnType<typeof openDb>, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

test('seed (oidc): three members, eight trips with their steps, every step with its country', async () => {
  const db = openDb(':memory:');
  assert.equal(await seed(db, { mode: 'oidc', now: NOW }), 8);
  assert.equal(n(db, 'trips'), 8);
  assert.equal(n(db, 'steps') > 25, true);
  assert.deepEqual((db.prepare('SELECT DISTINCT user_id FROM trips ORDER BY user_id').all() as { user_id: number }[]).map((r) => r.user_id), [1, 2, 3]);
  const steps = db.prepare('SELECT name, lat, lng, country_code, arrive_date, leave_date FROM steps').all() as { name: string; lat: number; lng: number; country_code: string | null; arrive_date: string | null; leave_date: string | null }[];
  for (const s of steps) {
    assert.ok(s.country_code, `${s.name} has a country`);
    assert.equal(s.country_code, countryAt(s.lat, s.lng));
    if (s.arrive_date && s.leave_date) assert.ok(s.leave_date >= s.arrive_date);
  }
  assert.equal(steps.find((s) => s.name === 'Nadi')?.country_code, 'FJ');

  const today = todayOf(NOW);
  const all = [1, 2, 3].flatMap((id) => tripsOf(db, id, today));
  const count = (state: string) => all.filter((t) => t.state === state).length;
  assert.deepEqual([count('done'), count('ongoing'), count('planned')], [5, 1, 2]);
  assert.equal(all.filter((t) => t.state === 'planned' && t.startDate === null).length, 1);
  assert.ok(all.some((t) => t.state === 'done' && t.steps.some((s) => s.name === 'Tokyo') && t.steps.some((s) => s.name === 'San Francisco')), 'a trip crosses the Pacific');
  assert.ok(all.every((t) => t.steps.length >= 3));
});

test('seed (local): creates the three accounts', async () => {
  const db = openDb(':memory:');
  await seed(db, { mode: 'local', now: NOW });
  const users = db.prepare('SELECT pseudo, is_admin FROM users ORDER BY id').all() as { pseudo: string; is_admin: number }[];
  assert.deepEqual(users.map((u) => [u.pseudo, u.is_admin]), [['Camille', 1], ['Bob', 0], ['Alice', 0]]);
  // They can sign in with the demo password.
  const local = createLocalAuth({ db });
  const app = createApp({ db, authMode: 'local', local, auth: local.resolver, members: local.members });
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pseudo: 'camille', password: 'globrr-demo' }) });
  assert.equal(res.status, 200);
});

test('seed (none): every trip belongs to the single user', async () => {
  const db = openDb(':memory:');
  await seed(db, { mode: 'none', now: NOW });
  assert.deepEqual((db.prepare('SELECT DISTINCT user_id FROM trips').all() as { user_id: number }[]).map((r) => r.user_id), [1]);
  assert.equal(n(db, 'trips'), 8);
});

test('a second run refuses and changes nothing', async () => {
  for (const mode of ['oidc', 'local', 'none'] as const) {
    const db = openDb(':memory:');
    await seed(db, { mode, now: NOW });
    const [trips, steps] = [n(db, 'trips'), n(db, 'steps')];
    await assert.rejects(seed(db, { mode, now: NOW }), /not empty/);
    assert.deepEqual([n(db, 'trips'), n(db, 'steps')], [trips, steps]);
  }
});

test('a database that already has OpenID Connect identities is refused in every mode', async () => {
  for (const mode of ['oidc', 'local', 'none'] as const) {
    const db = openDb(':memory:');
    createOidcIdentities({ db, issuer: 'https://idp.test' });
    db.prepare("INSERT INTO oidc_users (issuer, sub, user_id, name, created_at) VALUES ('https://idp.test', 'abc', 1, 'Me', 0)").run();
    await assert.rejects(seed(db, { mode, now: NOW }), /not empty/);
    assert.equal(n(db, 'trips'), 0);
  }
});

test('a database that already has accounts is refused in local mode', async () => {
  const db = openDb(':memory:');
  createLocalAuth({ db });
  db.prepare("INSERT INTO users (pseudo, password_hash, is_admin, created_at) VALUES ('Me', 'x', 1, 0)").run();
  await assert.rejects(seed(db, { mode: 'local', now: NOW }), /not empty/);
  assert.equal(n(db, 'trips'), 0);
});

test('seed: one trip and one of its steps carry a link-only album (no network needed to show it)', async () => {
  const db = openDb(':memory:');
  await seed(db, { mode: 'oidc', now: NOW });
  const trips = db.prepare('SELECT id, album_url FROM trips WHERE album_url IS NOT NULL').all() as { id: number; album_url: string }[];
  const steps = db.prepare('SELECT trip_id, album_url FROM steps WHERE album_url IS NOT NULL').all() as { trip_id: number; album_url: string }[];
  assert.equal(trips.length, 1);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].trip_id, trips[0].id);
  for (const url of [trips[0].album_url, steps[0].album_url]) {
    assert.equal(new URL(url).hostname.endsWith('example.com'), true, url);
    assert.equal(detectAlbum(url).provider, 'link', url);
  }
});

test('seed: the planned trip has an organizer (budget, bookings with a link and one paid, expenses, todos, private note)', async () => {
  const db = openDb(':memory:');
  await seed(db, { mode: 'oidc', now: NOW });
  const planned = tripsOf(db, 1, todayOf(NOW)).find((t) => t.state === 'planned' && t.startDate !== null)!;
  const o = organizerOf(db, planned.id);
  assert.ok(o.budgetPlanned !== null && o.budgetPlanned > 0);
  assert.ok(o.notePrivate.length > 0);
  assert.equal(o.bookings.length, 3);
  assert.equal(o.bookings.filter((b) => b.paid).length, 1);
  const linked = o.bookings.filter((b) => b.url);
  assert.equal(linked.length, 1);
  assert.equal(new URL(linked[0].url!).hostname, 'stays.example.com');
  assert.ok(o.bookings.every((b) => b.stepId === null || planned.steps.some((s) => s.id === b.stepId)));
  assert.equal(o.expenses.length, 4);
  assert.equal(o.todos.length, 5);
  assert.ok(o.todos.some((t) => t.done) && o.todos.some((t) => !t.done));
  // Only that trip has private data.
  for (const table of ['trip_plans', 'bookings', 'expenses', 'todos'])
    assert.deepEqual((db.prepare(`SELECT DISTINCT trip_id FROM ${table}`).all() as { trip_id: number }[]).map((r) => r.trip_id), [planned.id], table);
  const t = totalsOf(o);
  assert.ok(t.remaining !== null && t.remaining > 0, 'the demo stays under budget');
  assert.ok(t.paid > 0 && t.toPay > 0);
});

test('seed: Camille and Bob wish for a few countries, Alice for none; every code is in the list', async () => {
  const { countryByCode } = await import('./countries.ts');
  const db = openDb(':memory:');
  await seed(db, { mode: 'oidc', now: NOW });
  const rows = db.prepare('SELECT user_id, country_code, note FROM wishlist ORDER BY user_id').all() as { user_id: number; country_code: string; note: string }[];
  const of = (id: number) => rows.filter((r) => r.user_id === id).map((r) => r.country_code);
  assert.ok(of(1).length >= 4 && of(2).length >= 3, JSON.stringify(rows));
  assert.deepEqual(of(3), []);
  for (const r of rows) assert.ok(countryByCode(r.country_code), r.country_code);
  // a non-sovereign entity, so the "all countries" draw is seen to leave it out
  assert.ok(of(1).some((c) => countryByCode(c)!.sovereign === false));
  // single user: everything goes to them, without clashing
  const solo = openDb(':memory:');
  await seed(solo, { mode: 'none', now: NOW });
  assert.ok(n(solo, 'wishlist') >= of(1).length);
});
