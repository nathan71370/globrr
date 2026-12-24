import { expect, test } from 'vitest';
import { daysOf, recapOf, recapYears } from './recap.ts';
import type { Trip } from './types.ts';

const trip = (id: number, state: Trip['state'], startDate: string | null, endDate: string | null, stops: [string | null, number, number][]): Trip => ({
  id, userId: 1, companions: [], title: `T${id}`, startDate, endDate, state, notePublic: '', albumUrl: null, library: false,
  steps: stops.map(([countryCode, lat, lng], i) => ({ id: id * 10 + i, name: 'S', lat, lng, countryCode, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false })),
});

const trips = [
  trip(1, 'done', '2025-03-01', '2025-03-10', [['FR', 48, 2], ['IT', 42, 12]]),
  trip(2, 'done', '2025-12-28', '2026-01-04', [['JP', 35, 139], ['JP', 34, 135], ['KR', 37, 127]]),
  trip(3, 'ongoing', '2026-06-01', null, [['FR', 45, 5]]),
  trip(4, 'planned', '2026-09-01', '2026-09-30', [['PE', -12, -77]]),
  trip(5, 'planned', null, null, [['IS', 64, -21]]),
  trip(6, 'done', '2024-07-01', '2024-07-10', [['ES', 40, -3], ['PT', 38, -9]]),
];

test('the years to look back on: dated trips made or under way, newest first', () => {
  expect(recapYears(trips)).toEqual([2026, 2025, 2024]);
  expect(recapYears([trips[3], trips[4]])).toEqual([]);
});

test('a year: the trips that started in it, their countries, kilometres and the longest one', () => {
  const r = recapOf(trips, 2025);
  expect(r.trips).toBe(2);
  expect(r.countries).toEqual(['FR', 'IT', 'JP', 'KR']);
  expect(r.km).toBeGreaterThan(1500);
  expect(r.longest).toMatchObject({ title: 'T1', days: 10 });
  expect(recapOf(trips, 2026)).toMatchObject({ trips: 1, countries: ['FR'], km: 0, longest: { title: 'T3', days: 1, km: 0 } });
  expect(recapOf(trips, 2019)).toEqual({ year: 2019, trips: 0, countries: [], km: 0, longest: null });
});

test('between two trips of the same length, the one that went further', () => {
  const same = [trip(1, 'done', '2025-03-01', '2025-03-10', [['FR', 48, 2], ['IT', 42, 12]]), trip(2, 'done', '2025-05-01', '2025-05-10', [['FR', 48, 2], ['JP', 35, 139]])];
  expect(recapOf(same, 2025).longest?.title).toBe('T2');
});

test('days of a trip, both ends counted', () => {
  expect(daysOf({ startDate: '2025-03-01', endDate: '2025-03-01' })).toBe(1);
  expect(daysOf({ startDate: '2025-12-28', endDate: '2026-01-04' })).toBe(8);
  expect(daysOf({ startDate: '2025-03-01', endDate: null })).toBe(1);
});

import { wrapNames } from './recapImage.ts';

test('country names on the picture: what fits, then the count of the others', () => {
  const measure = (s: string) => s.length; // one px per character
  const more = (n: number) => `+${n}`;
  expect(wrapNames(['France', 'Italy'], measure, 40, 1, more)).toEqual(['France · Italy']);
  expect(wrapNames(['France', 'Italy', 'Japan', 'Peru'], measure, 20, 1, more)).toEqual(['France · Italy · +2']);
  expect(wrapNames(['France', 'Italy', 'Japan', 'Peru'], measure, 16, 2, more)).toEqual(['France · Italy', 'Japan · Peru']);
  expect(wrapNames([], measure, 16, 1, more)).toEqual([]);
});
