// Replaying a trip: its route is drawn again on the globe one step at a time, the camera following.
import { haversineKm } from '../../server/src/geo.ts';
import type { Step, Trip } from './types.ts';

/** Time spent on each step, in ms: the flight to it, then a moment to read its name. */
export const REPLAY_STEP_MS = 2200;
/** How long the last step is held before the whole trip is shown again. */
export const REPLAY_END_MS = 1400;

/** The trips as the globe draws them during a replay: the replayed one stops after its first `shown` steps. */
export function replayTrips(trips: Trip[], tripId: number, shown: number): Trip[] {
  return trips.map((t) => (t.id === tripId ? { ...t, steps: t.steps.slice(0, Math.max(1, shown)) } : t));
}

/** How close the camera gets to a step: close after a short hop, further out after a long leg, so both ends stay in view. */
export function replayZoom(prev: Pick<Step, 'lat' | 'lng'> | undefined, step: Pick<Step, 'lat' | 'lng'>): number {
  if (!prev) return 5;
  const km = Math.max(1, haversineKm(prev, step));
  return Math.min(7, Math.max(2.2, 12.2 - Math.log2(km)));
}
