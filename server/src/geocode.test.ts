import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';
import { nominatim, photonGeocoder, photonNamer } from './geocode.ts';

test('maps Photon features and caches', async () => {
  let calls = 0;
  const g = photonGeocoder({ baseUrl: 'https://p.test', fetch: (async (u: any) => { calls++; assert.match(String(u), /^https:\/\/p\.test\/api\?q=kyoto&lang=en&limit=10$/); return Response.json({ features: [{ geometry: { coordinates: [135.77, 35.01] }, properties: { name: 'Kyoto', state: 'Kyoto Prefecture', country: 'Japan' } }] }); }) as any });
  assert.deepEqual(await g(' Kyoto ', 'en'), [{ name: 'Kyoto', label: 'Kyoto Prefecture, Japan', lat: 35.01, lng: 135.77, countryCode: 'JP' }]);
  await g('kyoto', 'en');
  assert.equal(calls, 1);
});
test('route: bounds, limit, failure', async () => {
  let fail = false;
  const r = rig({ geocoder: async () => { if (fail) throw new Error('down'); return []; } });
  assert.equal((await r.get('/api/geocode?q=a')).status, 400);
  assert.deepEqual((await r.get('/api/geocode?q=kyoto')).body, { places: [] });
  fail = true;
  const quiet = mock.method(console, 'error', () => {});
  try { assert.equal((await r.get('/api/geocode?q=osaka')).status, 503); } finally { quiet.mock.restore(); }
  fail = false;
  for (let i = 0; i < 30; i++) await r.get('/api/geocode?q=kyoto');
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 429);
  r.advance(61_000);
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 200);
});

const feature = (name: string, extra: Record<string, unknown> = {}, coordinates: unknown = [2.35, 48.85]) => ({ geometry: { coordinates }, properties: { name, ...extra } });
const fetchOf = (features: unknown[], seen: string[] = []) => (async (u: any, init: any) => {
  seen.push(String(u));
  assert.deepEqual(Object.keys(init ?? {}).filter((k) => k !== 'signal'), []);
  return Response.json({ features });
}) as any;

test('label skips missing parts and parts equal to the name; bad coordinates are dropped', async () => {
  const g = photonGeocoder({ baseUrl: 'https://p.test/', fetch: fetchOf([
    feature('Paris', { city: 'Paris', state: 'Île-de-France', country: 'France' }),
    feature('Nowhere', {}, ['x', 1]),
    feature('Mars', {}, [500, 99]),
    { properties: { name: 'No geometry' } },
    feature('France', { country: 'France' }),
  ]) });
  assert.deepEqual(await g('paris', 'fr'), [
    { name: 'Paris', label: 'Île-de-France, France', lat: 48.85, lng: 2.35, countryCode: 'FR' },
    { name: 'France', label: '', lat: 48.85, lng: 2.35, countryCode: 'FR' },
  ]);
});
test('look-alikes of one place (same name and label, close by) are shown once: the first, best ranked', async () => {
  const fr = { state: 'Auvergne-Rhône-Alpes', country: 'France' };
  const g = photonGeocoder({ baseUrl: 'https://p.test', fetch: fetchOf([
    feature('Annecy', fr, [6.1288847, 45.8992348]),
    feature('Annecy', fr, [6.1700093, 45.8782687]),
    feature('Annecy', fr, [6.1207122, 45.902023]),
    feature('Annecy', { state: 'Somewhere', country: 'France' }, [6.13, 45.9]), // another label: kept
    feature('Annecy', fr, [3.08, 45.78]), // same words, 240 km away: another place, kept
    feature('Annecy Lane', { city: 'Melbourne', country: 'Australia' }, [145.5, -38.06]),
  ]) });
  assert.deepEqual((await g('annecy', 'fr')).map((p) => [p.name, p.lat, p.lng]), [
    ['Annecy', 45.8992348, 6.1288847], ['Annecy', 45.9, 6.13], ['Annecy', 45.78, 3.08], ['Annecy Lane', -38.06, 145.5],
  ]);
});
test('streets, buildings and shops that only share a town\'s name are left out', async () => {
  const g = photonGeocoder({ baseUrl: 'https://p.test', fetch: fetchOf([
    feature('Ipiales', { osm_key: 'place', osm_value: 'town', state: 'Nariño', country: 'Colombia' }, [-77.63, 0.82]),
    feature('Ipiales', { osm_key: 'highway', osm_value: 'unclassified', city: 'Toacaso', country: 'Ecuador' }, [-78.69, -0.77]),
    feature('Ipiales', { osm_key: 'landuse', osm_value: 'residential', city: 'Loja', country: 'Ecuador' }, [-79.22, -4.01]),
    feature('Ipiales del Sur', { osm_key: 'shop', osm_value: 'retail', city: 'Quito', country: 'Ecuador' }, [-78.55, -0.28]),
    feature('Machu Picchu', { osm_key: 'historic', osm_value: 'archaeological_site', country: 'Peru' }, [-72.54, -13.16]),
  ]) });
  assert.deepEqual((await g('ipiales', 'en')).map((p) => p.name), ['Ipiales', 'Machu Picchu']);
});
test('at most 6 places are given', async () => {
  const g = photonGeocoder({ baseUrl: 'https://p.test', fetch: fetchOf(Array.from({ length: 10 }, (_, i) => feature(`P${i}`))) });
  assert.equal((await g('p', 'fr')).length, 6);
});
test('an upstream error is thrown, not cached', async () => {
  let calls = 0;
  const g = photonGeocoder({ baseUrl: 'https://p.test', fetch: (async () => { calls++; return new Response('x', { status: 500 }); }) as any });
  await assert.rejects(g('paris', 'fr'));
  await assert.rejects(g('paris', 'fr'));
  assert.equal(calls, 2);
});
test('cache expires after 24 h and holds at most 500 queries', async () => {
  let calls = 0, clock = 0;
  const g = photonGeocoder({ baseUrl: 'https://p.test', now: () => clock, fetch: (async () => { calls++; return Response.json({ features: [] }); }) as any });
  await g('a1', 'fr'); await g('a1', 'fr');
  assert.equal(calls, 1);
  clock += 24 * 3600_000 + 1;
  await g('a1', 'fr');
  assert.equal(calls, 2);
  for (let i = 0; i < 600; i++) await g(`q${i}`, 'fr');
  calls = 0;
  await g('q599', 'fr');
  assert.equal(calls, 0);
  await g('q0', 'fr');
  assert.equal(calls, 1);
});
test('route: no geocoder answers 503; language comes from accept-language', async () => {
  assert.equal((await rig().get('/api/geocode?q=kyoto')).status, 503);
  const langs: string[] = [];
  const r = rig({ geocoder: async (_q, lang) => { langs.push(lang); return []; } });
  await r.app.request('/api/geocode?q=kyoto', { headers: { 'accept-language': 'en' } });
  await r.get('/api/geocode?q=kyoto');
  assert.deepEqual(langs, ['en', 'fr']);
  assert.equal((await r.get('/api/geocode?q=' + 'x'.repeat(101))).status, 400);
});
test('route: an upstream failure is logged server-side without the query or the member', async () => {
  const logged: string[] = [];
  const spy = mock.method(console, 'error', (...a: unknown[]) => { logged.push(a.join(' ')); });
  try {
    const r = rig({ geocoder: async () => { throw new Error('photon answered 502'); } });
    assert.equal((await r.get('/api/geocode?q=secretplace')).status, 503);
    assert.equal(logged.length, 1);
    assert.match(logged[0], /photon answered 502/);
    assert.doesNotMatch(logged[0], /secretplace|Camille/);
  } finally { spy.mock.restore(); }
});
test('route: the rate limit is per member', async () => {
  const r = rig({ geocoder: async () => [] });
  for (let i = 0; i < 30; i++) assert.equal((await r.get('/api/geocode?q=kyoto')).status, 200);
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 429);
  r.as(2, 'Bob');
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 200);
  r.as(1);
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 429);
  r.advance(61_000);
  assert.equal((await r.get('/api/geocode?q=kyoto')).status, 200);
});

test('names a position by its town, asked rounded to a kilometre, and caches', async () => {
  const seen: string[] = [];
  const answers: Record<string, unknown> = {
    '48.86,2.35': { name: '12 Rue de Rivoli', osm_key: 'building', city: 'Paris', country: 'France' },
    '35.01,135.77': { name: 'Kyoto', osm_key: 'place', country: 'Japan' },
    '46.5,8': { name: 'Some path', osm_key: 'highway', state: 'Valais' },
  };
  const n = photonNamer({ baseUrl: 'https://p.test/', fetch: (async (u: any) => { seen.push(String(u)); const q = new URL(String(u)).searchParams; const p = answers[`${q.get('lat')},${q.get('lon')}`]; return Response.json({ features: p ? [{ properties: p }] : [] }); }) as any });
  assert.equal(await n(48.85661, 2.35222, 'fr'), 'Paris');
  assert.equal(seen[0], 'https://p.test/reverse?lat=48.86&lon=2.35&lang=fr&limit=1');
  assert.equal(await n(48.8571, 2.3519, 'fr'), 'Paris');
  assert.equal(seen.length, 1);
  assert.equal(await n(35.01, 135.77, 'en'), 'Kyoto');
  assert.equal(await n(46.5, 8, 'en'), 'Valais');
  assert.equal(await n(0.5, -30, 'en'), null);
});
test('route: names in the order asked, null where upstream fails; bounds and limit', async () => {
  const r = rig({ placeNamer: async (lat) => { if (lat === 1) throw new Error('photon answered 502'); return `P${lat}`; } });
  assert.equal((await r.post('/api/geocode/names', { points: [] })).status, 400);
  assert.equal((await r.post('/api/geocode/names', { points: [{ lat: 91, lng: 0 }] })).status, 400);
  assert.equal((await r.post('/api/geocode/names', { points: Array(61).fill({ lat: 2, lng: 2 }) })).status, 400);
  const quiet = mock.method(console, 'error', () => {});
  try {
    assert.deepEqual((await r.post('/api/geocode/names', { points: [{ lat: 3, lng: 0 }, { lat: 1, lng: 0 }, { lat: 2, lng: 0 }] })).body, { names: ['P3', null, 'P2'] });
    assert.deepEqual(quiet.mock.calls.map((c) => c.arguments[0]), ['geocoder: photon answered 502']);
  } finally { quiet.mock.restore(); }
  for (let i = 0; i < 4; i++) assert.equal((await r.post('/api/geocode/names', { points: Array(60).fill({ lat: 2, lng: 2 }) })).status, 200);
  assert.equal((await r.post('/api/geocode/names', { points: Array(60).fill({ lat: 2, lng: 2 }) })).status, 429);
  r.advance(61_000);
  assert.equal((await r.post('/api/geocode/names', { points: [{ lat: 2, lng: 2 }] })).status, 200);
  assert.equal((await rig({}).post('/api/geocode/names', { points: [{ lat: 2, lng: 2 }] })).status, 503);
});

test('naming: one request for a position asked twice at once, one more try after a failure, no administrative suffix', async () => {
  let calls = 0;
  const n = photonNamer({ baseUrl: 'https://p.test', retryMs: 1, fetch: (async () => { calls++; if (calls === 1) return new Response('busy', { status: 429 }); return Response.json({ features: [{ properties: { name: 'Coastal Road', osm_key: 'highway', city: 'Grand Baie VCA, West' } }] }); }) as any });
  assert.deepEqual(await Promise.all([n(-20.012, 57.571, 'fr'), n(-20.013, 57.572, 'fr')]), ['Grand Baie', 'Grand Baie']);
  assert.equal(calls, 2);
  const down = photonNamer({ baseUrl: 'https://p.test', retryMs: 1, fetch: (async () => new Response('', { status: 502 })) as any });
  await assert.rejects(down(1, 1, 'fr'), /photon answered 502/);
});

const refused = (async () => { throw new TypeError('fetch failed'); }) as any;

test('search falls back to a second server when the first does not answer, caches its answer, and leaves the first alone for a minute', async () => {
  const seen: string[] = [];
  let t = 0, first = 0;
  const backup = nominatim({ baseUrl: 'https://n.test/', gapMs: 0, fetch: (async (u: any, init: any) => {
    seen.push(String(u));
    assert.match(init.headers['User-Agent'], /globrr/i);
    return Response.json([
      { category: 'boundary', name: 'Lyon', lat: '45.76', lon: '4.83', address: { city: 'Lyon', state: 'Auvergne-Rhône-Alpes', country: 'France' } },
      { category: 'highway', name: 'Rue de Lyon', lat: '48.85', lon: '2.37', address: { city: 'Paris', country: 'France' } },
    ]);
  }) as any });
  const g = photonGeocoder({ baseUrl: 'https://p.test', now: () => t, fetch: (async () => { first++; throw new TypeError('fetch failed'); }) as any, fallback: backup.search });
  assert.deepEqual(await g('Lyon', 'fr'), [{ name: 'Lyon', label: 'Auvergne-Rhône-Alpes, France', lat: 45.76, lng: 4.83, countryCode: 'FR' }]);
  assert.equal(seen[0], 'https://n.test/search?q=lyon&format=jsonv2&addressdetails=1&limit=10&accept-language=fr');
  await g('lyon', 'fr');
  assert.equal(seen.length, 1);
  await g('paris', 'fr');
  assert.equal(first, 1);
  t = 61_000;
  await g('rome', 'fr');
  assert.equal(first, 2);
  await assert.rejects(photonGeocoder({ baseUrl: 'https://p.test', fetch: refused })('lyon', 'fr'), /fetch failed/);
});

test('naming falls back to a second server when the first does not answer, one request at a time', async () => {
  const seen: string[] = [];
  let busy = 0, most = 0;
  const answers: Record<string, unknown> = {
    '43.68,5.37': { village: 'Rognes', county: 'Aix-en-Provence', country: 'France' },
    '21.05,105.84': { city: 'Hanoï', country: 'Viêt Nam' },
  };
  const backup = nominatim({ baseUrl: 'https://n.test', gapMs: 1, fetch: (async (u: any) => {
    seen.push(String(u)); busy++; most = Math.max(most, busy);
    await new Promise((r) => setTimeout(r, 2));
    busy--;
    const q = new URL(String(u)).searchParams;
    return Response.json({ address: answers[`${q.get('lat')},${q.get('lon')}`] ?? undefined });
  }) as any });
  const n = photonNamer({ baseUrl: 'https://p.test', retryMs: 1, fetch: refused, fallback: backup.name });
  assert.deepEqual(await Promise.all([n(43.681, 5.372, 'fr'), n(21.05, 105.84, 'fr'), n(0.5, -30, 'fr')]), ['Rognes', 'Hanoï', null]);
  assert.equal(seen[0], 'https://n.test/reverse?lat=43.68&lon=5.37&format=jsonv2&zoom=10&accept-language=fr');
  assert.equal(most, 1);
  await n(43.68, 5.37, 'fr');
  assert.equal(seen.length, 3);
});
