// "On this day": the steps of past trips one was at on today's date, some years ago.
import type { Step, Trip } from './types.ts';

export type Memory = { trip: Trip; step: Step; years: number };

/** How many cards the home shows at most. */
export const MEMORIES_MAX = 3;

/**
 * The steps of finished trips whose dates cover today's day and month in an earlier year, nearest year first, one per
 * year gone by. A step counts from the day one arrived to the day one left (the arrival day alone without a leaving
 * date); when two steps of a trip share the day (left one, reached the other), the one reached is kept. A step
 * that spans several years counts once, for its most recent one. 29 February only comes back on a 29 February.
 */
export function onThisDay(trips: Trip[], today: string): Memory[] {
  const year = Number(today.slice(0, 4));
  const monthDay = today.slice(4);
  const byYears = new Map<number, Memory & { arrived: string }>();
  for (const trip of trips) {
    if (trip.state !== 'done') continue;
    for (const step of trip.steps) {
      if (!step.arriveDate) continue;
      const leave = step.leaveDate && step.leaveDate >= step.arriveDate ? step.leaveDate : step.arriveDate;
      for (let y = Math.min(year - 1, Number(leave.slice(0, 4))); y >= Number(step.arriveDate.slice(0, 4)); y--) {
        const day = `${String(y).padStart(4, '0')}${monthDay}`;
        if (day < step.arriveDate || day > leave) continue;
        const years = year - y;
        const held = byYears.get(years);
        if (!held || step.arriveDate > held.arrived) byYears.set(years, { trip, step, years, arrived: step.arriveDate });
        break;
      }
    }
  }
  return [...byYears.values()].sort((a, b) => a.years - b.years).slice(0, MEMORIES_MAX).map(({ trip, step, years }) => ({ trip, step, years }));
}
