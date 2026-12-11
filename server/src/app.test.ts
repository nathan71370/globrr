import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';

test('health answers without a session', async () => {
  const r = rig();
  r.setAuth({ status: 'signedOut' });
  const res = await r.get('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
});

test('/api/me requires a session', async () => {
  const r = rig();
  r.setAuth({ status: 'signedOut' });
  assert.equal((await r.get('/api/me')).status, 401);
});

test('/api/me describes the member', async () => {
  const r = rig();
  const res = await r.get('/api/me');
  assert.equal(res.status, 200);
  assert.equal(res.body.me.userId, 1);
  assert.equal(res.body.me.pseudo, 'Camille');
});

test('config gives the default tiles address', async () => {
  const r = rig();
  assert.deepEqual((await r.get('/api/config')).body, { tilesUrl: 'https://tiles.openfreemap.org/planet', glyphsUrl: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf' });
});
test('config gives the tiles address it was started with', async () => {
  const r = rig({ tilesUrl: 'https://tiles.example/planet', glyphsUrl: 'https://tiles.example/fonts/{fontstack}/{range}.pbf' });
  assert.deepEqual((await r.get('/api/config')).body, { tilesUrl: 'https://tiles.example/planet', glyphsUrl: 'https://tiles.example/fonts/{fontstack}/{range}.pbf' });
});
test('no game route survived the copy', async () => {
  const r = rig();
  for (const p of ['/api/library', '/api/games/search?q=a', '/mcp']) assert.equal((await r.get(p)).status, 404);
});
