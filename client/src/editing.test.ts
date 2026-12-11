import { describe, expect, test } from 'vitest';
import { checkDay, dateInput, leaveDate, leaveText, placeName, stepBounds, stepName } from './editing.ts';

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

describe('placeName', () => {
  test('a found place’s name fits the 120-unit limit the server counts', () => {
    expect(placeName('  Lisbon ')).toBe('Lisbon');
    expect(placeName('x'.repeat(200))).toHaveLength(120);
    // 119 units then a pair that would make 121: the pair is dropped whole, never cut in half
    const long = 'é'.repeat(119) + '😀😀';
    expect(placeName(long)).toBe('é'.repeat(119));
    expect(placeName(long).length).toBeLessThanOrEqual(120);
    // a pair that fits exactly stays
    expect(placeName('é'.repeat(118) + '😀😀')).toBe('é'.repeat(118) + '😀');
    // astral characters count two units each
    expect(placeName('😀'.repeat(100)).length).toBe(120);
  });
});

describe('checkDay', () => {
  test('inside, before or after the allowed days', () => {
    expect(checkDay('2025-04-05', '2025-04-02', '2025-04-24')).toBe('ok');
    expect(checkDay('2025-04-01', '2025-04-02', '2025-04-24')).toBe('early');
    expect(checkDay('2025-05-01', '2025-04-02', '2025-04-24')).toBe('late');
    expect(checkDay('2025-05-01', undefined, undefined)).toBe('ok');
    expect(checkDay(null, '2025-04-02', undefined)).toBe('ok');
  });
});

describe('leaveText', () => {
  test('what a text field still has to save when it goes away', () => {
    expect(leaveText('Lisbon', 'Lisbon', null, true)).toBeNull();
    expect(leaveText(' Porto ', 'Lisbon', null, true)).toBe('Porto');
    expect(leaveText('Porto', 'Lisbon', 'Porto', true)).toBeNull(); // already sent on blur
    expect(leaveText('   ', 'Lisbon', null, true)).toBeNull(); // a name cannot be empty
    expect(leaveText('', 'note', null, false)).toBe(''); // a note can
  });
});

describe('leaveDate', () => {
  test('what a date field still has to save when it goes away', () => {
    expect(leaveDate('2025-04-05', '2025-04-02', null)).toEqual({ value: '2025-04-05' });
    expect(leaveDate('2025-04-02', '2025-04-02', null)).toBeNull();
    expect(leaveDate('', '2025-04-02', null)).toEqual({ value: null });
    expect(leaveDate('2025-04-05', null, '2025-04-05')).toBeNull(); // already sent
    expect(leaveDate('2025-04-01', null, null, '2025-04-02')).toBeNull(); // out of bounds: not saved
    expect(leaveDate('0002-04-01', null, null)).toBeNull(); // not a whole date
  });
});
