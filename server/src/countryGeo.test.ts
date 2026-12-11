import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interiorPoint, mainBox, ringArea, type Ring } from './countryGeo.ts';
import { countries, countryAt, countryInfos } from './countries.ts';

const square = (w: number, s: number, e: number, n: number): Ring => [[w, s], [e, s], [e, n], [w, n], [w, s]];

test('ringArea: larger rings weigh more, whatever their winding', () => {
  assert.ok(ringArea(square(0, 0, 10, 10)) > ringArea(square(0, 0, 2, 2)));
  assert.ok(Math.abs(ringArea(square(0, 0, 10, 10)) - ringArea([...square(0, 0, 10, 10)].reverse())) < 1e-9);
  // the same span of longitude is smaller near the poles
  assert.ok(ringArea(square(0, 0, 10, 10)) > ringArea(square(0, 70, 10, 80)));
});

test('mainBox: the largest polygon, not the overseas pieces', () => {
  const box = mainBox([[square(-5, 42, 8, 51)], [square(55, -21.5, 56, -20.8)], [square(-54, 2, -51, 6)]]);
  assert.deepEqual(box, [[-5, 42], [8, 51]]);
});

test('mainBox: a landmass cut by the antimeridian is joined across it (east may exceed 180)', () => {
  const box = mainBox([[square(30, 45, 180, 75)], [square(-180, 60, -170, 70)], [square(-180, -20, -178, -16)]]);
  assert.deepEqual(box, [[30, 45], [190, 75]]);
  // the main piece on the western side: the eastern edge piece joins it from the west
  const west = mainBox([[square(-180, 60, -150, 70)], [square(175, 62, 180, 66)]]);
  assert.deepEqual(west, [[175, 60], [210, 70]]);
});

test('interiorPoint: inside the polygon, away from its edges, even for a concave shape', () => {
  // an L: its bounding box centre (5, 5) is outside the shape
  const l: Ring = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]];
  const [x, y] = interiorPoint([l]);
  assert.ok((x >= 0 && x <= 2 && y >= 0 && y <= 10) || (x >= 0 && x <= 10 && y >= 0 && y <= 2), `${x},${y}`);
  const [cx, cy] = interiorPoint([square(0, 0, 4, 2)]);
  // a 4×2 rectangle: every point of the middle line y = 1 between x = 1 and x = 3 is as far from the edges
  assert.ok(cx >= 1 && cx <= 3 && Math.abs(cy - 1) < 0.05, `${cx},${cy}`);
  // a hole in the middle pushes the point out of it
  const [hx, hy] = interiorPoint([square(0, 0, 10, 10), square(3, 3, 7, 7)]);
  assert.ok(!(hx > 3 && hx < 7 && hy > 3 && hy < 7), `${hx},${hy}`);
});

test('countryInfos: every country gets a point that lies in that country, and a box around it', () => {
  const infos = countryInfos();
  assert.equal(infos.length, countries().length);
  for (const c of infos) {
    const [[w, s], [e, n]] = c.box;
    assert.ok(w <= e && s <= n && e - w <= 360, c.code);
    const [lng, lat] = c.point;
    assert.equal(countryAt(lat, lng), c.code, `${c.code} point ${lng},${lat}`);
    const unwrapped = lng < w ? lng + 360 : lng;
    assert.ok(unwrapped >= w - 1e-9 && unwrapped <= e + 1e-9 && lat >= s && lat <= n, `${c.code} point outside its box`);
  }
});

test('countryInfos: awkward shapes land on their main landmass', () => {
  const by = new Map(countryInfos().map((c) => [c.code, c]));
  const fr = by.get('FR')!.box;
  assert.ok(fr[0][0] > -6 && fr[1][0] < 10 && fr[0][1] > 41 && fr[1][1] < 52, `France ${JSON.stringify(fr)}`);
  const us = by.get('US')!.box;
  assert.ok(us[0][0] > -126 && us[1][0] < -66 && us[0][1] > 24, `USA ${JSON.stringify(us)}`);
  const ru = by.get('RU')!.box;
  assert.ok(ru[1][0] > 180 && ru[0][0] > 15 && ru[0][0] < 40, `Russia across the antimeridian ${JSON.stringify(ru)}`);
  const fj = by.get('FJ')!.box;
  assert.ok(fj[0][0] > 176 && fj[1][0] - fj[0][0] < 5, `Fiji ${JSON.stringify(fj)}`);
  for (const tiny of ['VA', 'MC', 'TV', 'SM', 'NR']) {
    const [[w, s], [e, n]] = by.get(tiny)!.box;
    assert.ok(e - w < 0.5 && n - s < 0.5, `${tiny} tiny box`);
  }
});
