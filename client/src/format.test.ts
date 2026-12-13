import { describe, expect, test } from 'vitest';
import { ago, count, dateRange, duration, yearOf } from './format.ts';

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

describe('ago', () => {
  const now = Date.UTC(2026, 11, 13, 12);
  const MIN = 60_000, H = 60 * MIN, D = 24 * H;
  test('from a moment to years, in each language', () => {
    expect(ago(now - 20_000, now, 'fr-FR')).toBe('à l’instant');
    expect(ago(now + 5_000, now, 'en-GB')).toBe('just now');
    expect(norm(ago(now - 5 * MIN, now, 'fr-FR'))).toBe('il y a 5 minutes');
    expect(norm(ago(now - 3 * H, now, 'en-GB'))).toBe('3 hours ago');
    expect(norm(ago(now - D, now, 'fr-FR'))).toBe('hier');
    expect(norm(ago(now - 12 * D, now, 'en-GB'))).toBe('12 days ago');
    expect(norm(ago(now - 70 * D, now, 'fr-FR'))).toBe('il y a 2 mois');
    expect(norm(ago(now - 800 * D, now, 'en-GB'))).toBe('2 years ago');
  });
});

describe('duration', () => {
  test('minutes, hours, days', () => {
    expect(duration(45, 'fr-FR')).toBe('45 min');
    expect(duration(120, 'fr-FR')).toBe('2 h');
    expect(duration(125, 'en-GB')).toBe('2 h 05');
    expect(duration(76 * 60, 'fr-FR')).toBe('3 j 4 h');
    expect(duration(72 * 60, 'en-GB')).toBe('3 d');
  });
});
