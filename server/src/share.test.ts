import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './apptest.ts';
import { shareMap } from './share.ts';

async function seeded(r: ReturnType<typeof rig>) {
  const trip = (await r.post('/api/trips', { title: 'Japan <b>2025</b>', startDate: '2025-04-01', endDate: '2025-04-12', notePublic: 'Cherry & blossoms' })).body.trip;
  await r.post(`/api/trips/${trip.id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.69, note: 'Ramen <script>alert(1)</script>' });
  const t2 = (await r.post(`/api/trips/${trip.id}/steps`, { name: 'Los Angeles', lat: 34.05, lng: -118.24 })).body.trip;
  await r.patch(`/api/steps/${t2.steps[1].id}`, { transport: 'plane', transportMinutes: 600 });
  await r.put(`/api/trips/${trip.id}/organizer`, { notePrivate: 'door code 4242' });
  return trip.id as number;
}
const page = async (r: ReturnType<typeof rig>, path: string, headers?: Record<string, string>) => { const res = await r.app.request(path, { headers }); return { status: res.status, text: await res.text(), headers: res.headers }; };

test('share: no link until the owner makes one; the page is read without a session and shows the trip only', async () => {
  const r = rig();
  const id = await seeded(r);
  assert.deepEqual((await r.get(`/api/trips/${id}/share`)).body, { enabled: true, token: null });
  const made = await r.post(`/api/trips/${id}/share`);
  assert.equal(made.status, 201);
  const token: string = made.body.token;
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  // asking again gives the same link
  assert.equal((await r.post(`/api/trips/${id}/share`)).body.token, token);
  assert.equal((await r.get(`/api/trips/${id}/share`)).body.token, token);
  // the token is not part of the trip the other members read
  assert.ok(!JSON.stringify((await r.get('/api/trips')).body).includes(token));

  r.setAuth({ status: 'signedOut' });
  const p = await page(r, `/share/${token}`, { 'accept-language': 'en' });
  assert.equal(p.status, 200);
  assert.match(p.text, /Japan &lt;b&gt;2025&lt;\/b&gt;/);
  assert.match(p.text, /Cherry &amp; blossoms/);
  assert.match(p.text, /Tokyo/);
  assert.match(p.text, /Plane · 10 h/);
  assert.match(p.text, /1 Apr 2025 – 12 Apr 2025/);
  assert.ok(!p.text.includes('<script'), 'no script, the member\'s text is escaped');
  assert.ok(!p.text.includes('4242') && !p.text.includes('Camille'), 'nothing private, nobody\'s name');
  assert.equal(p.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(p.headers.get('cache-control'), 'private, no-store');
  assert.match(p.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.match((await page(r, `/share/${token}?lang=fr`, { 'accept-language': 'en' })).text, /Avion · 10 h/);
  // the rest of the app stays closed
  assert.equal((await r.get('/api/trips')).status, 401);
  assert.equal((await r.get(`/api/trips/${id}/share`)).status, 401);
});

test('share: an unknown, malformed or withdrawn link answers 404, the same page each time', async () => {
  const r = rig();
  const id = await seeded(r);
  const token: string = (await r.post(`/api/trips/${id}/share`)).body.token;
  const unknown = await page(r, `/share/${'a'.repeat(32)}`);
  assert.equal(unknown.status, 404);
  assert.equal((await page(r, '/share/short')).status, 404);
  assert.equal((await page(r, `/share/${token}x`)).status, 404);
  assert.deepEqual((await r.del(`/api/trips/${id}/share`)).body, { enabled: true, token: null });
  const gone = await page(r, `/share/${token}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.text, unknown.text);
  // a new link is another address
  assert.notEqual((await r.post(`/api/trips/${id}/share`)).body.token, token);
});

test('share: only the owner makes, reads or withdraws the link; a deleted trip takes its link along', async () => {
  const r = rig();
  const id = await seeded(r);
  const token: string = (await r.post(`/api/trips/${id}/share`)).body.token;
  r.as(2, 'Bob');
  assert.equal((await r.get(`/api/trips/${id}/share`)).status, 404);
  assert.equal((await r.post(`/api/trips/${id}/share`)).status, 404);
  assert.equal((await r.del(`/api/trips/${id}/share`)).status, 404);
  assert.equal((await page(r, `/share/${token}`)).status, 200);
  r.as(1);
  await r.del(`/api/trips/${id}`);
  assert.equal((await page(r, `/share/${token}`)).status, 404);
});

test('share: turned off, no link can be made and none is served', async () => {
  const on = rig();
  const id = await seeded(on);
  const token: string = (await on.post(`/api/trips/${id}/share`)).body.token;
  const off = rig({ db: on.db, publicLinks: false });
  assert.deepEqual((await off.get(`/api/trips/${id}/share`)).body, { enabled: false, token: null });
  assert.equal((await off.post(`/api/trips/${id}/share`)).status, 403);
  assert.equal((await page(off, `/share/${token}`)).status, 404);
});

test('share: too many pages in a minute are refused, then served again', async () => {
  const r = rig();
  const id = await seeded(r);
  const token: string = (await r.post(`/api/trips/${id}/share`)).body.token;
  for (let i = 0; i < 240; i++) await r.app.request(`/share/${token}`);
  assert.equal((await page(r, `/share/${token}`)).status, 429);
  r.advance(61_000);
  assert.equal((await page(r, `/share/${token}`)).status, 200);
});

test('share map: a trip across the Pacific stays in one piece, land around it', () => {
  const step = (lat: number, lng: number) => ({ id: 1, name: 'S', lat, lng, countryCode: null, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false });
  assert.equal(shareMap([]), '');
  const svg = shareMap([step(35.68, 139.69), step(34.05, -118.24)]);
  const way = /class="way" d="([^"]+)"/.exec(svg)![1];
  const xs = [...way.matchAll(/[ML](-?[\d.]+) /g)].map((x) => Number(x[1]));
  assert.ok(xs.length > 10);
  // no jump across the picture between two neighbouring points of the line
  for (let i = 1; i < xs.length; i++) assert.ok(Math.abs(xs[i] - xs[i - 1]) < 120, `jump at ${i}`);
  assert.ok(Math.min(...xs) >= 0 && Math.max(...xs) <= 1000);
  assert.match(svg, /class="land" d="M/);
  assert.equal((svg.match(/<circle/g) ?? []).length, 2);
  // a single step still gets a map
  assert.match(shareMap([step(48.85, 2.35)]), /<circle/);
});
