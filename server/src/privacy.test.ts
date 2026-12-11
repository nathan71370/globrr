// Private planning data never reaches another member. Every route the app registers under /api/ is called by the other member,
// with the owner's ids in its path; a route added later is covered without touching this file (an unknown path parameter fails it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, type Rig } from './apptest.ts';

type Seeded = { trip: number; step: number; booking: number; expense: number; todo: number; secrets: string[] };

/** One member's trip with private values no other answer could contain by chance. */
async function seedMember(r: Rig, userId: number, pseudo: string, n: string): Promise<Seeded> {
  r.as(userId, pseudo);
  const tag = `SECRET-${pseudo.toUpperCase()}`;
  const trip = (await r.post('/api/trips', { title: `${pseudo} public trip`, startDate: '2027-05-01', endDate: '2027-05-09', notePublic: 'public note' })).body.trip.id;
  const step = (await r.post(`/api/trips/${trip}/steps`, { name: 'Lisbon', lat: 38.72, lng: -9.14, note: 'public step note' })).body.trip.steps[0].id;
  // Also a finished trip, so stats and members have something to count.
  const done = (await r.post('/api/trips', { title: `${pseudo} past trip`, startDate: '2025-05-01', endDate: '2025-05-09' })).body.trip.id;
  await r.post(`/api/trips/${done}/steps`, { name: 'Porto', lat: 41.15, lng: -8.61 });
  const amounts = [`9${n}7531`, `8${n}6421`, `7${n}5313`, `6${n}4207`];
  await r.patch(`/api/trips/${trip}/organizer`, { currency: 'XPF', budgetPlanned: Number(amounts[0]), notePrivate: `${tag}-NOTE door code 4242` });
  const booking = (await r.post(`/api/trips/${trip}/bookings`, { title: `${tag}-BOOKING`, type: 'lodging', stepId: step, url: `https://stays.example.com/${tag}-URL`, startDate: '2027-05-02', endDate: '2027-05-04', price: Number(amounts[1]), paid: true, note: `${tag}-BNOTE` })).body.booking.id;
  const expense = (await r.post(`/api/trips/${trip}/expenses`, { label: `${tag}-EXPENSE`, category: 'food', amount: Number(amounts[2]) })).body.expense.id;
  await r.post(`/api/trips/${trip}/expenses`, { label: `${tag}-EXPENSE2`, category: 'other', amount: Number(amounts[3]), paid: true });
  const todo = (await r.post(`/api/trips/${trip}/todos`, { label: `${tag}-TODO` })).body.todo.id;
  return { trip, step, booking, expense, todo, secrets: [tag, 'XPF', 'stays.example.com', ...amounts] };
}

/** Every /api/ route the app answers, as `METHOD path`. */
function apiRoutes(r: Rig): { method: string; path: string }[] {
  const seen = new Map<string, { method: string; path: string }>();
  for (const x of r.app.routes) {
    if (!x.path.startsWith('/api/') || x.path.includes('*') || x.method === 'ALL') continue;
    seen.set(`${x.method} ${x.path}`, { method: x.method, path: x.path });
  }
  return [...seen.values()];
}

/** The path with the owner's ids put in. */
function fill(path: string, s: Seeded): string {
  const ids: Record<string, number | string> = { trips: s.trip, steps: s.step, bookings: s.booking, expenses: s.expense, todos: s.todo };
  return path.replace(/\/([a-z]+)\/:(\w+)/g, (_, seg: string, param: string) => {
    if (param === 'id' && seg in ids) return `/${seg}/${ids[seg]}`;
    if (param === 'photoId') return `/${seg}/some-photo`;
    throw new Error(`privacy.test.ts: teach fill() the parameter :${param} of ${path}`);
  });
}

async function callAll(r: Rig, owner: number, s: Seeded): Promise<string[]> {
  const answers: string[] = [];
  for (const { method, path } of apiRoutes(r)) {
    const url = fill(path, s);
    const targets = method === 'GET' ? [url, `${url}${url.includes('?') ? '&' : '?'}user=${owner}`] : [url];
    for (const u of targets) {
      const res = await r.app.request(u, { method, headers: method === 'GET' || method === 'DELETE' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({ ids: [s.todo], title: 'x', label: 'x', amount: 1, notePrivate: 'x' }) });
      answers.push(`${method} ${u} -> ${res.status} ${await res.text()}`);
    }
  }
  return answers;
}

test('the route list covers the organizer and the photo parameter is known', () => {
  const r = rig();
  const routes = apiRoutes(r).map((x) => `${x.method} ${x.path}`);
  for (const want of ['GET /api/trips/:id/organizer', 'GET /api/trips', 'GET /api/members', 'GET /api/trips/:id/photos/:photoId', 'PATCH /api/bookings/:id', 'PUT /api/trips/:id/todos/order'])
    assert.ok(routes.includes(want), want);
});

test('no answer to another member contains a private value, and nothing of the owner changes', async () => {
  const r = rig();
  const camille = await seedMember(r, 1, 'Camille', '13');
  const bob = await seedMember(r, 2, 'Bob', '57');
  const organizerOf = async (userId: number, trip: number) => { r.as(userId); return (await r.get(`/api/trips/${trip}/organizer`)).body; };
  const before = [await organizerOf(1, camille.trip), await organizerOf(2, bob.trip)];
  // Sanity: the owner does see the values the test looks for.
  assert.ok(camille.secrets.every((v) => JSON.stringify(before[0]).includes(v)));

  for (const [viewer, pseudo, owner, data] of [[2, 'Bob', 1, camille], [1, 'Camille', 2, bob], [3, 'Alice', 1, camille], [3, 'Alice', 2, bob]] as const) {
    r.as(viewer, pseudo);
    const answers = await callAll(r, owner, data);
    assert.ok(answers.length >= apiRoutes(r).length);
    for (const answer of answers) {
      for (const v of data.secrets) {
        assert.equal(answer.includes(v), false, `${pseudo} sees "${v}" in ${answer.slice(0, 300)}`);
      }
    }
  }
  assert.deepEqual([await organizerOf(1, camille.trip), await organizerOf(2, bob.trip)], before);
});

test('the trip other members read carries no private field', async () => {
  const r = rig();
  await seedMember(r, 1, 'Camille', '13');
  r.as(2, 'Bob');
  const [trip] = (await r.get('/api/trips?user=1')).body.trips;
  assert.deepEqual(Object.keys(trip).sort(), ['albumUrl', 'endDate', 'id', 'notePublic', 'startDate', 'state', 'steps', 'title', 'userId']);
  assert.deepEqual(Object.keys(trip.steps[0]).sort(), ['albumUrl', 'arriveDate', 'countryCode', 'id', 'lat', 'leaveDate', 'lng', 'name', 'note']);
});
