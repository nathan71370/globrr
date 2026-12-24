import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rig } from './apptest.ts';
import { openDb } from './db.ts';

test('create, list, state and order', async () => {
  const r = rig();
  await r.post('/api/trips', { title: 'Someday' });
  await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-02', endDate: '2025-04-18' });
  await r.post('/api/trips', { title: 'Peru', startDate: '2027-03-01', endDate: '2027-03-15' });
  const { trips } = (await r.get('/api/trips')).body;
  assert.deepEqual(trips.map((t: any) => [t.title, t.state]), [['Peru', 'planned'], ['Japan', 'done'], ['Someday', 'planned']]);
});
test('steps: country from the point, reorder, move', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, countryCode: 'ZZ' });
  const t = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip;
  assert.deepEqual(t.steps.map((s: any) => [s.name, s.countryCode]), [['Tokyo', 'JP'], ['Kyoto', 'JP']]);
  const [a, b] = t.steps.map((s: any) => s.id);
  assert.deepEqual((await r.put(`/api/trips/${id}/steps/order`, { ids: [b, a] })).body.trip.steps.map((s: any) => s.name), ['Kyoto', 'Tokyo']);
  assert.equal((await r.put(`/api/trips/${id}/steps/order`, { ids: [b] })).status, 400);
  assert.equal((await r.patch(`/api/steps/${a}`, { lat: 48.85, lng: 2.35 })).body.trip.steps[1].countryCode, 'FR');
  assert.equal((await r.patch(`/api/steps/${a}`, { lat: 0, lng: -30 })).body.trip.steps[1].countryCode, null);
});
test('validation', async () => {
  const r = rig();
  for (const bad of [{}, { title: '  ' }, { title: 'x'.repeat(121) }, { title: 'A', startDate: '2026-02-30' }, { title: 'A', startDate: '2026-05-02', endDate: '2026-05-01' }])
    assert.equal((await r.post('/api/trips', bad)).status, 400);
  const id = (await r.post('/api/trips', { title: 'A', endDate: '2026-01-01' })).body.trip.id;   // an end alone is accepted
  for (const bad of [{ name: 'X', lat: 91, lng: 0 }, { name: 'X', lat: 0, lng: 181 }, { name: 'X', lat: 'a', lng: 0 }, { lat: 0, lng: 0 }])
    assert.equal((await r.post(`/api/trips/${id}/steps`, bad)).status, 400);
});
test('others read, never write', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  const step = (await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 })).body.trip.steps[0].id;
  r.as(2, 'Bob');
  assert.equal((await r.get('/api/trips?user=1')).body.trips.length, 1);
  assert.equal((await r.get('/api/trips')).body.trips.length, 0);
  assert.equal((await r.get('/api/trips?user=99')).status, 404);
  for (const res of [await r.patch(`/api/trips/${id}`, { title: 'Hacked' }), await r.del(`/api/trips/${id}`), await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 0, lng: 0 }), await r.patch(`/api/steps/${step}`, { name: 'X' }), await r.del(`/api/steps/${step}`), await r.put(`/api/trips/${id}/steps/order`, { ids: [step] })])
    assert.equal(res.status, 404);
  r.as(1);
  assert.equal((await r.get('/api/trips')).body.trips[0].title, 'Japan');
});
test('deleting a trip deletes its steps', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1 });
  await r.del(`/api/trips/${id}`);
  assert.equal((r.db.prepare('SELECT count(*) n FROM steps').get() as any).n, 0);
});
test('PATCH changes only what is sent; null clears a date; the resulting pair is validated', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A', startDate: '2026-05-01', endDate: '2026-05-10', notePublic: 'hi' })).body.trip.id;
  let t = (await r.patch(`/api/trips/${id}`, { title: ' B ' })).body.trip;
  assert.deepEqual([t.title, t.startDate, t.endDate, t.notePublic], ['B', '2026-05-01', '2026-05-10', 'hi']);
  assert.equal((await r.patch(`/api/trips/${id}`, { endDate: '2026-04-01' })).status, 400);
  t = (await r.patch(`/api/trips/${id}`, { endDate: null })).body.trip;
  assert.equal(t.endDate, null);
  assert.equal((await r.patch(`/api/trips/${id}`, { startDate: '2026-06-01' })).body.trip.startDate, '2026-06-01');
  assert.equal((await r.patch(`/api/trips/${id}`, { notePublic: 'x'.repeat(5001) })).status, 400);
  assert.equal((await r.patch(`/api/trips/${id}`, { title: '' })).status, 400);
});
test('step PATCH/DELETE and bad ids', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  const t = (await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1, arriveDate: '2026-01-02' })).body.trip;
  const sid = t.steps[0].id;
  assert.equal((await r.patch(`/api/steps/${sid}`, { arriveDate: null, note: 'n' })).body.trip.steps[0].arriveDate, null);
  assert.equal((await r.patch(`/api/steps/${sid}`, { note: 'x'.repeat(5001) })).status, 400);
  assert.equal((await r.patch(`/api/steps/${sid}`, { lat: 95 })).status, 400);
  assert.equal((await r.patch('/api/steps/abc', { name: 'Y' })).status, 404);
  assert.equal((await r.del('/api/trips/abc')).status, 404);
  assert.equal((await r.del(`/api/steps/${sid}`)).body.trip.steps.length, 0);
});
test('a step cannot leave before it arrives, on create or on update', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  const early = await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1, arriveDate: '2026-05-10', leaveDate: '2026-05-09' });
  assert.equal(early.status, 400);
  assert.equal(early.body.message, 'Le départ ne peut pas précéder l’arrivée.');
  const en = await r.app.request(`/api/trips/${id}/steps`, { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: JSON.stringify({ name: 'X', lat: 1, lng: 1, arriveDate: '2026-05-10', leaveDate: '2026-05-09' }) });
  assert.equal((await en.json()).message, 'Leaving cannot be before arriving.');
  const ok = (await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1, arriveDate: '2026-05-10', leaveDate: '2026-05-10' })).body.trip;
  assert.equal(ok.steps.length, 1);
  const sid = ok.steps[0].id;
  assert.equal((await r.patch(`/api/steps/${sid}`, { leaveDate: '2026-05-01' })).status, 400);
  assert.equal((await r.patch(`/api/steps/${sid}`, { arriveDate: '2026-05-11' })).status, 400);
  assert.equal((await r.patch(`/api/steps/${sid}`, { arriveDate: null })).status, 200);
});
test('reorder is all or nothing', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'A', lat: 1, lng: 1 });
  await r.post(`/api/trips/${id}/steps`, { name: 'B', lat: 2, lng: 2 });
  const steps = (await r.post(`/api/trips/${id}/steps`, { name: 'C', lat: 3, lng: 3 })).body.trip.steps;
  const [a, b, c] = steps.map((s: any) => s.id);
  // New order [c, a, b]: the second write (a to position 1) fails, so the first (c to 0) must be rolled back.
  r.db.exec(`CREATE TRIGGER boom BEFORE UPDATE OF position ON steps WHEN NEW.position = 1 BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const quiet = mock.method(console, 'error', () => {});
  const res = await r.put(`/api/trips/${id}/steps/order`, { ids: [c, a, b] }).catch(() => null);
  quiet.mock.restore();
  assert.ok(res === null || res.status >= 500);
  r.db.exec('DROP TRIGGER boom');
  assert.deepEqual((await r.get('/api/trips')).body.trips[0].steps.map((s: any) => s.id), [a, b, c]);
});

test('album link round-trips and upgrades an old database', async () => {
  const r = rig();
  const t = (await r.post('/api/trips', { title: 'Japan', albumUrl: 'https://photos.example.com/share/' + 'a'.repeat(40) })).body.trip;
  assert.equal(t.albumUrl, 'https://photos.example.com/share/' + 'a'.repeat(40));
  assert.equal((await r.patch(`/api/trips/${t.id}`, { albumUrl: 'ftp://x' })).status, 400);
  assert.equal((await r.patch(`/api/trips/${t.id}`, { albumUrl: null })).body.trip.albumUrl, null);
  const s = (await r.post(`/api/trips/${t.id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, albumUrl: 'https://www.icloud.com/sharedalbum/#B0x' })).body.trip.steps[0];
  assert.equal(s.albumUrl, 'https://www.icloud.com/sharedalbum/#B0x');
  r.as(2, 'Bob');
  assert.equal((await r.get('/api/trips?user=1')).body.trips[0].steps[0].albumUrl, 'https://www.icloud.com/sharedalbum/#B0x');   // public between members
});
test('album link: step patch, validation, a milestone-1 database upgrades in place', async () => {
  const r = rig();
  const tid = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  assert.equal((await r.post(`/api/trips/${tid}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, albumUrl: 'javascript:alert(1)' })).status, 400);
  const sid = (await r.post(`/api/trips/${tid}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 })).body.trip.steps[0].id;
  assert.equal((await r.patch(`/api/steps/${sid}`, { albumUrl: 'https://example.com/album' })).body.trip.steps[0].albumUrl, 'https://example.com/album');
  assert.equal((await r.patch(`/api/steps/${sid}`, { name: 'Tokyo' })).body.trip.steps[0].albumUrl, 'https://example.com/album');   // untouched when absent
  assert.equal((await r.patch(`/api/steps/${sid}`, { albumUrl: 'http://example.com/album' })).status, 400);
  assert.equal((await r.patch(`/api/steps/${sid}`, { albumUrl: '' })).body.trip.steps[0].albumUrl, null);

  const dir = mkdtempSync(join(tmpdir(), 'globrr-'));
  try {
    const file = join(dir, 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE trips (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, start_date TEXT, end_date TEXT,
        note_public TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE steps (id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE, position INTEGER NOT NULL,
        name TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, country_code TEXT, arrive_date TEXT, leave_date TEXT, note TEXT NOT NULL DEFAULT '');
      INSERT INTO trips (user_id, title, created_at, updated_at) VALUES (1, 'Peru', 1, 1);
      INSERT INTO steps (trip_id, position, name, lat, lng) VALUES (1, 0, 'Lima', -12.05, -77.04);
    `);
    old.close();
    const db = openDb(file);
    assert.deepEqual({ ...(db.prepare('SELECT title, album_url FROM trips').get() as object) }, { title: 'Peru', album_url: null });
    assert.deepEqual({ ...(db.prepare('SELECT name, album_url FROM steps').get() as object) }, { name: 'Lima', album_url: null });
    db.close();
    openDb(file).close();   // a second opening finds the columns and adds nothing
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('copying a member\'s itinerary: a planned trip of one\'s own with the places only', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-02', endDate: '2025-04-18', notePublic: 'ours', albumUrl: 'https://photos.example.com/share/abc' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, arriveDate: '2025-04-02', note: 'ramen', albumUrl: 'https://photos.example.com/share/def' });
  const src = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip;
  await r.put(`/api/trips/${id}/steps/order`, { ids: src.steps.map((s: any) => s.id).reverse() });
  await r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'secret', budgetPlanned: 100000 });
  r.as(2, 'Bob');
  const res = await r.post(`/api/trips/${id}/copy`, {});
  assert.equal(res.status, 201);
  const t = res.body.trip;
  assert.notEqual(t.id, id);
  assert.deepEqual([t.userId, t.title, t.startDate, t.endDate, t.state, t.notePublic, t.albumUrl], [2, 'Japan', null, null, 'planned', '', null]);
  assert.deepEqual(t.steps.map((s: any) => [s.name, s.lat, s.lng, s.countryCode, s.arriveDate, s.leaveDate, s.note, s.albumUrl]),
    [['Kyoto', 35.01, 135.77, 'JP', null, null, '', null], ['Tokyo', 35.68, 139.76, 'JP', null, null, '', null]]);
  assert.equal((r.db.prepare('SELECT count(*) n FROM trip_plans WHERE trip_id = ?').get(t.id) as any).n, 0);
  // the copy is Bob's to edit, the original is untouched
  assert.equal((await r.patch(`/api/trips/${t.id}`, { title: 'My Japan' })).status, 200);
  r.as(1);
  const mine = (await r.get('/api/trips')).body.trips;
  assert.deepEqual(mine.map((x: any) => [x.title, x.startDate, x.steps.length]), [['Japan', '2025-04-02', 2]]);
});
test('copying: only a member\'s trip, the same answer for a missing one', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  r.as(2, 'Bob');
  assert.equal((await r.post('/api/trips/999/copy', {})).status, 404);
  assert.equal((await r.post('/api/trips/abc/copy', {})).status, 404);
  r.setMembers([{ userId: 2, pseudo: 'Bob' }]); // Camille is no longer a member
  assert.equal((await r.post(`/api/trips/${id}/copy`)).status, 404);
  assert.equal((await r.get('/api/trips')).body.trips.length, 0);
});
test('a trip made together shows on the globe of each member marked on it; only its owner edits it', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-02', endDate: '2025-04-18' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 });
  await r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'secret' });
  const t = (await r.patch(`/api/trips/${id}`, { companions: [3, 2, 2] })).body.trip;
  assert.deepEqual([t.userId, t.companions], [1, [2, 3]]);
  r.as(2, 'Bob');
  const bobs = (await r.get('/api/trips')).body.trips;
  assert.deepEqual(bobs.map((x: any) => [x.id, x.userId, x.companions, x.steps.length]), [[id, 1, [2, 3], 1]]);
  // on his globe for the others too, and in his numbers
  r.as(3, 'Alice');
  assert.equal((await r.get('/api/trips?user=2')).body.trips.length, 1);
  assert.deepEqual((await r.get('/api/members')).body.members.map((x: any) => [x.pseudo, x.stats.countries]), [['Alice', ['JP']], ['Bob', ['JP']], ['Camille', ['JP']]]);
  // being on a trip is not owning it: no edit, no organizer, no calendar
  r.as(2, 'Bob');
  for (const res of [await r.patch(`/api/trips/${id}`, { title: 'Mine' }), await r.patch(`/api/trips/${id}`, { companions: [] }), await r.del(`/api/trips/${id}`), await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 0, lng: 0 }), await r.get(`/api/trips/${id}/organizer`), await r.get(`/api/trips/${id}/calendar.ics`)])
    assert.equal(res.status, 404);
  // he can take it off his own globe, once
  assert.equal((await r.del(`/api/trips/${id}/companions/me`)).status, 200);
  assert.equal((await r.del(`/api/trips/${id}/companions/me`)).status, 404);
  assert.equal((await r.get('/api/trips')).body.trips.length, 0);
  r.as(1);
  assert.deepEqual((await r.get('/api/trips')).body.trips[0].companions, [3]);
  assert.deepEqual((await r.patch(`/api/trips/${id}`, { title: 'Japan 2025' })).body.trip.companions, [3]); // untouched when not sent
  assert.deepEqual((await r.patch(`/api/trips/${id}`, { companions: [] })).body.trip.companions, []);
});
test('companions: other members of the app only', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  for (const bad of [[1], [99], ['2'], [2.5], 'x', null, Array.from({ length: 51 }, (_, i) => i + 2)])
    assert.equal((await r.patch(`/api/trips/${id}`, { companions: bad })).status, 400);
  assert.deepEqual((await r.get('/api/trips')).body.trips[0].companions, []);
  await r.patch(`/api/trips/${id}`, { companions: [2] });
  // the member list cannot be read: nobody new, those already on it stay
  r.setMembers(null);
  assert.equal((await r.patch(`/api/trips/${id}`, { companions: [2, 3] })).status, 503);
  assert.deepEqual((await r.patch(`/api/trips/${id}`, { companions: [2] })).body.trip.companions, [2]);
  assert.equal((await r.get('/api/people')).status, 503);
  r.setMembers([{ userId: 1, pseudo: 'Camille' }, { userId: 3, pseudo: 'Alice' }, { userId: 2, pseudo: 'Bob' }]);
  assert.deepEqual((await r.get('/api/people')).body.people.map((p: any) => [p.userId, p.pseudo, p.avatarUrl]), [[3, 'Alice', null], [2, 'Bob', null], [1, 'Camille', null]]);
  // deleting the trip takes the marks with it
  await r.del(`/api/trips/${id}`);
  assert.equal((r.db.prepare('SELECT count(*) n FROM trip_members').get() as any).n, 0);
});
test('legs: a means of transport and a travel time on a step; road legs get their real route, asked once', async () => {
  const asked: string[] = [];
  const line: [number, number][] = [[2.35, 48.85], [3.5, 47.2], [4.83, 45.76]];
  const r = rig({ router: async (a, b) => { asked.push(`${a.lat},${a.lng}>${b.lat},${b.lng}`); return { line, minutes: 296 }; } });
  const id = (await r.post('/api/trips', { title: 'France' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Paris', lat: 48.85, lng: 2.35 });
  const t0 = (await r.post(`/api/trips/${id}/steps`, { name: 'Lyon', lat: 45.76, lng: 4.83 })).body.trip;
  const [paris, lyon] = t0.steps.map((s: any) => s.id);
  assert.deepEqual([t0.steps[1].transport, t0.steps[1].transportMinutes, t0.steps[1].route], [null, null, null]);
  // by train: the time is the member's, no route is asked
  let s = (await r.patch(`/api/steps/${lyon}`, { transport: 'train', transportMinutes: 120 })).body.trip.steps[1];
  assert.deepEqual([s.transport, s.transportMinutes, s.route, asked.length], ['train', 120, null, 0]);
  // by car: the route comes from the router, with its time since none was given for this means
  s = (await r.patch(`/api/steps/${lyon}`, { transport: 'car' })).body.trip.steps[1];
  assert.deepEqual([s.transport, s.transportMinutes, s.route], ['car', 296, line]);
  assert.deepEqual(asked, ['48.85,2.35>45.76,4.83']);
  // kept: read again and edited without asking again; a time typed stays
  assert.deepEqual((await r.get('/api/trips')).body.trips[0].steps[1].route, line);
  s = (await r.patch(`/api/steps/${lyon}`, { transportMinutes: 300, name: 'Lyon !' })).body.trip.steps[1];
  assert.deepEqual([s.transportMinutes, s.route, asked.length], [300, line, 1]);
  // the step before moves: another leg, asked for
  await r.patch(`/api/steps/${paris}`, { lat: 48.0, lng: 2.0 });
  assert.equal(asked.length, 2);
  // no means: no time, no route
  s = (await r.patch(`/api/steps/${lyon}`, { transport: null })).body.trip.steps[1];
  assert.deepEqual([s.transport, s.transportMinutes, s.route], [null, null, null]);
  for (const bad of [{ transport: 'rocket' }, { transport: 3 }, { transport: 'car', transportMinutes: -1 }, { transport: 'car', transportMinutes: 1.5 }, { transport: 'car', transportMinutes: 50_000 }])
    assert.equal((await r.patch(`/api/steps/${lyon}`, bad)).status, 400);
});
test('legs: a router that fails or is absent leaves a straight line', async () => {
  for (const router of [undefined, async () => { throw new Error('down'); }, async () => null]) {
    const r = rig({ router });
    const id = (await r.post('/api/trips', { title: 'France' })).body.trip.id;
    await r.post(`/api/trips/${id}/steps`, { name: 'Paris', lat: 48.85, lng: 2.35 });
    const lyon = (await r.post(`/api/trips/${id}/steps`, { name: 'Lyon', lat: 45.76, lng: 4.83 })).body.trip.steps[1].id;
    const res = await r.patch(`/api/steps/${lyon}`, { transport: 'bus' });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.trip.steps[1].transport, res.body.trip.steps[1].transportMinutes, res.body.trip.steps[1].route], ['bus', null, null]);
  }
});

test('favourites: the owner marks a step, everyone reads it, a copy does not take it', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 });
  const t = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip;
  assert.deepEqual(t.steps.map((s: any) => s.favorite), [false, false]);
  const kyoto = t.steps[1].id;
  assert.deepEqual((await r.patch(`/api/steps/${kyoto}`, { favorite: true })).body.trip.steps.map((s: any) => s.favorite), [false, true]);
  // another change leaves the mark alone; only true or false is taken
  assert.equal((await r.patch(`/api/steps/${kyoto}`, { note: 'temples' })).body.trip.steps[1].favorite, true);
  for (const bad of [1, 'yes', null]) assert.equal((await r.patch(`/api/steps/${kyoto}`, { favorite: bad })).status, 400);
  r.as(2, 'Bob');
  assert.deepEqual((await r.get('/api/trips?user=1')).body.trips[0].steps.map((s: any) => s.favorite), [false, true]);
  assert.equal((await r.patch(`/api/steps/${kyoto}`, { favorite: false })).status, 404);
  assert.deepEqual((await r.post(`/api/trips/${id}/copy`, {})).body.trip.steps.map((s: any) => s.favorite), [false, false]);
  r.as(1);
  assert.deepEqual((await r.patch(`/api/steps/${kyoto}`, { favorite: false })).body.trip.steps.map((s: any) => s.favorite), [false, false]);
});
