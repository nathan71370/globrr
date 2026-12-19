import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { OidcAuth, SessionCheck, User } from 'oidc-app-auth';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { createOidcIdentities, FIRST_ALLOCATED_ID, oidcMembers, oidcResolver } from './oidc.ts';

const ISSUER = 'https://id.example';
const T0 = Date.parse('2026-12-10T10:00:00Z');

function setup(issuer = ISSUER) {
  const db = openDb(':memory:');
  return { db, ids: createOidcIdentities({ db, issuer, now: () => T0 }) };
}
const person = (sub: string, name = `name-${sub}`, picture?: string) => ({ sub, name, picture });
/** Data keyed by a member id: a trip. */
const data = (db: ReturnType<typeof openDb>, userId: number) => {
  db.prepare("INSERT INTO trips (user_id, title, created_at, updated_at) VALUES (?, 'T', 0, 0)").run(userId);
};

test('a numeric sub keeps its number as local id, with or without existing data', () => {
  const { db, ids } = setup();
  data(db, 7);
  assert.equal(ids.resolve(person('7')).userId, 7);
  assert.equal(ids.resolve(person('42')).userId, 42);
});

test('the same (issuer, sub) always gets the same id', () => {
  const { db, ids } = setup();
  const first = ids.resolve(person('abc-def')).userId;
  ids.resolve(person('other'));
  assert.equal(ids.resolve(person('abc-def')).userId, first);
  // …and across a restart: the mapping lives in the database.
  assert.equal(createOidcIdentities({ db, issuer: ISSUER }).resolve(person('abc-def')).userId, first);
  assert.equal(ids.resolve(person('7')).userId, 7);
  assert.equal(ids.resolve(person('7')).userId, 7);
});

test('two different non-numeric subs get different ids, from a range no numeric sub maps to', () => {
  const { ids } = setup();
  const a = ids.resolve(person('auth0|abc')).userId;
  const b = ids.resolve(person('3f2a-uuid')).userId;
  assert.notEqual(a, b);
  assert.ok(a >= FIRST_ALLOCATED_ID && b >= FIRST_ALLOCATED_ID);
  assert.ok(Number.isSafeInteger(a) && Number.isSafeInteger(b));
});

test('a non-numeric sub never receives an id already used by data, in any table', () => {
  const { db, ids } = setup();
  data(db, 1);
  data(db, FIRST_ALLOCATED_ID);
  data(db, FIRST_ALLOCATED_ID + 4);
  // Other tables and other id columns count too.
  db.exec('CREATE TABLE shares (id INTEGER PRIMARY KEY, created_by INTEGER NOT NULL); CREATE TABLE tokens (user_id INTEGER PRIMARY KEY)');
  db.prepare('INSERT INTO shares (created_by) VALUES (?)').run(FIRST_ALLOCATED_ID + 9);
  db.prepare('INSERT INTO tokens (user_id) VALUES (?)').run(FIRST_ALLOCATED_ID + 6);
  const a = ids.resolve(person('alice@idp')).userId;
  assert.equal(a, FIRST_ALLOCATED_ID + 10);
  assert.equal(ids.resolve(person('bob@idp')).userId, FIRST_ALLOCATED_ID + 11);
});

test('a numeric sub signing in later never lands on an allocated id', () => {
  const { ids } = setup();
  const a = ids.resolve(person('first-non-numeric')).userId;
  // Even the sub that spells the allocated id itself gets another one.
  const b = ids.resolve(person(String(a))).userId;
  assert.notEqual(b, a);
  assert.ok(b >= FIRST_ALLOCATED_ID);
  assert.equal(ids.resolve(person('1')).userId, 1);
});

test('only a canonical positive integer below the allocated range maps to itself', () => {
  const { ids } = setup();
  const seen = new Set<number>();
  for (const sub of ['0', '007', '-3', '1.0', '1e3', ' 5', '5 ', '１２', '0x10', String(FIRST_ALLOCATED_ID), '104205981371248539213', '99999999999999999999999']) {
    const id = ids.resolve(person(sub)).userId;
    assert.ok(id >= FIRST_ALLOCATED_ID, `sub "${sub}" got ${id}`);
    assert.ok(Number.isSafeInteger(id));
    assert.ok(!seen.has(id), `sub "${sub}" shares id ${id}`);
    seen.add(id);
  }
  assert.equal(ids.resolve(person(String(FIRST_ALLOCATED_ID - 1))).userId, FIRST_ALLOCATED_ID - 1);
});

test('the same sub under another issuer is another person', () => {
  const db = openDb(':memory:');
  const a = createOidcIdentities({ db, issuer: 'https://a.example' });
  const b = createOidcIdentities({ db, issuer: 'https://b.example' });
  assert.equal(a.resolve(person('5')).userId, 5);
  const other = b.resolve(person('5')).userId;
  assert.notEqual(other, 5);
  assert.ok(other >= FIRST_ALLOCATED_ID);
  assert.equal(b.resolve(person('5')).userId, other);
  assert.notEqual(a.resolve(person('uuid-1')).userId, b.resolve(person('uuid-1')).userId);
  assert.equal(a.resolve(person('5')).userId, 5);
});

test('name and picture follow the provider at each sign-in; only http(s) pictures are kept', () => {
  const { ids } = setup();
  assert.deepEqual(ids.resolve(person('1', 'Camille', 'https://cdn.example/c.png')), { userId: 1, pseudo: 'Camille', avatarUrl: 'https://cdn.example/c.png' });
  assert.deepEqual(ids.resolve(person('1', 'Cam', 'https://cdn.example/c2.png')), { userId: 1, pseudo: 'Cam', avatarUrl: 'https://cdn.example/c2.png' });
  assert.equal(ids.resolve(person('1', 'Cam')).avatarUrl, null);
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '/relative.png', 'not a url']) assert.equal(ids.resolve(person('1', 'Cam', bad)).avatarUrl, null, bad);
  assert.deepEqual(ids.members(), [{ userId: 1, pseudo: 'Cam', avatarUrl: null }]);
});

test('members are the people who signed in through this issuer', () => {
  const db = openDb(':memory:');
  const a = createOidcIdentities({ db, issuer: 'https://a.example' });
  const b = createOidcIdentities({ db, issuer: 'https://b.example' });
  a.resolve(person('2', 'Bob', 'https://cdn.example/b.png'));
  const alice = a.resolve(person('uuid-alice', 'Alice')).userId;
  b.resolve(person('9', 'Elsewhere'));
  assert.deepEqual(a.members().sort((x, y) => x.userId - y.userId), [
    { userId: 2, pseudo: 'Bob', avatarUrl: 'https://cdn.example/b.png' },
    { userId: alice, pseudo: 'Alice', avatarUrl: null },
  ]);
});

// ---- resolver and application, against a fake of the package ----

function fakeAuth(check: () => SessionCheck): OidcAuth {
  return {
    config: { issuer: ISSUER } as OidcAuth['config'],
    check: async () => check(),
    handle: async (request) => (new URL(request.url).pathname === '/auth/login' ? new Response(null, { status: 302, headers: { location: 'https://id.example/authorize' } }) : null),
    loginPath: () => '/auth/login',
    accountPath: () => '/auth/account',
    endSessionCookies: () => [],
  };
}
const user = (over: Partial<User> = {}): User => ({ sub: '1', name: 'Camille', groups: [], isAdmin: false, ...over });

function mount(check: () => SessionCheck, opts: { devUser?: string; devMembers?: string; nodeEnv?: string } = {}) {
  const { db, ids } = setup();
  const auth = fakeAuth(check);
  const app = createApp({
    db,
    authMode: 'oidc',
    auth: oidcResolver({ auth, identities: ids, devUser: opts.devUser, nodeEnv: opts.nodeEnv ?? 'production' }),
    members: oidcMembers({ identities: ids, devMembers: opts.devMembers, nodeEnv: opts.nodeEnv ?? 'production' }),
    authRoutes: (request) => auth.handle(request),
    logoutHref: '/auth/logout',
    accountHref: auth.accountPath(),
  });
  return { db, ids, app };
}

test('oidc: the signed-in person is known by a local id, with picture and admin flag from the provider', async () => {
  const { app } = mount(() => ({ status: 'ok', user: user({ sub: 'uuid-cam', picture: 'https://cdn.example/c.png', groups: ['admin'], isAdmin: true }), setCookies: ['app_session=renewed; Path=/; HttpOnly'] }));
  const res = await app.request('/api/me');
  assert.equal(res.status, 200);
  // A renewed session travels back with the answer.
  assert.match(res.headers.get('set-cookie') ?? '', /app_session=renewed/);
  const { me, authMode, logoutHref, accountHref } = await res.json();
  // The provider's account page is reached through the package's own route.
  assert.equal(accountHref, '/auth/account');
  assert.equal(me.userId, FIRST_ALLOCATED_ID);
  assert.deepEqual([me.pseudo, me.isAdmin, me.avatarUrl, logoutHref, authMode], ['Camille', true, 'https://cdn.example/c.png', '/auth/logout', 'oidc']);
  const members = await (await app.request('/api/members')).json();
  assert.deepEqual(members, { members: [{ userId: FIRST_ALLOCATED_ID, pseudo: 'Camille', avatarUrl: 'https://cdn.example/c.png', stats: { trips: 0, countries: [], km: 0 }, planned: 0 }] });
});

test('oidc: a member with a numeric sub keeps that number, and every signed-in member is listed', async () => {
  let current = user({ sub: '2', name: 'Bob' });
  const { db, app } = mount(() => ({ status: 'ok', user: current, setCookies: [] }));
  data(db, 2);
  assert.equal((await (await app.request('/api/me')).json()).me.userId, 2);
  current = user({ sub: 'someone-else', name: 'Zoé' });
  assert.equal((await (await app.request('/api/me')).json()).me.userId, FIRST_ALLOCATED_ID);
  // Both have signed in: each sees the other.
  // The viewer comes first.
  assert.deepEqual((await (await app.request('/api/members')).json()).members.map((x: { userId: number }) => x.userId), [FIRST_ALLOCATED_ID, 2]);
});

test('oidc: without a session, pages go to the sign-in and the API answers 401 with a same-origin address', async () => {
  const { app } = mount(() => ({ status: 'signedOut', setCookies: ['app_session=; Path=/; Max-Age=0'] }));
  const page = await app.request('/membres/2?tab=stats');
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/auth/login?next=%2Fmembres%2F2%3Ftab%3Dstats');
  assert.match(page.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.equal((await app.request('/')).headers.get('location'), '/auth/login');
  const api = await app.request('/api/members');
  assert.equal(api.status, 401);
  assert.equal((await api.json()).loginUrl, '/auth/login');
  const post = await app.request('/somewhere', { method: 'POST' });
  assert.equal(post.status, 401);
  assert.equal((await app.request('/api/health')).status, 200);
  assert.deepEqual(await (await app.request('/api/auth/state')).json(), { mode: 'oidc' });
});

test('oidc: the sign-in routes are served before the guard', async () => {
  const { app } = mount(() => ({ status: 'signedOut', setCookies: [] }));
  const res = await app.request('/auth/login');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://id.example/authorize');
});

test('oidc: provider unreachable answers 503, and signs nobody out', async () => {
  const { app } = mount(() => ({ status: 'unavailable', setCookies: [] }));
  assert.equal((await app.request('/')).status, 503);
  const api = await app.request('/api/me');
  assert.equal(api.status, 503);
  assert.equal(api.headers.get('set-cookie'), null);
});

test('oidc: DEV_USER and DEV_MEMBERS stand in for the provider outside production only', async () => {
  const boom = () => { throw new Error('the provider must not be asked'); };
  const dev = mount(boom, { devUser: '1:Camille:admin', devMembers: '1:Camille,2:Bob', nodeEnv: 'development' });
  const { me } = await (await dev.app.request('/api/me')).json();
  assert.deepEqual([me.userId, me.pseudo, me.isAdmin], [1, 'Camille', true]);
  const listed = async () => (await (await dev.app.request('/api/members')).json()).members.map((m: { pseudo: string }) => m.pseudo);
  // Members without a trip stay hidden, so the DEV_MEMBERS list shows only once Bob has one.
  assert.deepEqual(await listed(), ['Camille']);
  const t = Date.now();
  dev.db.prepare('INSERT INTO trips (user_id, title, created_at, updated_at) VALUES (2, ?, ?, ?)').run('Someday', t, t);
  assert.deepEqual(await listed(), ['Camille', 'Bob']);
  const prod = mount(() => ({ status: 'signedOut', setCookies: [] }), { devUser: '1:Camille:admin', devMembers: '1:Camille,2:Bob', nodeEnv: 'production' });
  assert.equal((await prod.app.request('/api/me')).status, 401);
});
