import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, rig } from './apptest.ts';

test('the feed tells what the other members added, newest first, never one’s own', async () => {
  const r = rig();
  await r.post('/api/trips', { title: 'Mine' });
  r.as(2, 'Bob');
  const japan = (await r.post('/api/trips', { title: 'Japan' })).body.trip.id;
  r.advance(DAY);
  r.as(3, 'Alice');
  await r.put('/api/wishlist/JP');
  await r.put('/api/wishlist/PE');
  r.advance(DAY);
  r.as(2, 'Bob');
  await r.post('/api/trips', { title: 'Peru' });
  const chile = (await r.post('/api/trips', { title: 'Chile' })).body.trip.id;
  r.as(1);
  const { feed } = (await r.get('/api/feed')).body;
  assert.deepEqual(feed.map((f: any) => ({ ...f, at: undefined })), [
    { kind: 'trip', userId: 2, at: undefined, tripId: chile, title: 'Chile', count: 2 },   // two trips the same day: one line
    { kind: 'wish', userId: 3, at: undefined, codes: ['JP', 'PE'] },
    { kind: 'trip', userId: 2, at: undefined, tripId: japan, title: 'Japan', count: 1 },
  ]);
  assert.ok(feed[0].at > feed[1].at && feed[1].at > feed[2].at);
  r.as(2, 'Bob');
  assert.deepEqual((await r.get('/api/feed')).body.feed.map((f: any) => [f.kind, f.userId]), [['wish', 3], ['trip', 1]]);
});
test('the feed: members of the app only, twenty lines at most, 503 without the member list', async () => {
  const r = rig();
  r.as(2, 'Bob');
  for (let i = 0; i < 25; i++) { await r.post('/api/trips', { title: `T${i}` }); r.advance(DAY); }
  r.as(1);
  assert.equal((await r.get('/api/feed')).body.feed.length, 20);
  r.setMembers([{ userId: 1, pseudo: 'Camille' }, { userId: 3, pseudo: 'Alice' }]);
  assert.deepEqual((await r.get('/api/feed')).body.feed, []);
  r.setMembers(null);
  assert.equal((await r.get('/api/feed')).status, 503);
});
