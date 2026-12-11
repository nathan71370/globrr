import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineKm } from './geo.ts';

test('haversineKm', () => {
  const d = haversineKm({ lat: 48.85, lng: 2.35 }, { lat: 35.68, lng: 139.76 });
  assert.ok(d > 9690 && d < 9730);
  assert.equal(haversineKm({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }), 0);
});
