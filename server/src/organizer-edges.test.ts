// The organizer's edges: currency changes, links kept normalised, writes racing their own body, caching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, type Rig } from './apptest.ts';
import { MAX_AMOUNT } from './budget.ts';

/** Camille's trip with two steps; returns ids. */
async function trip(r: Rig, title = 'Japan') {
  const id = (await r.post('/api/trips', { title, startDate: '2027-04-01', endDate: '2027-04-10' })).body.trip.id as number;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 });
  const steps = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip.steps.map((s: any) => s.id) as number[];
  return { id, steps };
}

/** A trip with amounts in every place: budget 1 000,50, a booking at 450,50, an expense at 12,49 and one without a price. */
async function priced(r: Rig, currency = 'EUR') {
  const { id } = await trip(r);
  await r.patch(`/api/trips/${id}/organizer`, { currency, budgetPlanned: 100050 });
  await r.post(`/api/trips/${id}/bookings`, { title: 'Hotel', price: 45050 });
  await r.post(`/api/trips/${id}/bookings`, { title: 'Free walk' });
  await r.post(`/api/trips/${id}/expenses`, { label: 'Ramen', amount: 1249 });
  return id;
}
const amounts = (o: any) => [o.currency, o.budgetPlanned, ...o.bookings.map((b: any) => b.price), ...o.expenses.map((e: any) => e.amount)];

test('changing the currency keeps the numbers people see: amounts are rescaled to its decimals, rounded half up', async () => {
  const r = rig();
  const id = await priced(r);
  let o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'JPY' })).body.organizer;
  assert.deepEqual(amounts(o), ['JPY', 1001, 451, null, 12]);   // 1 000,50 → 1 001; 450,50 → 451; 12,49 → 12
  assert.deepEqual(amounts((await r.get(`/api/trips/${id}/organizer`)).body.organizer), amounts(o));
  o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'EUR' })).body.organizer;
  assert.deepEqual(amounts(o), ['EUR', 100100, 45100, null, 1200]);
  o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'KWD' })).body.organizer;
  assert.deepEqual(amounts(o), ['KWD', 1001000, 451000, null, 12000]);
  o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'KWD', notePrivate: 'same currency' })).body.organizer;
  assert.deepEqual(amounts(o), ['KWD', 1001000, 451000, null, 12000]);
});

test('JPY to EUR multiplies by a hundred; a budget sent with the currency is taken as it is', async () => {
  const r = rig();
  const id = await priced(r, 'JPY');
  const o = (await r.patch(`/api/trips/${id}/organizer`, { currency: 'EUR', budgetPlanned: 5000 })).body.organizer;
  assert.deepEqual(amounts(o), ['EUR', 5000, 4505000, null, 124900]);
});

test('a currency change that would overflow an amount is refused and changes nothing', async () => {
  const r = rig();
  const { id } = await trip(r);
  await r.patch(`/api/trips/${id}/organizer`, { budgetPlanned: MAX_AMOUNT });
  await r.post(`/api/trips/${id}/expenses`, { label: 'A', amount: 1250 });
  const before = (await r.get(`/api/trips/${id}/organizer`)).body;
  const res = await r.patch(`/api/trips/${id}/organizer`, { currency: 'KWD' });
  assert.equal(res.status, 400);
  assert.equal(typeof res.body.message, 'string');
  assert.deepEqual((await r.get(`/api/trips/${id}/organizer`)).body, before);
});

test('booking links are stored normalised', async () => {
  const r = rig();
  const { id } = await trip(r);
  assert.equal((await r.post(`/api/trips/${id}/bookings`, { title: 'A', url: ' HTTPS://Stays.Example.com ' })).body.booking.url, 'https://stays.example.com/');
  assert.equal((await r.post(`/api/trips/${id}/bookings`, { title: 'A', url: 'https://example.com/a?q=1#x' })).body.booking.url, 'https://example.com/a?q=1#x');
});

/**
 * A request whose body arrives only when `send()` is called: lets a test change the database while the handler waits for it.
 * The length is announced (as a browser does), so nothing upstream reads the body before the handler.
 */
function slow(r: Rig, method: string, path: string, body: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  let push!: () => void;
  const stream = new ReadableStream<Uint8Array>({ start(ctrl) { push = () => { ctrl.enqueue(bytes); ctrl.close(); }; } });
  const res = r.app.request(path, { method, headers: { 'content-type': 'application/json', 'content-length': String(bytes.length) }, body: stream, duplex: 'half' } as RequestInit)
    .then(async (x) => ({ status: x.status, body: await x.json() as any }));
  return { send: async () => { await new Promise((ok) => setTimeout(ok, 5)); push(); return res; } };
}

test('an item deleted while its change was on its way answers 404, never 500', async () => {
  const r = rig();
  const { id } = await trip(r);
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'A' })).body.booking.id;
  const e = (await r.post(`/api/trips/${id}/expenses`, { label: 'A', amount: 1 })).body.expense.id;
  const t = (await r.post(`/api/trips/${id}/todos`, { label: 'A' })).body.todo.id;
  for (const [path, body] of [[`/api/bookings/${b}`, { title: 'B' }], [`/api/expenses/${e}`, { label: 'B' }], [`/api/todos/${t}`, { label: 'B' }]] as const) {
    const req = slow(r, 'PATCH', path, body);
    await new Promise((ok) => setTimeout(ok, 1));
    assert.equal((await r.del(path)).status, 200);
    const res = await req.send();
    assert.equal(res.status, 404, path);
  }
  for (const path of [`/api/trips/${id}/organizer`, `/api/trips/${id}/bookings`, `/api/trips/${id}/expenses`, `/api/trips/${id}/todos`]) {
    const tid = (await r.post('/api/trips', { title: 'Gone' })).body.trip.id;
    const req = slow(r, path.endsWith('organizer') ? 'PATCH' : 'POST', path.replace(String(id), String(tid)), { title: 'X', label: 'X', amount: 1, notePrivate: 'x' });
    await new Promise((ok) => setTimeout(ok, 1));
    await r.del(`/api/trips/${tid}`);
    const res = await req.send();
    assert.equal(res.status, 404, path);
  }
});

test('a change waiting for its body does not undo a change made meanwhile', async () => {
  const r = rig();
  const { id } = await trip(r);
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'A' })).body.booking.id;
  const e = (await r.post(`/api/trips/${id}/expenses`, { label: 'A', amount: 1 })).body.expense.id;
  const t = (await r.post(`/api/trips/${id}/todos`, { label: 'A' })).body.todo.id;
  const cases = [
    [`/api/bookings/${b}`, { title: 'B' }, { paid: true }, (x: any) => [x.booking.title, x.booking.paid], ['B', true]],
    [`/api/expenses/${e}`, { label: 'B' }, { paid: true }, (x: any) => [x.expense.label, x.expense.paid], ['B', true]],
    [`/api/todos/${t}`, { label: 'B' }, { done: true }, (x: any) => [x.todo.label, x.todo.done], ['B', true]],
    [`/api/trips/${id}/organizer`, { notePrivate: 'n' }, { budgetPlanned: 7 }, (x: any) => [x.organizer.notePrivate, x.organizer.budgetPlanned], ['n', 7]],
  ] as const;
  for (const [path, late, meanwhile, pick, want] of cases) {
    const req = slow(r, 'PATCH', path, late);
    await new Promise((ok) => setTimeout(ok, 1));
    assert.equal((await r.patch(path, meanwhile)).status, 200);
    const res = await req.send();
    assert.equal(res.status, 200, path);
    assert.deepEqual(pick(res.body), want, path);
  }
});

test('organizer answers are never cached, whatever their status', async () => {
  const r = rig();
  const { id } = await trip(r);
  const b = (await r.post(`/api/trips/${id}/bookings`, { title: 'A' })).body.booking.id;
  const e = (await r.post(`/api/trips/${id}/expenses`, { label: 'A', amount: 1 })).body.expense.id;
  const t = (await r.post(`/api/trips/${id}/todos`, { label: 'A' })).body.todo.id;
  const answers = [
    await r.get(`/api/trips/${id}/organizer`), await r.patch(`/api/trips/${id}/organizer`, { notePrivate: 'x' }), await r.patch(`/api/trips/${id}/organizer`, { currency: 'nope' }),
    await r.post(`/api/trips/${id}/bookings`, { title: 'B' }), await r.patch(`/api/bookings/${b}`, { paid: true }),
    await r.post(`/api/trips/${id}/expenses`, { label: 'B', amount: 2 }), await r.patch(`/api/expenses/${e}`, { paid: true }),
    await r.post(`/api/trips/${id}/todos`, { label: 'B' }), await r.patch(`/api/todos/${t}`, { done: true }), await r.put(`/api/trips/${id}/todos/order`, { ids: [] }),
    await r.del(`/api/bookings/${b}`), await r.del(`/api/expenses/${e}`), await r.del(`/api/todos/${t}`),
    await r.get('/api/trips/999/organizer'), await r.del('/api/todos/999'),
  ];
  for (const res of answers) assert.equal(res.headers.get('cache-control'), 'private, no-store', String(res.status));
  assert.equal((await r.get('/api/trips')).headers.get('cache-control'), null);   // public trip data keeps its own policy
});
