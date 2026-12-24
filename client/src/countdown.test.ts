import { describe, expect, test } from 'vitest';
import { localToday, nextTrip } from './countdown.ts';
import type { Trip } from './types.ts';

const trip = (id: number, startDate: string | null): Trip => ({ id, userId: 1, companions: [], title: `T${id}`, startDate, endDate: null, state: 'planned', notePublic: '', albumUrl: null, library: false, steps: [] });

describe('nextTrip', () => {
  test('the soonest trip ahead, with the days left', () => {
    const r = nextTrip([trip(1, '2027-03-01'), trip(2, '2026-12-25'), trip(3, null), trip(4, '2026-01-01')], '2026-12-13');
    expect(r?.trip.id).toBe(2);
    expect(r?.days).toBe(12);
  });
  test('a trip starting today or before is not ahead; undated ones never count', () => {
    expect(nextTrip([trip(1, '2026-12-13'), trip(2, '2026-12-01'), trip(3, null)], '2026-12-13')).toBeNull();
  });
  test('tomorrow is one day, across a month and a leap day', () => {
    expect(nextTrip([trip(1, '2027-01-01')], '2026-12-31')?.days).toBe(1);
    expect(nextTrip([trip(1, '2028-03-01')], '2028-02-28')?.days).toBe(2);
  });
});

test('localToday writes the device day', () => {
  expect(localToday(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});
