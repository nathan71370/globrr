// Dates and numbers written for the current language (fr-FR / en-GB, see i18n.ts).
import { locale } from './i18n.ts';

/** `YYYY-MM-DD` read as a calendar day, whatever the device time zone. */
const day = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const dayFmt = (loc: string) => new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "3 – 17 mars 2025", "28 Feb – 3 Mar 2025", or a single day; `null` without any date. */
export function dateRange(start: string | null, end: string | null, loc = locale()): string | null {
  const a = start ?? end;
  if (!a) return null;
  const b = start && end ? end : a;
  return a === b ? dayFmt(loc).format(day(a)) : dayFmt(loc).formatRange(day(a), day(b));
}

/** Whole numbers with the language's thousands separator: "48 200" / "48,200". */
export const count = (n: number, loc = locale()): string => new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(n);

/** The year of a `YYYY-MM-DD` date. */
export const yearOf = (date: string): string => date.slice(0, 4);

/** How long ago, in words: "il y a 3 jours", "yesterday", "2 months ago"; "à l’instant" / "just now" under a minute. */
export function ago(at: number, now: number, loc = locale()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return loc.startsWith('fr') ? 'à l’instant' : 'just now';
  const f = new Intl.RelativeTimeFormat(loc, { numeric: 'auto' });
  if (s < 3600) return f.format(-Math.floor(s / 60), 'minute');
  if (s < 86_400) return f.format(-Math.floor(s / 3600), 'hour');
  const d = Math.floor(s / 86_400);
  if (d < 30) return f.format(-d, 'day');
  if (d < 365) return f.format(-Math.floor(d / 30), 'month');
  return f.format(-Math.floor(d / 365), 'year');
}

/** A travel time: "45 min", "2 h", "2 h 05", "3 j 4 h" / "3 d 4 h" past two days. */
export function duration(minutes: number, loc = locale()): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  if (h >= 48) return `${Math.floor(h / 24)} ${loc.startsWith('fr') ? 'j' : 'd'}${h % 24 ? ` ${h % 24} h` : ''}`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
