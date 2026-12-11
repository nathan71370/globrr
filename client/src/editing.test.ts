import { describe, expect, test } from 'vitest';
import { dateInput, stepBounds, stepName } from './editing.ts';

const trip = (startDate: string | null, endDate: string | null) => ({ startDate, endDate });
const step = (arriveDate: string | null, leaveDate: string | null) => ({ arriveDate, leaveDate });

describe('stepBounds', () => {
  test('no dates anywhere: no bounds', () => {
    expect(stepBounds(trip(null, null), step(null, null))).toEqual({ arrive: { min: undefined, max: undefined }, leave: { min: undefined, max: undefined } });
  });
  test('the trip’s dates bound both days', () => {
    expect(stepBounds(trip('2025-04-02', '2025-04-24'), step(null, null))).toEqual({
      arrive: { min: '2025-04-02', max: '2025-04-24' }, leave: { min: '2025-04-02', max: '2025-04-24' },
    });
  });
  test('leaving cannot come before arriving, and the other way round', () => {
    expect(stepBounds(trip('2025-04-02', '2025-04-24'), step('2025-04-08', '2025-04-14'))).toEqual({
      arrive: { min: '2025-04-02', max: '2025-04-14' }, leave: { min: '2025-04-08', max: '2025-04-24' },
    });
    expect(stepBounds(trip(null, null), step('2025-04-08', null)).leave.min).toBe('2025-04-08');
  });
  test('a start alone bounds from below only', () => {
    expect(stepBounds(trip('2025-04-02', null), step(null, null))).toEqual({ arrive: { min: '2025-04-02', max: undefined }, leave: { min: '2025-04-02', max: undefined } });
  });
});

describe('stepName', () => {
  test('a placed step is named after its position', () => {
    expect(stepName(0, 'en')).toBe('Step 1');
    expect(stepName(2, 'fr')).toBe('Étape 3');
  });
});

describe('dateInput', () => {
  test('an emptied date field clears the date', () => {
    expect(dateInput('')).toBeNull();
    expect(dateInput('2025-04-02')).toBe('2025-04-02');
  });
});
