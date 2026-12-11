export type TripState = 'done' | 'ongoing' | 'planned';

/** `YYYY-MM-DD` and a real calendar day. */
export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** The server's local calendar day (the container `TZ`, UTC by default). */
export function todayOf(nowMs: number): string {
  const d = new Date(nowMs);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** An end date alone decides nothing; the last day still counts as ongoing. */
export function tripState(start: string | null, end: string | null, today: string): TripState {
  if (!start || start > today) return 'planned';
  return (end ?? start) >= today ? 'ongoing' : 'done';
}
