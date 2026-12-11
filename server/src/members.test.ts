import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rig } from './apptest.ts';

test('/api/members lists every member, sorted by name', async () => {
  const r = rig();
  const res = await r.get('/api/members');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, [
    { userId: 3, pseudo: 'Alice', avatarUrl: null },
    { userId: 2, pseudo: 'Bob', avatarUrl: null },
    { userId: 1, pseudo: 'Camille', avatarUrl: null },
  ]);
});

test('/api/members répond 503 quand le service d’identité est en panne', async () => {
  const r = rig();
  r.setMembers(null);
  assert.equal((await r.get('/api/members')).status, 503);
});

test('la page est servie sans cache, les fichiers hachés en cache long', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Globrr</title>');
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'export {}');
  writeFileSync(join(dir, 'sw.js'), '// sw');
  const r = rig({ staticDir: dir });
  assert.equal((await r.get('/')).headers.get('cache-control'), 'no-cache');
  assert.equal((await r.get('/membres/2')).headers.get('cache-control'), 'no-cache');
  assert.equal((await r.get('/assets/index-abc123.js')).headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal((await r.get('/sw.js')).headers.get('cache-control'), 'no-cache');
});

test('les fichiers de la PWA se lisent sans session, pas la page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{}');
  const r = rig({ staticDir: dir });
  r.setAuth({ status: 'signedOut' });
  assert.equal((await r.get('/manifest.webmanifest')).status, 200);
  assert.notEqual((await r.get('/')).status, 200);
});
