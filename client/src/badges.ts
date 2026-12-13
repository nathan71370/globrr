// Badges: what a globe has earned. Worked out from the trips made or under way (planned ones do not count).
import type { CountryInfo, Trip } from './types.ts';
import { statsOf } from '../../server/src/stats.ts';

/** The continents that can be completed (those with sovereign countries to visit). */
export const BADGE_CONTINENTS = ['Europe', 'Asia', 'Africa', 'North America', 'South America', 'Oceania'] as const;
export const TEN = 10;

export type Badge =
  /** ten countries visited */
  | { kind: 'ten'; earned: boolean; have: number; of: number }
  /** a first trip with a step outside Europe: which one */
  | { kind: 'beyond'; earned: boolean; trip: { title: string; year: string | null } | null }
  /** every sovereign country of a continent visited */
  | { kind: 'continent'; continent: string; earned: boolean; have: number; of: number };

export function badgesOf(trips: Trip[], countries: CountryInfo[]): Badge[] {
  const byCode = new Map(countries.map((c) => [c.code, c]));
  const visited = new Set(statsOf(trips).countries);
  const ten: Badge = { kind: 'ten', earned: visited.size >= TEN, have: Math.min(visited.size, TEN), of: TEN };

  // the first trip (by its start; undated ones last) with a step in a known country that is not in Europe
  const far = trips
    .filter((t) => t.state !== 'planned' && t.steps.some((s) => { const c = s.countryCode ? byCode.get(s.countryCode) : undefined; return !!c && c.continent !== 'Europe'; }))
    .sort((a, b) => (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999') || a.id - b.id)[0];
  const beyond: Badge = { kind: 'beyond', earned: !!far, trip: far ? { title: far.title, year: far.startDate ? far.startDate.slice(0, 4) : null } : null };

  const continents = BADGE_CONTINENTS.map((continent): Badge => {
    const all = countries.filter((c) => c.sovereign && c.continent === continent);
    const have = all.filter((c) => visited.has(c.code)).length;
    return { kind: 'continent', continent, earned: all.length > 0 && have === all.length, have, of: all.length };
  });
  return [ten, beyond, ...continents];
}
