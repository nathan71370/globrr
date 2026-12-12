import { describe, expect, it } from 'vitest';
import { globrrLayers, pinsToGeoJSON, PIN_LAYERS } from './globeLayers.ts';

describe('idea pins', () => {
  const pins = [{ lat: 64.1, lng: -21.9, label: 'Reykjavik' }, { lat: -8.4, lng: 115.2, label: 'Bali' }];

  it('numbers the pins from 1, in order, with the chosen one marked', () => {
    const fc = pinsToGeoJSON(pins, 1);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { pin: 0, n: 1, label: 'Reykjavik', selected: false },
      { pin: 1, n: 2, label: 'Bali', selected: true },
    ]);
    expect(fc.features[0]!.geometry).toEqual({ type: 'Point', coordinates: [-21.9, 64.1] });
  });

  it('marks none when nothing is chosen', () => {
    expect(pinsToGeoJSON(pins, null).features.every((f) => f.properties?.selected === false)).toBe(true);
    expect(pinsToGeoJSON([], null).features).toEqual([]);
  });

  it('draws the pins above everything else, the clickable layer included', () => {
    for (const theme of ['light', 'dark'] as const) {
      const ids = globrrLayers(theme).map((l) => l.id);
      for (const id of [...PIN_LAYERS, 'pin-numbers', 'pin-names']) expect(ids).toContain(id);
      expect(ids.slice(-3)).toEqual(['pin-dots', 'pin-numbers', 'pin-names']);
    }
  });
});
