// The year in review: what one travelled in a calendar year, from the trips that started that year.
import type { Trip } from './types.ts';
import { statsOf } from '../../server/src/stats.ts';

export type Recap = {
  year: number;
  trips: number;
  /** Country codes of the year's steps, sorted. */
  countries: string[];
  km: number;
  /** The trip that lasted the most days (the most kilometres between equals); null in a year without a trip. */
  longest: { title: string; days: number; km: number } | null;
};

const DAY = 86_400_000;
const yearOfTrip = (t: Trip): number | null => (t.state !== 'planned' && t.startDate ? Number(t.startDate.slice(0, 4)) : null);
/** Days of a trip, both ends counted; one day without an end date. */
export const daysOf = (t: Pick<Trip, 'startDate' | 'endDate'>): number =>
  (t.startDate && t.endDate ? Math.max(0, Math.round((Date.parse(t.endDate) - Date.parse(t.startDate)) / DAY)) + 1 : 1);

/** The years that have something to look back on (a dated trip made or under way), newest first. */
export function recapYears(trips: Trip[]): number[] {
  return [...new Set(trips.map(yearOfTrip).filter((y): y is number => y !== null))].sort((a, b) => b - a);
}

export function recapOf(trips: Trip[], year: number): Recap {
  const mine = trips.filter((t) => yearOfTrip(t) === year);
  const s = statsOf(mine);
  let longest: Recap['longest'] = null;
  for (const t of mine) {
    const c = { title: t.title, days: daysOf(t), km: statsOf([t]).km };
    if (!longest || c.days > longest.days || (c.days === longest.days && c.km > longest.km)) longest = c;
  }
  return { year, trips: s.trips, countries: s.countries, km: s.km, longest };
}
