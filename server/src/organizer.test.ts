import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rig, type Rig } from './apptest.ts';
import { openDb } from './db.ts';

/** Camille's trip with two steps; returns ids. */
async function trip(r: Rig, title = 'Japan') {
  const id = (await r.post('/api/trips', { title, startDate: '2027-04-01', endDate: '2027-04-10' })).body.trip.id as number;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 });
  const steps = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip.steps.map((s: any) => s.id) as number[];
  return { id, steps };
}
const count = (r: Rig, table: string) => (r.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

test('a new trip has an empty organizer in euros', async () => {
  const r = rig();
  const { id } = await trip(r);
  const res = await r.get(`/api/trips/${id}/organizer`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { organizer: { tripId: id, currency: 'EUR', budgetPlanned: null, notePrivate: '', shared: false, bookings: [], expenses: [], todos: [] } });
});

test('organizer PATCH: currency, budget, private note; only what is sent changes', async () => {
  const r = rig();
  const { id } = await trip(r);
  let o = (await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: 250000 })).body.organizer;
  assert.deepEqual([o.currency, o.budgetPlanned, o.notePrivate], ['EUR', 250000, '']);
  o = (await r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'Door code 1234' })).body.organizer;
  assert.deepEqual([o.currency, o.budgetPlanned, o.notePrivate], ['EUR', 250000, 'Door code 1234']);
  o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'jpy' })).body.organizer;
  assert.deepEqual([o.currency, o.budgetPlanned, o.notePrivate], ['JPY', 2500, 'Door code 1234']);   // 2 500,00 € → ¥2 500
  o = (await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: null })).body.organizer;
  assert.equal(o.budgetPlanned, null);
  for (const bad of [{ currency: 'XXQ' }, { currency: 'euro' }, { currency: 12 }, { currency: '' }, { budgetPlanned: -1 }, { budgetPlanned: 12.5 }, { budgetPlanned: '100' }, { budgetPlanned: 1e15 }, { notePrivate: 'x'.repeat(5001) }, { notePrivate: null }]) {
    const res = await r.patch(`/api/trips/${id}/organizer`, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(typeof res.body.message, 'string');
  }
  assert.equal((await r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'x'.repeat(5000) })).status, 200);
  assert.equal((await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: 0 })).body.organizer.budgetPlanned, 0);
});

test('changing to a currency with the same decimals keeps every amount as it is (no conversion)', async () => {
  const r = rig();
  const { id } = await trip(r);
  await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: 100000 });
  await r.post(`/api/trips/${id}/bookings`, { title: 'Hotel', type: 'lodging', price: 45050 });
  await r.post(`/api/trips/${id}/expenses`, { label: 'Ramen', category: 'food', amount: 1250 });
  const o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'USD' })).body.organizer;
  assert.deepEqual([o.currency, o.budgetPlanned, o.bookings[0].price, o.expenses[0].amount], ['USD', 100000, 45050, 1250]);
});

test('bookings: create with defaults, every field, PATCH only what is sent, delete', async () => {
  const r = rig();
  const { id, steps } = await trip(r);
  const min = await r.post(`/api/trips/${id}/bookings`, { title: '  Ferry  ' });
  assert.equal(min.status, 201);
  assert.deepEqual(min.body.booking, { id: min.body.booking.id, stepId: null, type: 'other', title: 'Ferry', url: null, startDate: null, endDate: null, price: null, paid: false, note: '' });
  const full = (await r.post(`/api/trips/${id}/bookings`, { title: 'Ryokan', type: 'lodging', stepId: steps[1], url: 'https://stays.example.com/ryokan?x=1', startDate: '2027-04-05', endDate: '2027-04-07', price: 32000, paid: true, note: 'Check-in after 3 pm' })).body.booking;
  assert.deepEqual({ ...full, id: 0 }, { id: 0, stepId: steps[1], type: 'lodging', title: 'Ryokan', url: 'https://stays.example.com/ryokan?x=1', startDate: '2027-04-05', endDate: '2027-04-07', price: 32000, paid: true, note: 'Check-in after 3 pm' });
  let b = (await r.patch(`/api/bookings/${full.id}`, { paid: false })).body.booking;
  assert.deepEqual({ ...b, paid: true }, full);
  b = (await r.patch(`/api/bookings/${full.id}`, { url: null, stepId: null, price: null, startDate: null })).body.booking;
  assert.deepEqual([b.url, b.stepId, b.price, b.startDate, b.endDate, b.title], [null, null, null, null, '2027-04-07', 'Ryokan']);
  assert.equal((await r.patch(`/api/bookings/${full.id}`, { url: '' })).body.booking.url, null);   // empty link: none
  assert.equal((await r.patch(`/api/bookings/${full.id}`, { url: 'http://example.com/a' })).body.booking.url, 'http://example.com/a');
  assert.deepEqual((await r.del(`/api/bookings/${min.body.booking.id}`)).body, { ok: true });
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.bookings.map((x: any) => x.title), ['Ryokan']);
  assert.equal((await r.del(`/api/bookings/${min.body.booking.id}`)).status, 404);
});

test('bookings: validation', async () => {
  const r = rig();
  const { id, steps } = await trip(r);
  const other = await trip(r, 'Peru');
  const bads = [
    {}, { title: ' ' }, { title: 'x'.repeat(121) }, { title: 'A', type: 'flight' }, { title: 'A', note: 'x'.repeat(1001) },
    { title: 'A', url: 'https://user:pw@example.com/' }, { title: 'A', url: 'https://user@example.com/' }, { title: 'A', url: 'https://example.com/\u0007' }, { title: 'A', url: 'https://example.com/\u0000x' },
    { title: 'A', url: 'javascript:alert(1)' }, { title: 'A', url: 'ftp://example.com' }, { title: 'A', url: 'https://' + 'a'.repeat(500) }, { title: 'A', url: 'not a link' }, { title: 'A', url: 42 },
    { title: 'A', startDate: '2027-02-30' }, { title: 'A', startDate: '2027-04-05', endDate: '2027-04-04' },
    { title: 'A', price: -1 }, { title: 'A', price: 12.5 }, { title: 'A', price: '12' }, { title: 'A', price: 1e15 },
    { title: 'A', paid: 'yes' }, { title: 'A', stepId: other.steps[0] }, { title: 'A', stepId: 999 }, { title: 'A', stepId: 'x' },
  ];
  for (const bad of bads) {
    const res = await r.post(`/api/trips/${id}/bookings`, bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(count(r, 'bookings'), 0);
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'A', startDate: '2027-04-05', endDate: '2027-04-06', stepId: steps[0] })).body.booking;
  assert.equal((await r.patch(`/api/bookings/${b.id}`, { endDate: '2027-04-01' })).status, 400);   // the resulting pair is checked
  assert.equal((await r.patch(`/api/bookings/${b.id}`, { stepId: other.steps[0] })).status, 400);
  assert.equal((await r.patch(`/api/bookings/${b.id}`, { title: '' })).status, 400);
  assert.equal((await r.patch(`/api/bookings/${b.id}`, { note: 'x'.repeat(1000) })).status, 200);
  assert.equal((await r.post(`/api/trips/${id}/bookings`, { title: 'A', url: 'https://example.com/' + 'a'.repeat(480) })).status, 201);   // 500 chars
});

test('a booking outside the trip dates is allowed', async () => {
  const r = rig();
  const { id } = await trip(r);
  const res = await r.post(`/api/trips/${id}/bookings`, { title: 'Early flight', type: 'transport', startDate: '2027-03-30', endDate: '2027-03-30' });
  assert.equal(res.status, 201);
  assert.equal(res.body.booking.startDate, '2027-03-30');
});

test('bookings are listed by start date, undated last', async () => {
  const r = rig();
  const { id } = await trip(r);
  await r.post(`/api/trips/${id}/bookings`, { title: 'C' });
  await r.post(`/api/trips/${id}/bookings`, { title: 'B', startDate: '2027-04-08' });
  await r.post(`/api/trips/${id}/bookings`, { title: 'A', startDate: '2027-04-02' });
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.bookings.map((b: any) => b.title), ['A', 'B', 'C']);
});

test('deleting a step leaves its bookings, unattached', async () => {
  const r = rig();
  const { id, steps } = await trip(r);
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'Ryokan', stepId: steps[1] })).body.booking;
  await r.del(`/api/steps/${steps[1]}`);
  const o = (await r.get(`/api/trips/${id}/organizer`)).body.organizer;
  assert.deepEqual(o.bookings.map((x: any) => [x.id, x.stepId]), [[b.id, null]]);
});

test('expenses: create, PATCH only what is sent, validation, delete', async () => {
  const r = rig();
  const { id } = await trip(r);
  const e = await r.post(`/api/trips/${id}/expenses`, { label: ' Ramen ', amount: 1250 });
  assert.equal(e.status, 201);
  assert.deepEqual(e.body.expense, { id: e.body.expense.id, label: 'Ramen', category: 'other', amount: 1250, paid: false });
  let x = (await r.patch(`/api/expenses/${e.body.expense.id}`, { category: 'food', paid: true })).body.expense;
  assert.deepEqual([x.label, x.category, x.amount, x.paid], ['Ramen', 'food', 1250, true]);
  x = (await r.patch(`/api/expenses/${e.body.expense.id}`, { amount: 0 })).body.expense;
  assert.deepEqual([x.amount, x.paid], [0, true]);
  for (const bad of [{}, { label: 'A' }, { amount: 5 }, { label: '', amount: 5 }, { label: 'x'.repeat(121), amount: 5 }, { label: 'A', amount: -1 }, { label: 'A', amount: 1.5 }, { label: 'A', amount: '5' }, { label: 'A', amount: null }, { label: 'A', amount: 1e15 }, { label: 'A', amount: 5, category: 'fun' }, { label: 'A', amount: 5, paid: 1 }])
    assert.equal((await r.post(`/api/trips/${id}/expenses`, bad)).status, 400, JSON.stringify(bad));
  for (const bad of [{ amount: null }, { amount: -5 }, { label: ' ' }, { category: 'lodgings' }])
    assert.equal((await r.patch(`/api/expenses/${e.body.expense.id}`, bad)).status, 400, JSON.stringify(bad));
  assert.equal(count(r, 'expenses'), 1);
  assert.deepEqual((await r.del(`/api/expenses/${e.body.expense.id}`)).body, { ok: true });
  assert.equal(count(r, 'expenses'), 0);
});

test('todos: add at the end, check, rename, reorder, delete', async () => {
  const r = rig();
  const { id } = await trip(r);
  const ids: number[] = [];
  for (const label of ['Passport', 'Visa', 'Adapter']) {
    const res = await r.post(`/api/trips/${id}/todos`, { label });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.todo, { id: res.body.todo.id, label, done: false });
    ids.push(res.body.todo.id);
  }
  assert.deepEqual((await r.patch(`/api/todos/${ids[0]}`, { done: true })).body.todo, { id: ids[0], label: 'Passport', done: true });
  assert.deepEqual((await r.patch(`/api/todos/${ids[0]}`, { label: 'Passports' })).body.todo, { id: ids[0], label: 'Passports', done: true });
  for (const bad of [{ label: '' }, { label: 'x'.repeat(121) }, { done: 'yes' }]) assert.equal((await r.patch(`/api/todos/${ids[0]}`, bad)).status, 400);
  assert.equal((await r.post(`/api/trips/${id}/todos`, {})).status, 400);
  const order = [ids[2], ids[0], ids[1]];
  const res = await r.put(`/api/trips/${id}/todos/order`, { ids: order });
  assert.deepEqual(res.body.todos.map((t: any) => t.id), order);
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.todos.map((t: any) => t.id), order);
  const added = (await r.post(`/api/trips/${id}/todos`, { label: 'Insurance' })).body.todo.id;
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.todos.map((t: any) => t.id), [...order, added]);
  assert.deepEqual((await r.del(`/api/todos/${ids[1]}`)).body, { ok: true });
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.todos.map((t: any) => t.label), ['Adapter', 'Passports', 'Insurance']);
});

test('todo reorder is all or nothing: the exact set of the trip, else refused and nothing moves', async () => {
  const r = rig();
  const { id } = await trip(r);
  const other = await trip(r, 'Peru');
  const foreign = (await r.post(`/api/trips/${other.id}/todos`, { label: 'Elsewhere' })).body.todo.id;
  const ids: number[] = [];
  for (const label of ['A', 'B', 'C']) ids.push((await r.post(`/api/trips/${id}/todos`, { label })).body.todo.id);
  for (const bad of [{ ids: [ids[1], ids[0]] }, { ids: [...ids, 999] }, { ids: [ids[2], ids[1], foreign] }, { ids: 'x' }, {}, { ids: [ids[0], ids[0], ids[1]] }])
    assert.equal((await r.put(`/api/trips/${id}/todos/order`, bad)).status, 400, JSON.stringify(bad));
  // A database failure halfway rolls everything back.
  r.db.exec(`CREATE TRIGGER boom BEFORE UPDATE OF position ON todos WHEN NEW.position = 1 BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  const quiet = mock.method(console, 'error', () => {});
  const res = await r.put(`/api/trips/${id}/todos/order`, { ids: [ids[2], ids[0], ids[1]] }).catch(() => null);
  quiet.mock.restore();
  assert.ok(res === null || res.status >= 500);
  r.db.exec('DROP TRIGGER boom');
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body.organizer.todos.map((t: any) => t.id), ids);
  assert.deepEqual((await r.get(`/api/trips/${other.id}/organizer`)).body.organizer.todos.map((t: any) => t.id), [foreign]);
});

test('deleting a trip deletes its organizer data', async () => {
  const r = rig();
  const { id, steps } = await trip(r);
  const keep = await trip(r, 'Peru');
  for (const t of [id, keep.id]) {
    await r.patch(`/api/trips/${t}/organizer`, { budgetPlanned: 100, notePrivate: 'n' });
    await r.post(`/api/trips/${t}/bookings`, { title: 'B', stepId: t === id ? steps[0] : keep.steps[0] });
    await r.post(`/api/trips/${t}/expenses`, { label: 'E', amount: 1 });
    await r.post(`/api/trips/${t}/todos`, { label: 'T' });
  }
  await r.del(`/api/trips/${id}`);
  for (const table of ['trip_plans', 'bookings', 'expenses', 'todos']) assert.equal(count(r, table), 1, table);
  assert.equal((await r.get(`/api/trips/${id}/organizer`)).status, 404);
});

test('bad ids answer 404 like an unknown trip', async () => {
  const r = rig();
  const unknown = await r.get('/api/trips/999/organizer');
  assert.equal(unknown.status, 404);
  for (const res of [await r.get('/api/trips/abc/organizer'), await r.patch('/api/bookings/abc', { title: 'x' }), await r.del('/api/expenses/1.5'), await r.patch('/api/todos/-1', { done: true })]) {
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, unknown.body);
  }
});

test('another member reaches nothing: every organizer route answers 404, the same body, and changes nothing', async () => {
  const r = rig();
  const { id, steps } = await trip(r);
  await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: 5000, notePrivate: 'private', currency: 'CHF' });
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'Hotel', stepId: steps[0], price: 100 })).body.booking.id;
  const e = (await r.post(`/api/trips/${id}/expenses`, { label: 'Food', amount: 100 })).body.expense.id;
  const t = (await r.post(`/api/trips/${id}/todos`, { label: 'Pack' })).body.todo.id;
  const before = (await r.get(`/api/trips/${id}/organizer`)).body;
  const unknown = (await r.get('/api/trips/999/organizer')).body;

  r.as(2, 'Bob');
  const own = (await r.post('/api/trips', { title: 'Bob trip' })).body.trip.id;
  const bobTodo = (await r.post(`/api/trips/${own}/todos`, { label: 'Mine' })).body.todo.id;
  const attempts = [
    () => r.get(`/api/trips/${id}/organizer`),
    () => r.get(`/api/trips/${id}/organizer?user=1`),
    () => r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'hacked', budgetPlanned: 1 }),
    () => r.post(`/api/trips/${id}/bookings`, { title: 'X' }),
    () => r.patch(`/api/bookings/${b}`, { title: 'X' }),
    () => r.del(`/api/bookings/${b}`),
    () => r.post(`/api/trips/${id}/expenses`, { label: 'X', amount: 1 }),
    () => r.patch(`/api/expenses/${e}`, { amount: 1 }),
    () => r.del(`/api/expenses/${e}`),
    () => r.post(`/api/trips/${id}/todos`, { label: 'X' }),
    () => r.patch(`/api/todos/${t}`, { done: true }),
    () => r.del(`/api/todos/${t}`),
    () => r.put(`/api/trips/${id}/todos/order`, { ids: [t] }),
  ];
  for (const call of attempts) {
    const res = await call();
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, unknown);
  }
  // Camille's items named under Bob's own trip: refused as not part of it, nothing moves or attaches.
  for (const res of [await r.put(`/api/trips/${own}/todos/order`, { ids: [t] }), await r.put(`/api/trips/${own}/todos/order`, { ids: [bobTodo, t] }), await r.post(`/api/trips/${own}/bookings`, { title: 'X', stepId: steps[0] })]) {
    assert.equal(res.status, 400);
    assert.equal(JSON.stringify(res.body).includes('private'), false);
  }
  assert.deepEqual((await r.get(`/api/trips/${own}/organizer`)).body.organizer.todos.map((x: any) => x.id), [bobTodo]);
  assert.equal((await r.get(`/api/trips/${own}/organizer`)).body.organizer.bookings.length, 0);
  r.as(1);
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body, before);
});

test('organizer errors speak the viewer language', async () => {
  const r = rig();
  const { id } = await trip(r);
  const res = await r.app.request(`/api/trips/${id}/expenses`, { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: JSON.stringify({ label: 'A', amount: -1 }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /amount/i);
  const fr = await r.post(`/api/trips/${id}/expenses`, { label: 'A', amount: -1 });
  assert.match(fr.body.message, /montant/i);
});

test('a milestone-2 database with rows upgrades in place, twice without harm', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-'));
  try {
    const file = join(dir, 'm2.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE trips (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, start_date TEXT, end_date TEXT,
        note_public TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, album_url TEXT);
      CREATE TABLE steps (id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE, position INTEGER NOT NULL,
        name TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, country_code TEXT, arrive_date TEXT, leave_date TEXT, note TEXT NOT NULL DEFAULT '', album_url TEXT);
      INSERT INTO trips (user_id, title, created_at, updated_at, album_url) VALUES (1, 'Peru', 1, 1, 'https://photos.example.com/a');
      INSERT INTO steps (trip_id, position, name, lat, lng) VALUES (1, 0, 'Lima', -12.05, -77.04);
    `);
    old.close();
    const db = openDb(file);
    assert.deepEqual({ ...(db.prepare('SELECT title, album_url FROM trips').get() as object) }, { title: 'Peru', album_url: 'https://photos.example.com/a' });
    db.prepare("INSERT INTO bookings (trip_id, step_id, type, title) VALUES (1, 1, 'lodging', 'Hostel')").run();
    db.prepare("INSERT INTO trip_plans (trip_id, budget_planned) VALUES (1, 900)").run();
    db.close();
    const again = openDb(file);   // a second opening keeps everything
    assert.deepEqual({ ...(again.prepare('SELECT title, step_id FROM bookings').get() as object) }, { title: 'Hostel', step_id: 1 });
    assert.deepEqual({ ...(again.prepare('SELECT currency, budget_planned, note_private FROM trip_plans').get() as object) }, { currency: 'EUR', budget_planned: 900, note_private: '' });
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the owner opens the organizer to the members marked on the trip: budget, bookings and expenses, read-only', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  await r.patch(`/api/trips/${id}`, { companions: [2] });
  await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: 200000, notePrivate: 'door code 4242' });
  const booking = (await r.post(`/api/trips/${id}/bookings`, { title: 'Ryokan', type: 'lodging', price: 30000, note: 'late check-in' })).body.booking.id;
  await r.post(`/api/trips/${id}/expenses`, { label: 'Rail pass', category: 'transport', amount: 25000 });
  await r.post(`/api/trips/${id}/todos`, { label: 'Renew passport' });
  // not opened: nothing for anyone
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${id}/organizer/shared`)).status, 404);
  r.as(1);
  for (const bad of ['yes', 1, null]) assert.equal((await r.patch(`/api/trips/${id}/organizer`, { shared: bad })).status, 400);
  assert.equal((await r.patch(`/api/trips/${id}/organizer`, { shared: true })).body.organizer.shared, true);
  assert.equal((await r.patch(`/api/trips/${id}/organizer`, { currency: 'USD' })).body.organizer.shared, true);   // kept by other edits
  assert.equal((await r.get(`/api/trips/${id}/organizer/shared`)).status, 404);   // the owner has the whole organizer instead
  r.as(2, 'Bob');
  const res = await r.get(`/api/trips/${id}/organizer/shared`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(res.body.shared).sort(), ['bookings', 'budgetPlanned', 'currency', 'expenses', 'tripId']);
  assert.deepEqual([res.body.shared.currency, res.body.shared.budgetPlanned, res.body.shared.bookings.map((b: any) => b.title), res.body.shared.expenses.map((e: any) => e.label)], ['USD', 200000, ['Ryokan'], ['Rail pass']]);
  assert.ok(!JSON.stringify(res.body).includes('4242') && !JSON.stringify(res.body).includes('passport'));
  // reading is all: the owner's routes stay closed
  for (const x of [await r.get(`/api/trips/${id}/organizer`), await r.patch(`/api/trips/${id}/organizer`, { shared: false }), await r.post(`/api/trips/${id}/bookings`, { title: 'X' }), await r.patch(`/api/bookings/${booking}`, { paid: true }), await r.del(`/api/bookings/${booking}`)])
    assert.equal(x.status, 404);
  // a member who is not on the trip reads nothing
  r.as(3, 'Alice');
  assert.equal((await r.get(`/api/trips/${id}/organizer/shared`)).status, 404);
  // closed again, or taken off the trip: nothing any more
  r.as(1);
  await r.patch(`/api/trips/${id}/organizer`, { shared: false });
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${id}/organizer/shared`)).status, 404);
  r.as(1);
  await r.patch(`/api/trips/${id}/organizer`, { shared: true });
  await r.patch(`/api/trips/${id}`, { companions: [] });
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${id}/organizer/shared`)).status, 404);
});
