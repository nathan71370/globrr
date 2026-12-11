// Also bundled into the client (see client/src/shared.test.ts): keep this file and its imports free of
// Node-only modules (`node:*`, packages); relative imports of other such pure files only.
import { haversineKm } from './geo.ts';
import type { Stats, Trip } from './types.ts';

export type { Stats };

/** What a member has travelled so far: planned trips do not count. */
export function statsOf(trips: Trip[]): Stats {
  const counted = trips.filter((t) => t.state !== 'planned');
  const countries = new Set<string>();
  let km = 0;
  for (const t of counted) {
    t.steps.forEach((s, i) => {
      if (s.countryCode) countries.add(s.countryCode);
      const prev = t.steps[i - 1];
      if (prev) km += haversineKm(prev, s);
    });
  }
  return { trips: counted.length, countries: [...countries].sort(), km: Math.round(km) };
}
