import { expect, test } from 'vitest';
import { resolveTheme, revealRadius } from './theme.ts';

test('resolveTheme : le choix enregistré passe avant le réglage de l’appareil', () => {
  expect(resolveTheme('light', true)).toBe('light');
  expect(resolveTheme('dark', false)).toBe('dark');
});

test('resolveTheme : sans choix (ou avec une valeur inconnue), on suit l’appareil', () => {
  expect(resolveTheme(null, true)).toBe('dark');
  expect(resolveTheme(null, false)).toBe('light');
  expect(resolveTheme('violet', false)).toBe('light');
});

test('revealRadius : le cercle parti du bouton atteint le coin le plus éloigné', () => {
  expect(revealRadius(1000, 0, 1000, 600)).toBeCloseTo(Math.hypot(1000, 600));
  expect(revealRadius(500, 300, 1000, 600)).toBeCloseTo(Math.hypot(500, 300));
});
