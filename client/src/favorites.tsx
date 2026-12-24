// Favourites: the steps a trip's owner marked with a heart, to know what to recommend or where to go back.
import type { Step, Trip } from './types.ts';

export type Favorite = { trip: Trip; step: Step };

/** The favourite steps of these trips, in the trips' order then the steps'. */
export function favoriteSteps(trips: Trip[]): Favorite[] {
  return trips.flatMap((trip) => trip.steps.filter((s) => s.favorite).map((step) => ({ trip, step })));
}

/** These trips with their favourite steps only; a trip without one is left out. What the globe shows when filtered. */
export function favoriteTrips(trips: Trip[]): Trip[] {
  return trips.flatMap((t) => {
    const steps = t.steps.filter((s) => s.favorite);
    return steps.length ? [{ ...t, steps }] : [];
  });
}

/** A heart: filled when `on`, outlined otherwise. */
export const Heart = ({ on = false }: { on?: boolean }) => (
  <svg className="heart" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" data-on={on || undefined}>
    <path d="M8 13.6 2.9 8.7a3.2 3.2 0 0 1 4.5-4.5l.6.6.6-.6a3.2 3.2 0 0 1 4.5 4.5L8 13.6Z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);
