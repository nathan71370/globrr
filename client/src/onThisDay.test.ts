import { describe, expect, test } from 'vitest';
import { onThisDay } from './onThisDay.ts';
import type { Step, Trip, TripState } from './types.ts';

let n = 0;
const step = (name: string, arriveDate: string | null, leaveDate: string | null = null): Step => ({ id: ++n, name, arriveDate, leaveDate }) as Step;
const trip = (id: number, steps: Step[], state: TripState = 'done'): Trip => ({ id, userId: 1, companions: [], title: `T${id}`, startDate: null, endDate: null, state, notePublic: '', albumUrl: null, library: false, steps });

describe('onThisDay', () => {
  test('a step of a past trip that covers today’s date, with the years gone by', () => {
    const lisbon = step('Lisbonne', '2023-12-19', '2023-12-23');
    const r = onThisDay([trip(1, [step('Porto', '2023-12-15', '2023-12-19'), lisbon])], '2026-12-21');
    expect(r).toHaveLength(1);
    expect(r[0].step).toBe(lisbon);
    expect(r[0].trip.id).toBe(1);
    expect(r[0].years).toBe(3);
  });
  test('the arrival and leaving days count; the days around do not', () => {
    const t = [trip(1, [step('Rome', '2024-05-02', '2024-05-04')])];
    expect(onThisDay(t, '2026-05-01')).toEqual([]);
    expect(onThisDay(t, '2026-05-02')).toHaveLength(1);
    expect(onThisDay(t, '2026-05-04')).toHaveLength(1);
    expect(onThisDay(t, '2026-05-05')).toEqual([]);
  });
  test('without a leaving date, the arrival day alone; undated steps never count', () => {
    const t = [trip(1, [step('Oslo', '2022-07-10'), step('Bergen', null)])];
    expect(onThisDay(t, '2026-07-10').map((m) => m.step.name)).toEqual(['Oslo']);
    expect(onThisDay(t, '2026-07-11')).toEqual([]);
  });
  test('the day one left a step and reached the next: the one reached', () => {
    const r = onThisDay([trip(1, [step('Porto', '2023-12-15', '2023-12-19'), step('Lisbonne', '2023-12-19', '2023-12-23')])], '2026-12-19');
    expect(r.map((m) => m.step.name)).toEqual(['Lisbonne']);
  });
  test('this year, planned and ongoing trips are left out', () => {
    expect(onThisDay([trip(1, [step('A', '2026-03-01', '2026-03-05')])], '2026-03-02')).toEqual([]);
    expect(onThisDay([trip(1, [step('A', '2025-03-01', '2025-03-05')], 'planned'), trip(2, [step('B', '2025-03-01', '2025-03-05')], 'ongoing')], '2026-03-02')).toEqual([]);
  });
  test('one card per year gone by, nearest first, three at most', () => {
    const trips = [2020, 2024, 2021, 2023, 2024].map((y, i) => trip(i + 1, [step(`S${y}-${i}`, `${y}-08-01`, `${y}-08-0${i + 2}`)]));
    const r = onThisDay(trips, '2026-08-02');
    expect(r.map((m) => m.years)).toEqual([2, 3, 5]);
  });
  test('a stay across New Year counts in the right year; a long stay counts once, for its last year', () => {
    const t = [trip(1, [step('Vienne', '2023-12-28', '2024-01-03')])];
    expect(onThisDay(t, '2026-12-30').map((m) => m.years)).toEqual([3]);
    expect(onThisDay(t, '2026-01-02').map((m) => m.years)).toEqual([2]);
    expect(onThisDay([trip(2, [step('Tokyo', '2022-01-01', '2024-06-30')])], '2026-03-01').map((m) => m.years)).toEqual([2]);
  });
  test('29 February only comes back on a 29 February', () => {
    const t = [trip(1, [step('Nice', '2024-02-29')])];
    expect(onThisDay(t, '2027-02-28')).toEqual([]);
    expect(onThisDay(t, '2027-03-01')).toEqual([]);
    expect(onThisDay(t, '2028-02-29').map((m) => m.years)).toEqual([4]);
  });
});
