import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';

test('me describes the viewer', async () => {
  const r = rig();
  const { status, body } = await r.get('/api/me');
  assert.equal(status, 200);
  assert.deepEqual(body, { me: { userId: 1, pseudo: 'Camille', isAdmin: false, avatarUrl: null }, authMode: 'oidc', logoutHref: null, accountHref: null, homeHref: null });
});
test('me carries the home address set for the instance', async () => {
  const r = rig({ homeHref: 'https://start.example.com' });
  assert.equal((await r.get('/api/me')).body.homeHref, 'https://start.example.com');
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
  r.setMembers([{ userId: 1, pseudo: 'Camille' }, { userId: 2, pseudo: 'Bob' }, { userId: 3, pseudo: 'Alice' }, { userId: 4, pseudo: 'Dan' }]);
  const visit = async (id: number, pseudo: string, places: [number, number][]) => {
    r.as(id, pseudo);
    const t = (await r.post('/api/trips', { title: 'T', startDate: '2026-01-01', endDate: '2026-01-02' })).body;
    for (const [lat, lng] of places) await r.post(`/api/trips/${t.trip.id}/steps`, { name: 'S', lat, lng });
  };
  const paris: [number, number] = [48.85, 2.35];
  const tokyo: [number, number] = [35.68, 139.76];
  const lisbon: [number, number] = [38.72, -9.14];
  await visit(2, 'Bob', [paris]);
  await visit(3, 'Alice', [paris]);
  await visit(4, 'Dan', [paris]);
  await visit(1, 'Camille', [tokyo, lisbon]);
  r.as(3, 'Alice');
  const { members } = (await r.get('/api/members')).body;
  // Alice is the viewer (first); Camille has two countries, Bob and Dan one each (pseudo order).
  assert.deepEqual(members.map((m: any) => m.pseudo), ['Alice', 'Camille', 'Bob', 'Dan']);
  assert.deepEqual(members[1].stats.countries.sort(), ['JP', 'PT']);
  assert.deepEqual(members[0].stats.countries, ['FR']);
});
