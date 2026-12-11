import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rig } from './apptest.ts';
import { openDb } from './db.ts';
import { createApp } from './app.ts';
import { createLocalAuth } from './local.ts';

const json = { 'content-type': 'application/json' };

test('writes to the API must be JSON: 415 otherwise, reads and bodyless deletes are exempt', async () => {
  const r = rig();
  for (const method of ['POST', 'PUT', 'PATCH']) {
    for (const headers of [{}, { 'content-type': 'text/plain' }, { 'content-type': 'application/x-www-form-urlencoded' }]) {
      const res = await r.app.request('/api/trips', { method, headers, body: 'title=x' });
      assert.equal(res.status, 415, `${method} ${JSON.stringify(headers)}`);
    }
  }
  assert.equal((await r.app.request('/api/trips', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"title":"A"}' })).status, 201);
  assert.equal((await r.app.request('/api/trips/1', { method: 'DELETE' })).status, 200);
  assert.equal((await r.get('/api/trips')).status, 200);
});

test('local sign-up and sign-in still work with JSON', async () => {
  const db = openDb(':memory:');
  const local = createLocalAuth({ db });
  const app = createApp({ db, authMode: 'local', local, auth: local.resolver, members: local.members });
  const up = await app.request('/api/auth/signup', { method: 'POST', headers: json, body: JSON.stringify({ pseudo: 'camille', password: 'a-long-password' }) });
  assert.equal(up.status, 200);
  const inn = await app.request('/api/auth/login', { method: 'POST', headers: json, body: JSON.stringify({ pseudo: 'camille', password: 'a-long-password' }) });
  assert.equal(inn.status, 200);
  const bad = await app.request('/api/auth/login', { method: 'POST', body: '{}' });
  assert.equal(bad.status, 415);
});

test('a body over 64 KB is refused with 413', async () => {
  const r = rig();
  const res = await r.app.request('/api/trips', { method: 'POST', headers: json, body: JSON.stringify({ title: 'x', notePublic: 'y'.repeat(70_000) }) });
  assert.equal(res.status, 413);
  const ok = await r.app.request('/api/trips', { method: 'POST', headers: json, body: JSON.stringify({ title: 'x', notePublic: 'y'.repeat(5_000) }) });
  assert.equal(ok.status, 201);
});

test('the API answers compressed when asked, and the page too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-static-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Globrr</title>' + '<p>x</p>'.repeat(500));
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'export const a = 1;\n'.repeat(500));
  writeFileSync(join(dir, 'sw.js'), '// sw\n'.repeat(500));
  const r = rig({ staticDir: dir });
  const plain = await r.app.request('/api/countries.geojson');
  const raw = Buffer.from(await plain.arrayBuffer());
  assert.equal(plain.headers.get('content-encoding'), null);
  const gz = await r.app.request('/api/countries.geojson', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  assert.equal(gz.headers.get('cache-control'), 'private, max-age=604800');
  const packed = Buffer.from(await gz.arrayBuffer());
  assert.ok(packed.length < raw.length / 2);
  assert.deepEqual(gunzipSync(packed), raw);
  for (const [path, cache] of [['/assets/index-abc123.js', 'public, max-age=31536000, immutable'], ['/sw.js', 'no-cache'], ['/', 'no-cache']]) {
    const res = await r.app.request(path, { headers: { 'accept-encoding': 'gzip' } });
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('content-encoding'), 'gzip', path);
    assert.equal(res.headers.get('cache-control'), cache, path);
    assert.ok(gunzipSync(Buffer.from(await res.arrayBuffer())).length > 1000, path);
  }
  assert.equal((await r.app.request('/api/health', { headers: { 'accept-encoding': 'gzip' } })).status, 200);
});

test('pages cannot be framed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'globrr-static-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Globrr</title>');
  const r = rig({ staticDir: dir });
  for (const path of ['/', '/membres/2']) {
    const res = await r.get(path);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'none'", path);
  }
});
