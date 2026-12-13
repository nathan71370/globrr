import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';

async function japan(r: ReturnType<typeof rig>) {
  const id = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id as number;
  const step = (await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76 })).body.trip.steps[0].id as number;
  return { id, step };
}

test('members comment a trip or one of its steps; everyone reads them in order', async () => {
  const r = rig();
  const { id, step } = await japan(r);
  r.as(2, 'Bob');
  const a = await r.post(`/api/trips/${id}/comments`, { body: '  Great trip!  ' });
  assert.equal(a.status, 201);
  assert.deepEqual({ ...a.body.comment, id: 0 }, { id: 0, tripId: id, stepId: null, userId: 2, body: 'Great trip!', at: r.now() });
  r.advance(1000);
  r.as(1);
  await r.post(`/api/trips/${id}/comments`, { body: 'The ramen…', stepId: step });
  r.as(3, 'Alice');
  assert.deepEqual((await r.get(`/api/trips/${id}/comments`)).body.comments.map((c: any) => [c.userId, c.stepId, c.body]), [[2, null, 'Great trip!'], [1, step, 'The ramen…']]);
});
test('comments: validation, unknown trips, steps of another trip', async () => {
  const r = rig();
  const { id } = await japan(r);
  const other = await japan(r);
  for (const bad of [{}, { body: '   ' }, { body: 'x'.repeat(1001) }, { body: 3 }, { body: 'ok', stepId: other.step }, { body: 'ok', stepId: 'a' }])
    assert.equal((await r.post(`/api/trips/${id}/comments`, bad)).status, 400);
  assert.equal((await r.post('/api/trips/999/comments', { body: 'x' })).status, 404);
  assert.equal((await r.get('/api/trips/999/comments')).status, 404);
  assert.equal((await r.get('/api/trips/abc/comments')).status, 404);
  // the trip of someone who is no longer a member cannot be read or commented
  r.as(2, 'Bob');
  r.setMembers([{ userId: 2, pseudo: 'Bob' }]);
  assert.equal((await r.get(`/api/trips/${id}/comments`)).status, 404);
  assert.equal((await r.post(`/api/trips/${id}/comments`, { body: 'x' })).status, 404);
});
test('a comment is removed by its author or by the trip’s owner, nobody else', async () => {
  const r = rig();
  const { id, step } = await japan(r);
  r.as(2, 'Bob');
  const one = (await r.post(`/api/trips/${id}/comments`, { body: 'one' })).body.comment.id;
  const two = (await r.post(`/api/trips/${id}/comments`, { body: 'two', stepId: step })).body.comment.id;
  r.as(3, 'Alice');
  assert.equal((await r.del(`/api/comments/${one}`)).status, 404);
  r.as(2, 'Bob');
  assert.equal((await r.del(`/api/comments/${one}`)).status, 200);
  assert.equal((await r.del(`/api/comments/${one}`)).status, 404);
  r.as(1);
  // a removed step leaves its comments on the trip
  await r.del(`/api/steps/${step}`);
  assert.deepEqual((await r.get(`/api/trips/${id}/comments`)).body.comments.map((c: any) => [c.id, c.stepId]), [[two, null]]);
  assert.equal((await r.del(`/api/comments/${two}`)).status, 200);
  // and a removed trip takes its comments with it
  await r.post(`/api/trips/${id}/comments`, { body: 'bye' });
  await r.del(`/api/trips/${id}`);
  assert.equal((r.db.prepare('SELECT count(*) n FROM trip_comments').get() as any).n, 0);
});
test('comments: sixty an hour per member', async () => {
  const r = rig();
  const { id } = await japan(r);
  for (let i = 0; i < 60; i++) assert.equal((await r.post(`/api/trips/${id}/comments`, { body: `c${i}` })).status, 201);
  assert.equal((await r.post(`/api/trips/${id}/comments`, { body: 'more' })).status, 429);
  r.advance(3_600_001);
  assert.equal((await r.post(`/api/trips/${id}/comments`, { body: 'more' })).status, 201);
});
