// Calendar export: a trip's dates, its dated steps and its dated bookings as an iCalendar file (.ics), for the
// trip's owner only (bookings are private). All-day events: Globrr keeps days, not hours.
import type { Hono } from 'hono';
import type { Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { todayOf } from './dates.ts';
import { organizerOf } from './organizer.ts';
import { id, notFound, tripsOf } from './trips.ts';
import type { Booking, Trip } from './types.ts';

/** Text as iCalendar wants it: backslash, semicolon, comma and line breaks escaped. */
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

/** Lines longer than 75 bytes continue on the next line after a space (never inside a character). */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const compact = (date: string): string => date.replace(/-/g, '');
/** The day after `date` (an all-day event ends on the day after its last day). */
function dayAfter(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

type Event = { uid: string; summary: string; start: string; end: string; description?: string; url?: string | null; location?: string };

/** The .ics text of a trip: the trip itself, each step with an arrival day, each booking with a start day. */
export function tripCalendar(trip: Trip, bookings: Booking[], nowMs: number): string {
  const events: Event[] = [];
  const start = trip.startDate ?? trip.endDate;
  if (start) events.push({ uid: `trip-${trip.id}`, summary: trip.title, start, end: trip.startDate && trip.endDate ? trip.endDate : start, description: trip.notePublic.trim() || undefined });
  for (const s of trip.steps) {
    const a = s.arriveDate ?? s.leaveDate;
    if (!a) continue;
    events.push({ uid: `step-${s.id}`, summary: s.name, start: a, end: s.arriveDate && s.leaveDate ? s.leaveDate : a, description: [trip.title, s.note.trim()].filter(Boolean).join('\n'), location: `${s.lat.toFixed(5)},${s.lng.toFixed(5)}` });
  }
  for (const b of bookings) {
    const a = b.startDate ?? b.endDate;
    if (!a) continue;
    const step = trip.steps.find((s) => s.id === b.stepId);
    events.push({ uid: `booking-${b.id}`, summary: b.title, start: a, end: b.startDate && b.endDate ? b.endDate : a, description: [trip.title, step?.name, b.note.trim(), b.url].filter(Boolean).join('\n'), url: b.url });
  }
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Globrr//Trips//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(trip.title)}`];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@globrr`, `DTSTAMP:${stamp(nowMs)}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(dayAfter(e.end))}`, `SUMMARY:${esc(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    if (e.location) lines.push(`GEO:${e.location.replace(',', ';')}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** A file name made of the title's letters and digits. */
export const calendarFileName = (title: string): string => `${title.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'globrr'}.ics`;

export function registerCalendar(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  app.get('/api/trips/:id/calendar.ics', (c) => {
    const me = viewerOf(c).userId;
    const trip = tripsOf(db, me, todayOf(now())).find((t) => t.id === id(c.req.param('id')) && t.userId === me);
    if (!trip) return notFound(c);
    return c.body(tripCalendar(trip, organizerOf(db, trip.id).bookings, now()), 200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${calendarFileName(trip.title)}"`,
      'Cache-Control': 'private, no-store',
    });
  });
}
