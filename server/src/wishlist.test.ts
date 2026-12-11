import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { rig } from './apptest.ts';
import { openDb } from './db.ts';
import { createLocalAuth } from './local.ts';

test('a wishlist starts empty; PUT adds, with or without a note, in the order added', async () => {
  const r = rig();
  assert.deepEqual((await r.get('/api/wishlist')).body, { wishes: [] });
  const a = await r.put('/api/wishlist/JP', { note: 'cherry blossoms' });
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.wish, { code: 'JP', note: 'cherry blossoms', createdAt: r.now() });
  r.advance(1000);
  await r.put('/api/wishlist/pe', {});
  const { wishes } = (await r.get('/api/wishlist')).body;
  assert.deepEqual(wishes.map((w: any) => [w.code, w.note]), [['JP', 'cherry blossoms'], ['PE', '']]);
});

test('PUT again changes the note only when one is sent, and keeps the date', async () => {
  const r = rig();
  await r.put('/api/wishlist/JP', { note: 'spring' });
  const at = r.now();
  r.advance(5000);
  assert.deepEqual((await r.put('/api/wishlist/JP', {})).body.wish, { code: 'JP', note: 'spring', createdAt: at });
  assert.deepEqual((await r.put('/api/wishlist/JP', { note: '  autumn  ' })).body.wish, { code: 'JP', note: 'autumn', createdAt: at });
  assert.equal((await r.put('/api/wishlist/JP', { note: '' })).body.wish.note, '');
  assert.equal((await r.get('/api/wishlist')).body.wishes.length, 1);
});

test('PUT refuses an unknown code and a note over 200 characters', async () => {
  const r = rig();
  for (const code of ['ZZ', 'FRA', '12', 'x']) assert.equal((await r.put(`/api/wishlist/${code}`, {})).status, 400, code);
  assert.equal((await r.put('/api/wishlist/JP', { note: 'a'.repeat(201) })).status, 400);
  assert.equal((await r.put('/api/wishlist/JP', { note: 42 })).status, 400);
  assert.equal((await r.put('/api/wishlist/JP', { note: 'a'.repeat(200) })).status, 200);
  r.as(1);
  const en = await r.app.request('/api/wishlist/ZZ', { method: 'PUT', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: '{}' });
  assert.match((await en.json()).message, /country/i);
  // a note that is not text says so, not that it is too long
  const odd = await r.app.request('/api/wishlist/JP', { method: 'PUT', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: '{"note":42}' });
  assert.equal(odd.status, 400);
  const msg = (await odd.json()).message;
  assert.match(msg, /note/i);
  assert.doesNotMatch(msg, /too long/i);
});

test('any listed entity can be wished, not only sovereign states', async () => {
  const r = rig();
  for (const code of ['GL', 'HK', 'VA']) assert.equal((await r.put(`/api/wishlist/${code}`, {})).status, 200, code);
});

test('DELETE removes a wish; removing one that is not there is fine', async () => {
  const r = rig();
  await r.put('/api/wishlist/JP', {});
  await r.put('/api/wishlist/PE', {});
  assert.deepEqual((await r.del('/api/wishlist/JP')).body, { ok: true });
  assert.deepEqual((await r.get('/api/wishlist')).body.wishes.map((w: any) => w.code), ['PE']);
  assert.equal((await r.del('/api/wishlist/JP')).status, 200);
  assert.equal((await r.del('/api/wishlist/ZZ')).status, 400);
});

test('other members read a wishlist, never change it', async () => {
  const r = rig();
  await r.put('/api/wishlist/JP', { note: 'spring' });
  r.as(2, 'Bob');
  assert.deepEqual((await r.get('/api/users/1/wishlist')).body.wishes.map((w: any) => [w.code, w.note]), [['JP', 'spring']]);
  // Bob's own writes land in Bob's list
  await r.put('/api/wishlist/JP', { note: 'mine' });
  await r.del('/api/wishlist/JP');
  assert.deepEqual((await r.get('/api/wishlist')).body.wishes, []);
  r.as(1, 'Camille');
  assert.deepEqual((await r.get('/api/wishlist')).body.wishes.map((w: any) => [w.code, w.note]), [['JP', 'spring']]);
  assert.equal((await r.get('/api/users/1/wishlist')).status, 200);
});

test('a member without a trip can still be read by id, but not someone outside the app', async () => {
  const r = rig();
  r.as(3, 'Alice');
  await r.put('/api/wishlist/IS', {});
  r.as(1);
  assert.deepEqual((await r.get('/api/users/3/wishlist')).body.wishes.map((w: any) => w.code), ['IS']);
  // the members list still hides her (no trip)
  assert.deepEqual((await r.get('/api/members')).body.members.map((m: any) => m.pseudo), ['Camille']);
  for (const id of ['9', 'abc', '-1']) assert.equal((await r.get(`/api/users/${id}/wishlist`)).status, 404, id);
  r.setMembers(null);
  assert.equal((await r.get('/api/users/3/wishlist')).status, 404);
  assert.equal((await r.get('/api/users/1/wishlist')).status, 200);
});

test('signed out: nothing', async () => {
  const r = rig();
  r.setAuth({ status: 'signedOut' });
  assert.notEqual((await r.get('/api/wishlist')).status, 200);
  assert.notEqual((await r.put('/api/wishlist/JP', {})).status, 200);
});

test('GET /api/countries: names, continent, sovereignty, a point and a box for each', async () => {
  const r = rig();
  const res = await r.get('/api/countries');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, max-age=604800');
  const fr = res.body.countries.find((c: any) => c.code === 'FR');
  assert.deepEqual(Object.keys(fr).sort(), ['box', 'code', 'continent', 'nameEn', 'nameFr', 'point', 'sovereign']);
  assert.equal(res.body.countries.filter((c: any) => c.sovereign).length, 197);
});

test('an existing database gains the wishlist table in place', () => {
  const path = `/tmp/globrr-wish-${process.pid}-${Date.now()}.db`;
  const old = new DatabaseSync(path);
  old.exec('CREATE TABLE trips (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, start_date TEXT, end_date TEXT, note_public TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)');
  old.close();
  const db = openDb(path);
  db.prepare('INSERT INTO wishlist (user_id, country_code, note, created_at) VALUES (1, ?, ?, 0)').run('JP', '');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM wishlist').get() as { n: number }).n, 1);
  db.close();
});

test('deleting a local account takes its wishlist with it', () => {
  const db = openDb(':memory:');
  createLocalAuth({ db });
  db.prepare("INSERT INTO users (id, pseudo, password_hash, is_admin, created_at) VALUES (1, 'A', 'x', 0, 0), (2, 'B', 'x', 0, 0)").run();
  const add = db.prepare('INSERT INTO wishlist (user_id, country_code, note, created_at) VALUES (?, ?, \'\', 0)');
  add.run(1, 'JP');
  add.run(2, 'PE');
  db.prepare('DELETE FROM users WHERE id = 1').run();
  assert.deepEqual(db.prepare('SELECT user_id, country_code FROM wishlist').all().map((x: any) => [x.user_id, x.country_code]), [[2, 'PE']]);
});
