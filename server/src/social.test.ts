import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';

test('me describes the viewer', async () => {
  const r = rig();
  const { status, body } = await r.get('/api/me');
  assert.equal(status, 200);
  assert.deepEqual(body, { me: { userId: 1, pseudo: 'Camille', isAdmin: false, avatarUrl: null }, authMode: 'oidc', logoutHref: null });
});
test('members without a trip are hidden, except oneself', async () => {
  const r = rig();
  assert.deepEqual((await r.get('/api/members')).body.members.map((m: any) => m.pseudo), ['Camille']);
  r.as(2, 'Bob');
  await r.post('/api/trips', { title: 'Someday' });
  r.as(1);
  const { members } = (await r.get('/api/members')).body;
  assert.deepEqual(members.map((m: any) => [m.pseudo, m.planned]), [['Camille', 0], ['Bob', 1]]);
});
test('members: provider down', async () => {
  const r = rig();
  r.setMembers(null);
  assert.equal((await r.get('/api/members')).status, 503);
});
test('members: viewer first, then most countries, then pseudo', async () => {
  const r = rig();
  const visit = async (id: number, pseudo: string, lat: number, lng: number) => {
    r.as(id, pseudo);
    const t = (await r.post('/api/trips', { title: 'T', startDate: '2026-01-01', endDate: '2026-01-02' })).body;
    const tripId = t.trip?.id ?? t.id;
    await r.post(`/api/trips/${tripId}/steps`, { name: 'S', lat, lng });
  };
  await visit(2, 'Bob', 48.85, 2.35);
  await visit(3, 'Alice', 48.85, 2.35);
  await visit(1, 'Camille', 35.68, 139.76);
  r.as(3, 'Alice');
  const { members } = (await r.get('/api/members')).body;
  assert.deepEqual(members.map((m: any) => m.pseudo), ['Alice', 'Bob', 'Camille']);
  assert.deepEqual(members[0].stats.countries, ['FR']);
});
