import { describe, expect, test } from 'vitest';
import { count, dateRange, yearOf } from './format.ts';

const norm = (s: string | null) => s?.replace(/[   ]/g, ' ');

describe('dateRange', () => {
  test('nothing without dates', () => {
    expect(dateRange(null, null, 'en-GB')).toBeNull();
  });
  test('a single day', () => {
    expect(norm(dateRange('2025-03-03', null, 'en-GB'))).toBe('3 Mar 2025');
    expect(norm(dateRange('2025-03-03', '2025-03-03', 'fr-FR'))).toBe('3 mars 2025');
    expect(norm(dateRange(null, '2025-03-03', 'en-GB'))).toBe('3 Mar 2025');
  });
  test('a range in each language', () => {
    expect(norm(dateRange('2025-03-03', '2025-03-17', 'en-GB'))).toBe('3 – 17 Mar 2025');
    expect(norm(dateRange('2025-03-03', '2025-03-17', 'fr-FR'))).toBe('3–17 mars 2025');
  });
  test('the calendar day does not shift with the time zone', () => {
    expect(norm(dateRange('2025-01-01', null, 'en-GB'))).toBe('1 Jan 2025');
  });
});

describe('count', () => {
  test('thousands separator follows the language', () => {
    expect(norm(count(48200, 'fr-FR'))).toBe('48 200');
    expect(count(48200, 'en-GB')).toBe('48,200');
  });
});

test('yearOf', () => {
  expect(yearOf('2024-07-14')).toBe('2024');
});
