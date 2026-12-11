import { expect, test } from 'vitest';
import { resolveTheme, revealRadius } from './theme.ts';

test('resolveTheme: the saved choice beats the device setting', () => {
  expect(resolveTheme('light', true)).toBe('light');
  expect(resolveTheme('dark', false)).toBe('dark');
});

test('resolveTheme: without a choice (or with an unknown value), follow the device', () => {
  expect(resolveTheme(null, true)).toBe('dark');
  expect(resolveTheme(null, false)).toBe('light');
  expect(resolveTheme('violet', false)).toBe('light');
});

test('revealRadius: the circle growing from the button reaches the farthest corner', () => {
  expect(revealRadius(1000, 0, 1000, 600)).toBeCloseTo(Math.hypot(1000, 600));
  expect(revealRadius(500, 300, 1000, 600)).toBeCloseTo(Math.hypot(500, 300));
});
