import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { expect, test } from 'vitest';
import { mapStyle } from './style.ts';

test('style is valid in both themes and has no colour', () => {
  for (const theme of ['light', 'dark'] as const) {
    const s = mapStyle(theme, 'https://t.test/planet');
    expect(validateStyleMin(s)).toEqual([]);
    expect((s.sources.openmaptiles as any).url).toBe('https://t.test/planet');
    expect(s.projection).toEqual({ type: 'globe' });
    const hexes = JSON.stringify(s).match(/#[0-9a-f]{6}/gi) ?? [];
    expect(hexes.length).toBeGreaterThan(5);
    for (const hex of hexes) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(12); // neutral greys only
    }
  }
});

test('fonts come from the given glyphs address', () => {
  expect(mapStyle('light', 'https://t.test/planet', 'https://f.test/{fontstack}/{range}.pbf').glyphs).toBe('https://f.test/{fontstack}/{range}.pbf');
});

test('without a tile server, only the background is left', () => {
  const s = mapStyle('light', null);
  expect(validateStyleMin(s)).toEqual([]);
  expect(s.sources).toEqual({});
  expect(s.layers.map((l) => l.id)).toEqual(['background']);
  expect(s.projection).toEqual({ type: 'globe' });
});

test('land reads slightly different from water, and layers come in drawing order', () => {
  for (const theme of ['light', 'dark'] as const) {
    const s = mapStyle(theme, 'https://t.test/planet');
    const paint = (id: string) => (s.layers.find((l) => l.id === id) as any).paint;
    expect(paint('background')['background-color']).not.toBe(paint('water')['fill-color']);
    const ids = s.layers.map((l) => l.id);
    expect(ids.indexOf('background')).toBeLessThan(ids.indexOf('water'));
    expect(ids.indexOf('water')).toBeLessThan(ids.indexOf('boundary-country'));
    expect(ids.indexOf('boundary-country')).toBeLessThan(ids.indexOf('roads'));
    expect((s.layers.find((l) => l.id === 'roads') as any).minzoom).toBe(5);
    expect((s.layers.find((l) => l.id === 'place-labels') as any).minzoom).toBe(3);
    expect(s.glyphs).toBe('https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf');
  }
});
