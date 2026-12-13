import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legKey, osrmRouter, thin } from './routes.ts';

test('the router is asked with the two points rounded, and its answer is read', async () => {
  const urls: string[] = [];
  const router = osrmRouter({ baseUrl: 'https://router.example/', fetch: (async (url: string) => { urls.push(url); return new Response(JSON.stringify({ code: 'Ok', routes: [{ duration: 17752.7, geometry: { coordinates: [[2.349871, 48.849772], [3.5, 47.2], ['x', 1], [4.83, 45.76]] } }] })); }) as any });
  const route = await router({ lat: 48.84977, lng: 2.34987 }, { lat: 45.76, lng: 4.83 });
  assert.deepEqual(urls, ['https://router.example/route/v1/driving/2.350,48.850;4.830,45.760?overview=full&geometries=geojson']);
  assert.deepEqual(route, { line: [[2.34987, 48.84977], [3.5, 47.2], [4.83, 45.76]], minutes: 296 });
});
test('no route: an error status, another code, an empty line', async () => {
  const answer = (status: number, body: unknown) => osrmRouter({ baseUrl: 'https://r.example', fetch: (async () => new Response(JSON.stringify(body), { status })) as any })({ lat: 0, lng: 0 }, { lat: 1, lng: 1 });
  assert.equal(await answer(500, {}), null);
  assert.equal(await answer(200, { code: 'NoRoute', routes: [] }), null);
  assert.equal(await answer(200, { code: 'Ok', routes: [{ duration: 10, geometry: { coordinates: [[0, 0]] } }] }), null);
});
test('thin keeps both ends and at most the number asked; the key rounds as the request does', () => {
  const line = Array.from({ length: 1000 }, (_, i) => [i, 0] as [number, number]);
  const t = thin(line, 300);
  assert.deepEqual([t.length, t[0], t.at(-1)], [300, [0, 0], [999, 0]]);
  assert.equal(thin(line.slice(0, 5), 300).length, 5);
  assert.equal(legKey({ lat: 48.84977, lng: 2.34987 }, { lat: 45.76, lng: 4.83 }), '48.850,2.350;45.760,4.830');
});
