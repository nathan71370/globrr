import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statsOf } from './stats.ts';

test('statsOf ignores planned trips and null countries', () => {
  const step = (name: string, lat: number, lng: number, countryCode: string | null) => ({ id: 0, name, lat, lng, countryCode, arriveDate: null, leaveDate: null, note: '' });
  const trip = (state: any, steps: any[]) => ({ id: 0, userId: 1, title: '', startDate: null, endDate: null, state, notePublic: '', steps });
  const s = statsOf([
    trip('done', [step('Paris', 48.85, 2.35, 'FR'), step('Tokyo', 35.68, 139.76, 'JP'), step('Sea', 0, -30, null)]),
    trip('ongoing', [step('Lisbon', 38.72, -9.14, 'PT')]),
    trip('planned', [step('Lima', -12.05, -77.04, 'PE')]),
  ]);
  assert.equal(s.trips, 2);
  assert.deepEqual(s.countries, ['FR', 'JP', 'PT']);
  assert.ok(s.km > 9700);
  assert.deepEqual(statsOf([]), { trips: 0, countries: [], km: 0 });
});
