// The countdown of the home screen: the next trip to leave, and in how many days.
import type { Trip } from './types.ts';

const dayNumber = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

/** The device's calendar day, as `YYYY-MM-DD`. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(now.getFullYear()).padStart(4, '0')}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** The trip that starts soonest after `today` (dated ones only), with the days left; `null` when none is ahead. */
export function nextTrip(trips: Trip[], today: string): { trip: Trip; days: number } | null {
  let best: Trip | null = null;
  for (const t of trips) {
    if (!t.startDate || t.startDate <= today) continue;
    if (!best || t.startDate < best.startDate!) best = t;
  }
  return best ? { trip: best, days: dayNumber(best.startDate!) - dayNumber(today) } : null;
}
