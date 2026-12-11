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

const MAX_NAME = 120;
/** A found place's name as a step name: trimmed and cut to the server's 120 UTF-16 units (never through a surrogate pair). */
export function placeName(name: string): string {
  let out = '';
  for (const ch of name.trim()) {
    if (out.length + ch.length > MAX_NAME) break;
    out += ch;
  }
  return out.trim();
}

/** Whether a day (`YYYY-MM-DD`, or none) is inside the allowed days. */
export function checkDay(day: string | null, min: string | undefined, max: string | undefined): 'ok' | 'early' | 'late' {
  if (!day) return 'ok';
  if (min && day < min) return 'early';
  if (max && day > max) return 'late';
  return 'ok';
}

/**
 * What a text field still has to save when it goes away without a blur (Back, the tab bar, Done):
 * `null` when nothing (unchanged, already sent, or an empty required text).
 */
export function leaveText(draft: string, value: string, sent: string | null, required: boolean): string | null {
  const v = required ? draft.trim() : draft;
  if ((required && !v) || v === value || v === sent) return null;
  return v;
}

const WHOLE_DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/;
/** The same for a date field; a partly typed or out-of-bounds day is not saved. */
export function leaveDate(draft: string, value: string | null, sent: string | null, min?: string, max?: string): { value: string | null } | null {
  const v = dateInput(draft);
  if (v === value || (v !== null && v === sent)) return null;
  if (v !== null && (!WHOLE_DAY.test(v) || checkDay(v, min, max) !== 'ok')) return null;
  return { value: v };
}
