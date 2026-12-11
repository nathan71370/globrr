import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepName, titleOf } from './present.ts';
import type { TripProposal } from './group.ts';

const step = (city: string | null, country: string | null) => ({ lat: 1.234, lng: 5.678, city, country, arrive: '2025-04-02', leave: '2025-04-03', photos: 5 });
const trip = (steps: ReturnType<typeof step>[]): TripProposal => ({ start: '2025-04-02', end: '2025-04-09', photos: 30, days: 8, minor: false, steps });

test('step names: city, else country, else coordinates; cut by characters, never inside an emoji', () => {
  assert.equal(stepName(step('Tokyo', 'JP'), 'fr'), 'Tokyo');
  assert.equal(stepName(step(null, 'JP'), 'fr'), 'Japon');
  assert.equal(stepName(step(null, null), 'en'), '1.23, 5.68');
  const name = stepName(step(`${'a'.repeat(119)}😀b`, null), 'en');
  assert.equal(name, `${'a'.repeat(119)}😀`);
});

test('titles: first two countries, then +N, then month and year; no country: the month alone, capitalised', () => {
  assert.equal(titleOf(trip([step('Tokyo', 'JP'), step('Seoul', 'KR'), step('Taipei', 'TW'), step('Osaka', 'JP')]), 'en'), 'Japan, South Korea +1 — April 2025');
  assert.equal(titleOf(trip([step(null, null)]), 'fr'), 'Avril 2025');
});
