import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';

test('create, list, state and order', async () => {
  const r = rig();
  await r.post('/api/trips', { title: 'Someday' });
  await r.post('/api/trips', { title: 'Japan', startDate: '2025-04-02', endDate: '2025-04-18' });
  await r.post('/api/trips', { title: 'Peru', startDate: '2027-03-01', endDate: '2027-03-15' });
  const { trips } = (await r.get('/api/trips')).body;
  assert.deepEqual(trips.map((t: any) => [t.title, t.state]), [['Peru', 'planned'], ['Japan', 'done'], ['Someday', 'planned']]);
});
test('steps: country from the point, reorder, move', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, countryCode: 'ZZ' });
  const t = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip;
  assert.deepEqual(t.steps.map((s: any) => [s.name, s.countryCode]), [['Tokyo', 'JP'], ['Kyoto', 'JP']]);
  const [a, b] = t.steps.map((s: any) => s.id);
  assert.deepEqual((await r.put(`/api/trips/${id}/steps/order`, { ids: [b, a] })).body.trip.steps.map((s: any) => s.name), ['Kyoto', 'Tokyo']);
  assert.equal((await r.put(`/api/trips/${id}/steps/order`, { ids: [b] })).status, 400);
  assert.equal((await r.patch(`/api/steps/${a}`, { lat: 48.85, lng: 2.35 })).body.trip.steps[1].countryCode, 'FR');
  assert.equal((await r.patch(`/api/steps/${a}`, { lat: 0, lng: -30 })).body.trip.steps[1].countryCode, null);
});
test('validation', async () => {
  const r = rig();
  for (const bad of [{}, { title: '  ' }, { title: 'x'.repeat(121) }, { title: 'A', startDate: '2026-02-30' }, { title: 'A', startDate: '2026-05-02', endDate: '2026-05-01' }])
    assert.equal((await r.post('/api/trips', bad)).status, 400);
  const id = (await r.post('/api/trips', { title: 'A', endDate: '2026-01-01' })).body.trip.id;   // an end alone is accepted
  for (const bad of [{ name: 'X', lat: 91, lng: 0 }, { name: 'X', lat: 0, lng: 181 }, { name: 'X', lat: 'a', lng: 0 }, { lat: 0, lng: 0 }])
    assert.equal((await r.post(`/api/trips/${id}/steps`, bad)).status, 400);
});
test('others read, never write', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  const step = (await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 })).body.trip.steps[0].id;
  r.as(2, 'Bob');
  assert.equal((await r.get('/api/trips?user=1')).body.trips.length, 1);
  assert.equal((await r.get('/api/trips')).body.trips.length, 0);
  assert.equal((await r.get('/api/trips?user=99')).status, 404);
  for (const res of [await r.patch(`/api/trips/${id}`, { title: 'Hacked' }), await r.del(`/api/trips/${id}`), await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 0, lng: 0 }), await r.patch(`/api/steps/${step}`, { name: 'X' }), await r.del(`/api/steps/${step}`), await r.put(`/api/trips/${id}/steps/order`, { ids: [step] })])
    assert.equal(res.status, 404);
  r.as(1);
  assert.equal((await r.get('/api/trips')).body.trips[0].title, 'Japan');
});
test('deleting a trip deletes its steps', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1 });
  await r.del(`/api/trips/${id}`);
  assert.equal((r.db.prepare('SELECT count(*) n FROM steps').get() as any).n, 0);
});
test('PATCH changes only what is sent; null clears a date; the resulting pair is validated', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A', startDate: '2026-05-01', endDate: '2026-05-10', notePublic: 'hi' })).body.trip.id;
  let t = (await r.patch(`/api/trips/${id}`, { title: ' B ' })).body.trip;
  assert.deepEqual([t.title, t.startDate, t.endDate, t.notePublic], ['B', '2026-05-01', '2026-05-10', 'hi']);
  assert.equal((await r.patch(`/api/trips/${id}`, { endDate: '2026-04-01' })).status, 400);
  t = (await r.patch(`/api/trips/${id}`, { endDate: null })).body.trip;
  assert.equal(t.endDate, null);
  assert.equal((await r.patch(`/api/trips/${id}`, { startDate: '2026-06-01' })).body.trip.startDate, '2026-06-01');
  assert.equal((await r.patch(`/api/trips/${id}`, { notePublic: 'x'.repeat(5001) })).status, 400);
  assert.equal((await r.patch(`/api/trips/${id}`, { title: '' })).status, 400);
});
test('step PATCH/DELETE and bad ids', async () => {
  const r = rig();
  const id = (await r.post('/api/trips', { title: 'A' })).body.trip.id;
  const t = (await r.post(`/api/trips/${id}/steps`, { name: 'X', lat: 1, lng: 1, arriveDate: '2026-01-02' })).body.trip;
  const sid = t.steps[0].id;
  assert.equal((await r.patch(`/api/steps/${sid}`, { arriveDate: null, note: 'n' })).body.trip.steps[0].arriveDate, null);
  assert.equal((await r.patch(`/api/steps/${sid}`, { note: 'x'.repeat(5001) })).status, 400);
  assert.equal((await r.patch(`/api/steps/${sid}`, { lat: 95 })).status, 400);
  assert.equal((await r.patch('/api/steps/abc', { name: 'Y' })).status, 404);
  assert.equal((await r.del('/api/trips/abc')).status, 404);
  assert.equal((await r.del(`/api/steps/${sid}`)).body.trip.steps.length, 0);
});
