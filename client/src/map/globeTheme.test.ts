import { expect, test } from 'vitest';
import { globrrLayers, themePaint } from './globeLayers.ts';
import { mapStyle } from './style.ts';

// A theme switch repaints the layers in place instead of loading a new style (which would drop the
// sources and fetch the TileJSON and every tile again).
test('a theme switch repaints every layer that has a colour, base map and Globrr’s own', () => {
  const ops = themePaint('dark', mapStyle('dark', 'https://tiles.example/planet'));
  const layers = new Set(ops.map((o) => o.layer));
  for (const l of mapStyle('dark', 'https://tiles.example/planet').layers) if (l.paint) expect(layers).toContain(l.id);
  for (const l of globrrLayers('dark')) expect(layers).toContain(l.id);
  expect(ops).toContainEqual({ layer: 'water', prop: 'fill-color', value: '#0e0e0e' });
  expect(ops).toContainEqual({ layer: 'trip-lines', prop: 'line-color', value: '#ffffff' });
});

test('the two themes differ, and both repaint the same properties', () => {
  const style = (t: 'light' | 'dark') => mapStyle(t, 'https://tiles.example/planet');
  const light = themePaint('light', style('light'));
  const dark = themePaint('dark', style('dark'));
  expect(light.map((o) => `${o.layer}/${o.prop}`)).toEqual(dark.map((o) => `${o.layer}/${o.prop}`));
  expect(light).not.toEqual(dark);
});

test('without tiles, only the background and Globrr’s layers are repainted', () => {
  const ops = themePaint('light', mapStyle('light', null));
  expect(ops.some((o) => o.layer === 'water')).toBe(false);
  expect(ops.some((o) => o.layer === 'background')).toBe(true);
});
