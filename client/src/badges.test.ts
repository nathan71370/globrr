import { expect, test } from 'vitest';
import { badgesOf } from './badges.ts';
import type { CountryInfo, Trip } from './types.ts';

const country = (code: string, continent: string, sovereign = true): CountryInfo => ({ code, nameFr: code, nameEn: code, sovereign, continent, point: [0, 0], box: [[0, 0], [1, 1]] });
const trip = (id: number, state: Trip['state'], startDate: string | null, codes: (string | null)[]): Trip => ({
  id, userId: 1, companions: [], title: `T${id}`, startDate, endDate: null, state, notePublic: '', albumUrl: null, library: false,
  steps: codes.map((countryCode, i) => ({ id: id * 10 + i, name: 'S', lat: 0, lng: 0, countryCode, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false })),
});
const LIST = [
  country('FR', 'Europe'), country('IT', 'Europe'), country('GI', 'Europe', false),
  country('AU', 'Oceania'), country('NZ', 'Oceania'), country('JP', 'Asia'), country('PE', 'South America'),
  ...'ABCDEFGH'.split('').map((x) => country(`A${x}`, 'Africa')),
];
const find = (trips: Trip[], kind: string, continent?: string) => badgesOf(trips, LIST).find((b) => b.kind === kind && (!continent || (b.kind === 'continent' && b.continent === continent)))!;

test('ten countries: counted up to ten, planned trips left out', () => {
  expect(find([trip(1, 'done', '2024-01-01', ['FR', 'IT']), trip(2, 'planned', '2027-01-01', ['JP'])], 'ten')).toEqual({ kind: 'ten', earned: false, have: 2, of: 10 });
  const many = [trip(1, 'done', '2024-01-01', ['FR', 'IT', 'JP', 'AA', 'AB', 'AC', 'AD', 'AE', 'AF', 'AG', 'AH'])];
  expect(find(many, 'ten')).toEqual({ kind: 'ten', earned: true, have: 10, of: 10 });
});

test('first trip outside Europe: the earliest one with a step elsewhere', () => {
  expect(find([trip(1, 'done', '2024-01-01', ['FR', null])], 'beyond')).toEqual({ kind: 'beyond', earned: false, trip: null });
  const trips = [trip(1, 'done', '2025-05-01', ['PE']), trip(2, 'done', '2023-02-01', ['FR', 'JP']), trip(3, 'done', null, ['AU']), trip(4, 'planned', '2020-01-01', ['NZ'])];
  expect(find(trips, 'beyond')).toEqual({ kind: 'beyond', earned: true, trip: { title: 'T2', year: '2023' } });
  expect(find([trip(3, 'done', null, ['AU'])], 'beyond')).toEqual({ kind: 'beyond', earned: true, trip: { title: 'T3', year: null } });
  // a code the list does not know says nothing about the continent
  expect(find([trip(1, 'done', '2024-01-01', ['ZZ'])], 'beyond').earned).toBe(false);
});

test('a continent is completed with all its sovereign countries', () => {
  const trips = [trip(1, 'done', '2024-01-01', ['FR', 'IT', 'AU'])];
  expect(find(trips, 'continent', 'Europe')).toEqual({ kind: 'continent', continent: 'Europe', earned: true, have: 2, of: 2 });
  expect(find(trips, 'continent', 'Oceania')).toEqual({ kind: 'continent', continent: 'Oceania', earned: false, have: 1, of: 2 });
  expect(find(trips, 'continent', 'North America')).toEqual({ kind: 'continent', continent: 'North America', earned: false, have: 0, of: 0 });
  expect(badgesOf(trips, LIST).map((b) => b.kind)).toEqual(['ten', 'beyond', 'continent', 'continent', 'continent', 'continent', 'continent', 'continent']);
});
