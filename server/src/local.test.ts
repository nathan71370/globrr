import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, type AppOptions } from './app.ts';
import { openDb } from './db.ts';
import { createLocalAuth, soloAuth } from './local.ts';

const T0 = Date.parse('2026-12-04T10:00:00Z');
const MIN = 60_000, DAY = 86_400_000;

/** Un navigateur de test : garde le cookie de session d'une requête à l'autre. */
function browser(app: ReturnType<typeof createApp>) {
  let cookie: string | null = null;
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) {
      const pair = set.split(';')[0]!;
      cookie = pair.endsWith('=') ? null : pair;
    }
    const text = await res.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* pas du JSON */ }
    return { status: res.status, body: parsed, setCookie: set };
  };
  return { get: (p: string) => call('GET', p), post: (p: string, b: unknown = {}) => call('POST', p, b) };
}

function setup(overrides: Partial<AppOptions> = {}) {
  const db = openDb(':memory:');
  let clock = T0;
  const now = () => clock;
  const local = createLocalAuth({ db, now });
  const app = createApp({ db, now, auth: local.resolver, members: local.members, local, authMode: 'local', ...overrides });
  return { db, app, advance: (ms: number) => { clock += ms; }, open: () => browser(app) };
}

/** Crée l'admin puis un membre invité ; rend leurs navigateurs. */
async function group(s: ReturnType<typeof setup>) {
  const admin = s.open();
  await admin.post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  const invite = (await admin.post('/api/auth/invites')).body.token as string;
  const friend = s.open();
  await friend.post('/api/auth/signup', { pseudo: 'Sacha', password: 'battery staple', invite });
  return { admin, friend };
}

test('base vide : l’état demande la création du premier compte, qui devient admin et reste connecté', async () => {
  const s = setup();
  const b = s.open();
  assert.deepEqual((await b.get('/api/auth/state')).body, { mode: 'local', setup: true });
  assert.equal((await b.get('/api/me')).status, 401);
  const res = await b.post('/api/auth/signup', { pseudo: ' Camille ', password: 'correct horse' });
  assert.equal(res.status, 200);
  assert.match(res.setCookie!, /^globrr_session=[\w-]{40,}; .*HttpOnly/);
  assert.match(res.setCookie!, /SameSite=Lax/);
  const me = await b.get('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.me.pseudo, 'Camille');
  assert.equal(me.body.me.isAdmin, true);
  assert.equal(me.body.authMode, 'local');
  assert.deepEqual((await b.get('/api/auth/state')).body, { mode: 'local', setup: false });
});

test('une fois le premier compte créé, on ne s’inscrit plus sans invitation', async () => {
  const s = setup();
  await s.open().post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  const res = await s.open().post('/api/auth/signup', { pseudo: 'Intrus', password: 'correct horse' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, 'invitation_requise');
});

test('une invitation ouvre un compte simple membre, une seule fois', async () => {
  const s = setup();
  const admin = s.open();
  await admin.post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  const invite = (await admin.post('/api/auth/invites')).body.token as string;
  assert.deepEqual((await s.open().get(`/api/auth/state?invite=${invite}`)).body, { mode: 'local', setup: false, invite: { valid: true, pseudo: null } });
  const friend = s.open();
  assert.equal((await friend.post('/api/auth/signup', { pseudo: 'Sacha', password: 'battery staple', invite })).status, 200);
  const me = (await friend.get('/api/me')).body.me;
  assert.equal(me.isAdmin, false);
  assert.equal(me.userId, 2);
  const again = await s.open().post('/api/auth/signup', { pseudo: 'Autre', password: 'battery staple', invite });
  assert.equal(again.status, 403);
  assert.deepEqual((await s.open().get(`/api/auth/state?invite=${invite}`)).body.invite, { valid: false, pseudo: null });
});

test('une invitation expire au bout de 7 jours', async () => {
  const s = setup();
  const admin = s.open();
  await admin.post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  const invite = (await admin.post('/api/auth/invites')).body.token as string;
  s.advance(7 * DAY + 1);
  assert.equal((await s.open().post('/api/auth/signup', { pseudo: 'Sacha', password: 'battery staple', invite })).status, 403);
});

test('seul un admin crée des invitations', async () => {
  const s = setup();
  const { friend } = await group(s);
  assert.equal((await friend.post('/api/auth/invites')).status, 403);
  assert.equal((await s.open().post('/api/auth/invites')).status, 401);
});

test('pseudo et mot de passe sont contrôlés à l’inscription', async () => {
  const s = setup();
  const b = s.open();
  assert.equal((await b.post('/api/auth/signup', { pseudo: 'C', password: 'correct horse' })).body.error, 'pseudo_invalide');
  assert.equal((await b.post('/api/auth/signup', { pseudo: 'Camille', password: 'court' })).body.error, 'mot_de_passe_court');
  const { admin } = await group(s);
  const invite = (await admin.post('/api/auth/invites')).body.token as string;
  const dup = await s.open().post('/api/auth/signup', { pseudo: 'camille', password: 'battery staple', invite });
  assert.equal(dup.status, 409);
  // l'invitation n'est pas consommée par un essai raté
  assert.equal((await s.open().post('/api/auth/signup', { pseudo: 'Alex', password: 'battery staple', invite })).status, 200);
});

test('connexion : bon mot de passe accepté sans regarder la casse du pseudo, mauvais refusé, déconnexion effective', async () => {
  const s = setup();
  await group(s);
  const b = s.open();
  const bad = await b.post('/api/auth/login', { pseudo: 'Sacha', password: 'mauvais mot' });
  assert.equal(bad.status, 401);
  assert.equal((await b.post('/api/auth/login', { pseudo: 'Inconnu', password: 'mauvais mot' })).body.error, bad.body.error);
  assert.equal((await b.post('/api/auth/login', { pseudo: 'sacha', password: 'battery staple' })).status, 200);
  assert.equal((await b.get('/api/me')).body.me.pseudo, 'Sacha');
  assert.equal((await b.post('/api/auth/logout')).status, 200);
  assert.equal((await b.get('/api/me')).status, 401);
});

test('5 échecs de suite bloquent le pseudo 15 minutes, même avec le bon mot de passe', async () => {
  const s = setup();
  await group(s);
  const b = s.open();
  for (let i = 0; i < 5; i++) assert.equal((await b.post('/api/auth/login', { pseudo: 'Sacha', password: 'mauvais mot' })).status, 401);
  assert.equal((await b.post('/api/auth/login', { pseudo: 'Sacha', password: 'battery staple' })).status, 429);
  s.advance(15 * MIN + 1);
  assert.equal((await b.post('/api/auth/login', { pseudo: 'Sacha', password: 'battery staple' })).status, 200);
});

test('la session s’éteint au bout de 60 jours', async () => {
  const s = setup();
  const { friend } = await group(s);
  s.advance(59 * DAY);
  assert.equal((await friend.get('/api/me')).status, 200);
  s.advance(2 * DAY);
  assert.equal((await friend.get('/api/me')).status, 401);
});

test('mot de passe oublié : le lien de l’admin fixe un nouveau mot de passe et ferme les anciennes sessions', async () => {
  const s = setup();
  const { admin, friend } = await group(s);
  const reset = (await admin.post('/api/auth/invites', { userId: 2 })).body.token as string;
  assert.deepEqual((await s.open().get(`/api/auth/state?invite=${reset}`)).body.invite, { valid: true, pseudo: 'Sacha' });
  const b = s.open();
  assert.equal((await b.post('/api/auth/signup', { password: 'nouveau secret', invite: reset })).status, 200);
  assert.equal((await b.get('/api/me')).body.me.userId, 2);
  assert.equal((await friend.get('/api/me')).status, 401);
  assert.equal((await s.open().post('/api/auth/login', { pseudo: 'Sacha', password: 'battery staple' })).status, 401);
  assert.equal((await s.open().post('/api/auth/login', { pseudo: 'Sacha', password: 'nouveau secret' })).status, 200);
  assert.equal((await admin.post('/api/auth/invites', { userId: 99 })).status, 404);
});

test('changer son mot de passe demande l’actuel et ferme les autres sessions', async () => {
  const s = setup();
  const { friend } = await group(s);
  const other = s.open();
  await other.post('/api/auth/login', { pseudo: 'Sacha', password: 'battery staple' });
  assert.equal((await friend.post('/api/auth/password', { current: 'faux', next: 'nouveau secret' })).status, 403);
  assert.equal((await friend.post('/api/auth/password', { current: 'battery staple', next: 'court' })).status, 400);
  assert.equal((await friend.post('/api/auth/password', { current: 'battery staple', next: 'nouveau secret' })).status, 200);
  assert.equal((await friend.get('/api/me')).status, 200);
  assert.equal((await other.get('/api/me')).status, 401);
});

test('rien de secret n’est gardé en clair dans la base', async () => {
  const s = setup();
  const admin = s.open();
  const signup = await admin.post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  const session = signup.setCookie!.split(';')[0]!.split('=')[1]!;
  const invite = (await admin.post('/api/auth/invites')).body.token as string;
  const dump = JSON.stringify(['users', 'sessions', 'invites'].map((t) => s.db.prepare(`SELECT * FROM ${t}`).all()));
  for (const secret of ['correct horse', session, invite]) assert.ok(!dump.includes(secret), `${secret} en clair`);
});

test('les membres sont tous les comptes', async () => {
  const s = setup();
  const { admin } = await group(s);
  // Members without a trip are hidden, except oneself.
  s.db.prepare("INSERT INTO trips (user_id, title, created_at, updated_at) VALUES (2, 'T', 0, 0)").run();
  const { members } = (await admin.get('/api/members')).body;
  assert.deepEqual(members.map((m: any) => [m.userId, m.pseudo]), [[1, 'Camille'], [2, 'Sacha']]);
});

test('en mode local la page se charge sans session, l’API non', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-local-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Globrr</title>');
  const s = setup({ staticDir: dir });
  const b = s.open();
  assert.equal((await b.get('/')).status, 200);
  const api = await b.get('/api/members');
  assert.equal(api.status, 401);
  assert.equal(api.body.loginUrl, null);
});

test('le cookie est marqué Secure quand le site est servi en https', async () => {
  const s = setup({ publicOrigin: 'https://globe.example.com' });
  const res = await s.open().post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' });
  assert.match(res.setCookie!, /Secure/);
});

test('mode sans compte : un seul utilisateur, admin, toujours connecté', async () => {
  const db = openDb(':memory:');
  const solo = soloAuth('Moi');
  const app = createApp({ db, auth: solo.resolver, members: solo.members, authMode: 'none' });
  const b = browser(app);
  const { me, authMode } = (await b.get('/api/me')).body;
  assert.deepEqual([me.userId, me.pseudo, me.isAdmin, authMode], [1, 'Moi', true, 'none']);
  assert.deepEqual((await b.get('/api/members')).body.members.map((m: any) => m.pseudo), ['Moi']);
  assert.deepEqual((await b.get('/api/auth/state')).body, { mode: 'none' });
  assert.equal((await b.post('/api/auth/signup', { pseudo: 'Camille', password: 'correct horse' })).status, 404);
});

test('the admin lists every local account, even without a trip; a member cannot', async () => {
  const s = setup();
  const { admin, friend } = await group(s);
  assert.deepEqual((await admin.get('/api/local/accounts')).body, { accounts: [{ userId: 1, pseudo: 'Camille' }, { userId: 2, pseudo: 'Sacha' }] });
  assert.equal((await friend.get('/api/local/accounts')).status, 403);
});
