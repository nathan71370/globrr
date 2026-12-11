// Small pure rules of the trip editor.
import type { Lang } from './i18n.ts';

type Range = { min: string | undefined; max: string | undefined };
const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b) ?? undefined;
const sooner = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b) ?? undefined;

/** The days a step's date fields may take: inside the trip's dates when set, and leaving no earlier than arriving. */
export function stepBounds(
  trip: { startDate: string | null; endDate: string | null },
  step: { arriveDate: string | null; leaveDate: string | null },
): { arrive: Range; leave: Range } {
  return {
    arrive: { min: trip.startDate ?? undefined, max: sooner(step.leaveDate, trip.endDate) },
    leave: { min: later(step.arriveDate, trip.startDate), max: trip.endDate ?? undefined },
  };
}

/** The name of a step placed on the map, before it is renamed: "Step 3" for the third one. */
export const stepName = (index: number, lang: Lang): string => `${lang === 'fr' ? 'Étape' : 'Step'} ${index + 1}`;

/** A date field's value as the API wants it: an emptied field clears the date. */
export const dateInput = (value: string): string | null => value || null;
