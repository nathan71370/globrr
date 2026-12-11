import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countries, countryAt, countryByCode, countryCodeOfName } from './countries.ts';
import { rig } from './apptest.ts';

test('dataset', () => {
  assert.ok(countries().length > 200);
  assert.deepEqual(countryByCode('JP'), { code: 'JP', nameFr: 'Japon', nameEn: 'Japan', sovereign: true, continent: 'Asia' });
  assert.equal(countryByCode('FR')?.sovereign, true);
  assert.equal(countryByCode('GL')?.sovereign, false);
  assert.equal(countries().filter((c) => c.sovereign).length, 197);
  assert.ok(countryByCode('XK'));
  assert.equal(new Set(countries().map((c) => c.code)).size, countries().length);   // codes are unique
});

test('countryAt', () => {
  assert.equal(countryAt(35.68, 139.76), 'JP');     // Tokyo
  assert.equal(countryAt(48.85, 2.35), 'FR');       // Paris
  assert.equal(countryAt(-21.11, 55.53), 'FR');     // Reunion folds into France
  assert.equal(countryAt(64.18, -51.72), 'GL');     // Nuuk
  assert.equal(countryAt(38.69, -9.22), 'PT');      // Lisbon waterfront, on the coast
  assert.equal(countryAt(43.7384, 7.4246), 'MC');   // Monaco
  assert.equal(countryAt(0, -30), null);            // mid-Atlantic
  assert.equal(countryAt(91, 0), null);             // out of range does not throw
});

test('countryAt: Fiji on both sides of the antimeridian', () => {
  assert.equal(countryAt(-17.8, 178.0), 'FJ');
  assert.equal(countryAt(-16.8, -179.9), 'FJ');
});

test('countryAt: a hole is not part of the country around it', () => {
  assert.equal(countryAt(-29.31, 27.48), 'LS');   // Maseru, inside South Africa's outline but in Lesotho
  assert.equal(countryAt(-29.12, 26.21), 'ZA');   // Bloemfontein
});

test('GET /api/countries.geojson', async () => {
  const r = rig();
  const res = await r.get('/api/countries.geojson');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, max-age=604800');
  assert.equal(res.body.type, 'FeatureCollection');
  assert.deepEqual(Object.keys(res.body.features[0].properties).sort(), ['code', 'continent', 'nameEn', 'nameFr', 'sovereign']);
  r.setAuth({ status: 'signedOut' });
  assert.notEqual((await r.get('/api/countries.geojson')).status, 200);
});

test('countryCodeOfName: the English names Immich gives (GeoNames), with their usual variants', () => {
  for (const [name, code] of [['Switzerland', 'CH'], ['switzerland', 'CH'], ['Japan', 'JP'], ['United States', 'US'], ['United States of America', 'US'], ['Czechia', 'CZ'], ['The Netherlands', 'NL'], ['Türkiye', 'TR'], ['Bahamas', 'BS'], ['Gambia', 'GM'], ['Timor Leste', 'TL'], ['Cabo Verde', 'CV'], ['Macao', 'MO'], ['Micronesia', 'FM'], ['DR Congo', 'CD'], ['Vatican', 'VA'], ['Palestinian Territory', 'PS'], [' United Kingdom ', 'GB']] as const)
    assert.equal(countryCodeOfName(name), code, name);
  for (const name of ['Atlantis', '', null, 42]) assert.equal(countryCodeOfName(name), null, String(name));
});
test('the bundled outlines are simplified: Geneva falls in France, which is why Immich’s own country is preferred', () => {
  assert.equal(countryAt(46.2044, 6.1432), 'FR');
});
