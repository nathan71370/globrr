import { expect, test } from 'vitest';
import { compareGlobes } from './compare.ts';
import type { Trip } from './types.ts';

const trip = (id: number, state: Trip['state'], codes: (string | null)[]): Trip => ({
  id, userId: 1, companions: [], title: `T${id}`, startDate: null, endDate: null, state, notePublic: '', albumUrl: null, library: false,
  steps: codes.map((countryCode, i) => ({ id: id * 10 + i, name: 'S', lat: 0, lng: 0, countryCode, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false })),
});

test('the countries only I have, only they have, and both; planned trips do not count', () => {
  const mine = [trip(1, 'done', ['JP', 'FR', null]), trip(2, 'planned', ['PE']), trip(3, 'ongoing', ['IT'])];
  const theirs = [trip(4, 'done', ['FR', 'US', 'CA']), trip(5, 'planned', ['JP'])];
  expect(compareGlobes(mine, theirs)).toEqual({ mine: ['IT', 'JP'], theirs: ['CA', 'US'], both: ['FR'] });
  expect(compareGlobes([], [])).toEqual({ mine: [], theirs: [], both: [] });
});
