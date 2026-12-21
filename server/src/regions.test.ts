import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionCount, regionsGeojson } from './regions.ts';
import { rig } from './apptest.ts';

test('dataset: the regions people count in', () => {
  assert.equal(regionCount('FR'), 18);   // 13 in mainland France and Corsica, 5 overseas
  assert.equal(regionCount('US'), 51);   // the states and the District of Columbia
  assert.equal(regionCount('CA'), 13);
  assert.equal(regionCount('IT'), 20);
  assert.equal(regionCount('GB'), 4);
  assert.equal(regionCount('fr'), 18);
  assert.equal(regionCount('MC'), 0);    // one piece: nothing to count
  assert.equal(regionCount('ZZ'), 0);
});

test('every region has an id of its country and a name', () => {
  const fc = JSON.parse(regionsGeojson('FR')) as { features: { properties: { id: string; country: string; name: string }; geometry: { type: string } }[] };
  assert.equal(fc.features.length, 18);
  assert.equal(new Set(fc.features.map((f) => f.properties.id)).size, 18);
  for (const f of fc.features) {
    assert.equal(f.properties.country, 'FR');
    assert.ok(f.properties.id.startsWith('FR:'));
    assert.ok(f.properties.name);
    assert.match(f.geometry.type, /^(Multi)?Polygon$/);
  }
  assert.ok(fc.features.some((f) => f.properties.name === 'Bretagne'));
});

test('GET /api/regions/:code', async () => {
  const r = rig();
  const res = await r.get('/api/regions/US');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, max-age=604800');
  assert.equal(res.body.features.length, 51);
  const none = await r.get('/api/regions/ZZ');
  assert.equal(none.status, 200);
  assert.deepEqual(none.body, { type: 'FeatureCollection', features: [] });
  assert.equal((await r.get('/api/regions/nope')).status, 404);
  r.setAuth({ status: 'signedOut' });
  assert.notEqual((await r.get('/api/regions/US')).status, 200);
});
