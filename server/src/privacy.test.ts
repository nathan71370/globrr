// Private planning data never reaches another member. Every route the app registers under /api/ is called by the other member,
// with the owner's ids in its path; a route added later is covered without touching this file (an unknown path parameter fails it).
// Run twice: with an identity provider (oidc) and with Globrr's own accounts (local), whose sign-in routes add to the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { rig, type Rig } from './apptest.ts';
import { createApp } from './app.ts';
import { totalsOf } from './budget.ts';
import { openDb } from './db.ts';
import { createLocalAuth } from './local.ts';
import { createSafeFetch } from './albums/safeFetch.ts';
import { keyBoxFromSecret } from './ai/keyBox.ts';
import type { ProviderCall } from './ai/provider.ts';
import type { AiOptions } from './ai.ts';

type Answer = { status: number; body: any; text: string };
/** One signed-in member talking to the app. */
type Client = (method: string, path: string, body?: unknown) => Promise<Answer>;
type Seeded = { user: number; trip: number; step: number; booking: number; expense: number; todo: number; secrets: string[]; aiKey: string; aiSecrets: string[] };

async function send(app: Hono, method: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ res: Response; answer: Answer }> {
  const h = { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) };
  const res = await app.request(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let parsed: any = text;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { res, answer: { status: res.status, body: parsed, text } };
}

/** AI options whose providers are fakes recording the key of every call (no network). */
function fakeAi(): { ai: AiOptions; used: { key: string; userPrompt: string }[] } {
  const used: { key: string; userPrompt: string }[] = [];
  const fake = async (call: ProviderCall) => { used.push({ key: call.apiKey, userPrompt: 'prompt' in call.request ? call.request.prompt : 'itinerary' }); return { ideas: [], note: 'fake' }; };
  const ai: AiOptions = {
    box: keyBoxFromSecret('privacy test'),
    fetch: createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => { throw new Error('no network'); }) as any }),
    providers: { anthropic: fake, openai: fake },
  };
  return { ai, used };
}

/** The oidc test rig: one client per member id (the rig switches the signed-in member before each call). */
function rigClients(r: Rig): Record<number, Client> {
  const as = (userId: number): Client => async (method, path, body) => { r.as(userId); return (await send(r.app, method, path, body)).answer; };
  return { 1: as(1), 2: as(2), 3: as(3) };
}

/** Local accounts: Camille (1, admin) invites Bob (2) and Alice (3); each keeps their session cookie. */
async function localClients(app: Hono): Promise<Record<number, Client>> {
  const browser = (): Client => {
    let cookie: string | null = null;
    return async (method, path, body) => {
      const { res, answer } = await send(app, method, path, body, cookie ? { cookie } : {});
      const set = res.headers.get('set-cookie');
      if (set) { const pair = set.split(';')[0]!; cookie = pair.endsWith('=') ? null : pair; }
      return answer;
    };
  };
  const camille = browser();
  assert.equal((await camille('POST', '/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' })).status, 200);
  const join = async (pseudo: string) => {
    const b = browser();
    const invite = (await camille('POST', '/api/auth/invites', {})).body.token;
    assert.equal((await b('POST', '/api/auth/signup', { pseudo, password: 'battery staple', invite })).status, 200);
    return b;
  };
  const clients = { 1: camille, 2: await join('Bob'), 3: await join('Alice') };
  for (const [id, c] of Object.entries(clients)) assert.equal((await c('GET', '/api/me')).body.me.userId, Number(id));
  return clients;
}

/** One member's trip with private values no other answer could contain by chance, plus the totals derived from them. */
async function seedMember(call: Client, pseudo: string, n: string): Promise<Seeded> {
  const tag = `SECRET-${pseudo.toUpperCase()}`;
  const user = (await call('GET', '/api/me')).body.me.userId;
  // A wish (public, but only its owner may change it). The pass itself writes to FR: in the caller's own list.
  await call('PUT', '/api/wishlist/JP', { note: `${pseudo} wants Kyoto` });
  const trip = (await call('POST', '/api/trips', { title: `${pseudo} public trip`, startDate: '2027-05-01', endDate: '2027-05-09', notePublic: 'public note' })).body.trip.id;
  const step = (await call('POST', `/api/trips/${trip}/steps`, { name: 'Lisbon', lat: 38.72, lng: -9.14, note: 'public step note' })).body.trip.steps[0].id;
  // Also a finished trip, so stats and members have something to count.
  const done = (await call('POST', '/api/trips', { title: `${pseudo} past trip`, startDate: '2025-05-01', endDate: '2025-05-09' })).body.trip.id;
  await call('POST', `/api/trips/${done}/steps`, { name: 'Porto', lat: 41.15, lng: -8.61 });
  const amounts = [`9${n}7531`, `8${n}6421`, `7${n}5313`, `6${n}4207`];
  await call('PATCH', `/api/trips/${trip}/organizer`, { currency: 'XPF', budgetPlanned: Number(amounts[0]), notePrivate: `${tag}-NOTE door code 4242` });
  const booking = (await call('POST', `/api/trips/${trip}/bookings`, { title: `${tag}-BOOKING`, type: 'lodging', stepId: step, url: `https://stays.example.com/${tag}-URL`, startDate: '2027-05-02', endDate: '2027-05-04', price: Number(amounts[1]), paid: true, note: `${tag}-BNOTE` })).body.booking.id;
  const expense = (await call('POST', `/api/trips/${trip}/expenses`, { label: `${tag}-EXPENSE`, category: 'food', amount: Number(amounts[2]) })).body.expense.id;
  await call('POST', `/api/trips/${trip}/expenses`, { label: `${tag}-EXPENSE2`, category: 'other', amount: Number(amounts[3]), paid: true });
  const todo = (await call('POST', `/api/trips/${trip}/todos`, { label: `${tag}-TODO` })).body.todo.id;
  // The member's own AI key (secret: neither it nor how it ends may reach anyone else).
  const aiKey = `sk-ant-api03-${tag}-KEY-0123456789-${n}Qz`;
  assert.equal((await call('PUT', '/api/ai/settings', { apiKey: aiKey, model: `${tag}-MODEL` })).status, 200);
  const organizer = (await call('GET', `/api/trips/${trip}/organizer`)).body.organizer;
  const t = totalsOf(organizer);
  const derived = [t.total, t.paid, t.toPay, Math.abs(t.remaining!), ...Object.values(t.byCategory).filter((v) => v > 0)].map(String);
  return { user, trip, step, booking, expense, todo, secrets: [tag, 'XPF', 'stays.example.com', ...amounts, ...derived], aiKey, aiSecrets: [aiKey, `${n}Qz`, `${tag}-MODEL`] };
}

/** Every /api/ route the app answers, as `METHOD path`. */
function apiRoutes(app: Hono): { method: string; path: string }[] {
  const seen = new Map<string, { method: string; path: string }>();
  for (const x of app.routes) {
    if (!x.path.startsWith('/api/') || x.path.includes('*') || x.method === 'ALL') continue;
    seen.set(`${x.method} ${x.path}`, { method: x.method, path: x.path });
  }
  return [...seen.values()];
}

/** The path with the owner's ids put in; throws on any parameter it does not know, so a new one is taught here. */
function fill(path: string, s: Pick<Seeded, 'user' | 'trip' | 'step' | 'booking' | 'expense' | 'todo'>): string {
  const ids: Record<string, number> = { users: s.user, trips: s.trip, steps: s.step, bookings: s.booking, expenses: s.expense, todos: s.todo };
  const out = path.replace(/\/([a-z]+)\/:(\w+)/g, (whole, seg: string, param: string) => {
    if (param === 'id' && seg in ids) return `/${seg}/${ids[seg]}`;
    if (seg === 'photos' && param === 'photoId') return `/${seg}/some-photo`;
    if (seg === 'wishlist' && param === 'code') return `/${seg}/FR`;
    if (seg === 'regions' && param === 'code') return `/${seg}/FR`;
    if (seg === 'comments' && param === 'id') return `/${seg}/1`;
    return whole;
  });
  if (out.includes(':')) throw new Error(`privacy.test.ts: teach fill() the parameters of ${path}`);
  return out;
}

async function callAll(app: Hono, call: Client, owner: number, s: Seeded): Promise<string[]> {
  const answers: string[] = [];
  for (const { method, path } of apiRoutes(app)) {
    const url = fill(path, s);
    const targets = method === 'GET' ? [url, `${url}${url.includes('?') ? '&' : '?'}user=${owner}`] : [url];
    for (const u of targets) {
      const body = method === 'GET' || method === 'DELETE' ? undefined : { ids: [s.todo], title: 'x', label: 'x', amount: 1, notePrivate: 'x' };
      // Sign-out and password changes would end the session the rest of the pass needs; removing one's own AI key
      // would leave nothing to check the next calls against (it only ever touches the caller's own key).
      if (/^\/api\/auth\/(logout|password)$/.test(u) || (method === 'DELETE' && u === '/api/ai/settings')) continue;
      const a = await call(method, u, body);
      answers.push(`${method} ${u} -> ${a.status} ${a.text}`);
    }
  }
  return answers;
}

async function noLeak(app: Hono, clients: Record<number, Client>, used: { key: string; userPrompt: string }[]) {
  const camille = await seedMember(clients[1], 'Camille', '13');
  const bob = await seedMember(clients[2], 'Bob', '57');
  const organizerOf = async (userId: number, trip: number) => (await clients[userId]('GET', `/api/trips/${trip}/organizer`)).body;
  const wishesOf = async (userId: number) => (await clients[userId]('GET', '/api/wishlist')).body.wishes.filter((w: { code: string }) => w.code === 'JP');
  const aiOf = async (userId: number) => (await clients[userId]('GET', '/api/ai/settings')).body;
  const before = [await organizerOf(1, camille.trip), await organizerOf(2, bob.trip), await wishesOf(1), await wishesOf(2), await aiOf(1), await aiOf(2)];
  assert.equal(before[4].last4, '13Qz');
  assert.equal(before[2][0].note, 'Camille wants Kyoto');
  // Sanity: the owner does see the values the test looks for.
  assert.ok(camille.secrets.every((v) => JSON.stringify(before[0]).includes(v) || /^\d+$/.test(v)));
  for (const [viewer, owner, data] of [[2, 1, camille], [1, 2, bob], [3, 1, camille], [3, 2, bob]] as const) {
    const answers = await callAll(app, clients[viewer], owner, data);
    assert.ok(answers.length >= apiRoutes(app).length - 2);
    // Asking for ideas uses the viewer's own key, never the owner's (Alice has none).
    const prompt = `ideas asked by ${viewer}`;
    const ideas = await clients[viewer]('POST', '/api/ai/ideas', { prompt, excludeVisited: true });
    answers.push(`POST /api/ai/ideas -> ${ideas.status} ${ideas.text}`);
    assert.deepEqual(used.filter((u) => u.userPrompt === prompt).map((u) => u.key), viewer === 3 ? [] : [viewer === 1 ? camille.aiKey : bob.aiKey]);
    for (const answer of answers)
      for (const v of [...data.secrets, ...data.aiSecrets]) assert.equal(answer.includes(v), false, `member ${viewer} sees "${v}" in ${answer.slice(0, 300)}`);
  }
  assert.ok(used.every((u) => u.key !== camille.aiKey || u.userPrompt === 'ideas asked by 1'), 'Camille’s key served Camille only');
  assert.deepEqual([await organizerOf(1, camille.trip), await organizerOf(2, bob.trip), await wishesOf(1), await wishesOf(2), await aiOf(1), await aiOf(2)], before);
}

test('fill() puts the ids in and refuses a parameter it does not know', () => {
  const s = { user: 7, trip: 1, step: 2, booking: 3, expense: 4, todo: 5 };
  assert.equal(fill('/api/trips/:id/photos/:photoId', s), '/api/trips/1/photos/some-photo');
  assert.equal(fill('/api/users/:id/wishlist', s), '/api/users/7/wishlist');
  assert.equal(fill('/api/wishlist/:code', s), '/api/wishlist/FR');
  assert.equal(fill('/api/todos/:id', s), '/api/todos/5');
  for (const path of ['/api/wishes/:id', '/api/trips/:tripId', '/api/:kind', '/api/trips/:id/:what']) assert.throws(() => fill(path, s), /teach fill/, path);
});

test('the route list covers the organizer and the photo parameter is known', () => {
  const routes = apiRoutes(rig().app).map((x) => `${x.method} ${x.path}`);
  for (const want of ['GET /api/trips/:id/organizer', 'GET /api/trips', 'GET /api/members', 'GET /api/trips/:id/photos/:photoId', 'PATCH /api/bookings/:id', 'PUT /api/trips/:id/todos/order', 'GET /api/users/:id/wishlist', 'PUT /api/wishlist/:code', 'DELETE /api/wishlist/:code', 'GET /api/ai/settings', 'PUT /api/ai/settings', 'DELETE /api/ai/settings', 'POST /api/ai/ideas'])
    assert.ok(routes.includes(want), want);
});

test('oidc: no answer to another member contains a private value, and nothing of the owner changes', async () => {
  const { ai, used } = fakeAi();
  const r = rig({ ai });
  await noLeak(r.app, rigClients(r), used);
});

test('local accounts: the same, sign-in and account routes included', async () => {
  const db = openDb(':memory:');
  const local = createLocalAuth({ db });
  const { ai, used } = fakeAi();
  const app = createApp({ db, auth: local.resolver, members: local.members, local, authMode: 'local', ai });
  assert.ok(apiRoutes(app).some((x) => x.path === '/api/local/accounts'));
  await noLeak(app, await localClients(app), used);
});

test('the trip other members read carries no private field', async () => {
  const r = rig({ ai: fakeAi().ai });
  const clients = rigClients(r);
  await seedMember(clients[1], 'Camille', '13');
  const [trip] = (await clients[2]('GET', '/api/trips?user=1')).body.trips;
  assert.deepEqual(Object.keys(trip).sort(), ['albumUrl', 'companions', 'endDate', 'id', 'library', 'notePublic', 'startDate', 'state', 'steps', 'title', 'userId']);
  assert.deepEqual(Object.keys(trip.steps[0]).sort(), ['albumUrl', 'arriveDate', 'countryCode', 'favorite', 'id', 'lat', 'leaveDate', 'lng', 'name', 'note', 'route', 'transport', 'transportMinutes']);
});
