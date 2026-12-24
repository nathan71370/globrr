import type { Context, Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { body, fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { normalizeAlbumUrl } from './albums/detect.ts';
import { hasLibrary } from './library.ts';
import { countryAt } from './countries.ts';
import { isDate, todayOf, tripState } from './dates.ts';
import { m } from './i18n.ts';
import { ensureRoutes, keptRoute, ROAD_MODES, TRANSPORT_MODES } from './routes.ts';
import type { MemberSummary, Step, TransportMode, Trip } from './types.ts';

type Row = Record<string, any>;
/** Longest trip title or step name. */
export const MAX_NAME = 120;
const MAX_NOTE = 5000;

const stepOf = (r: Row): Step => ({ id: r.id, name: r.name, lat: r.lat, lng: r.lng, countryCode: r.country_code, arriveDate: r.arrive_date, leaveDate: r.leave_date, note: r.note, albumUrl: r.album_url ?? null, transport: r.transport ?? null, transportMinutes: r.transport_minutes ?? null, route: null, favorite: !!r.favorite });
/** The steps of a trip in order, each road leg with its kept route. */
function stepsOf(db: DatabaseSync, rows: Row[]): Step[] {
  const steps = rows.map(stepOf);
  steps.forEach((s, i) => { if (i > 0 && s.transport && ROAD_MODES.has(s.transport)) s.route = keptRoute(db, steps[i - 1], s)?.line ?? null; });
  return steps;
}
const tripOf = (r: Row, steps: Step[], companions: number[], today: string, library: boolean): Trip => ({
  id: r.id, userId: r.user_id, companions, title: r.title, startDate: r.start_date, endDate: r.end_date,
  state: tripState(r.start_date, r.end_date, today), notePublic: r.note_public, albumUrl: r.album_url ?? null, library, steps,
});

function loadTrips(db: DatabaseSync, rows: Row[], today: string): Trip[] {
  const steps = db.prepare('SELECT * FROM steps WHERE trip_id = ? ORDER BY position, id');
  const companions = db.prepare('SELECT user_id FROM trip_members WHERE trip_id = ? ORDER BY user_id');
  const linked = new Map<number, boolean>();
  const library = (userId: number) => linked.get(userId) ?? (linked.set(userId, hasLibrary(db, userId)), linked.get(userId)!);
  return rows.map((r) => tripOf(r, stepsOf(db, steps.all(r.id) as Row[]), (companions.all(r.id) as Row[]).map((x) => x.user_id as number), today, library(r.user_id)));
}

/** A member's trips, their own and those they were on: dated ones by start date descending, then undated ones, newest first. */
export function tripsOf(db: DatabaseSync, userId: number, today: string): Trip[] {
  const rows = db.prepare(`SELECT * FROM trips WHERE user_id = ? OR id IN (SELECT trip_id FROM trip_members WHERE user_id = ?)
    ORDER BY (start_date IS NULL), start_date DESC, created_at DESC, id DESC`).all(userId, userId) as Row[];
  return loadTrips(db, rows, today);
}

/** A request the API refuses with 400 and this message. */
export class Invalid extends Error {
  msg: ReturnType<typeof m>;
  constructor(msg: ReturnType<typeof m>) { super('invalid'); this.msg = msg; }
}
export const bad = (msg: ReturnType<typeof m>): never => { throw new Invalid(msg); };

export const has = (b: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(b, k);

export function text(v: unknown, label: ReturnType<typeof m>): string {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < 1 || s.length > MAX_NAME) bad(label);
  return s;
}
function note(v: unknown): string {
  if (typeof v !== 'string' || v.length > MAX_NOTE) bad(m(`La note est trop longue (${MAX_NOTE} caractères au plus).`, `The note is too long (${MAX_NOTE} characters at most).`));
  return v as string;
}
export function date(v: unknown): string | null {
  if (v === null) return null;
  if (!isDate(v)) bad(m('Date invalide.', 'Invalid date.'));
  return v as string;
}
function album(v: unknown): string | null {
  const url = normalizeAlbumUrl(v);
  if (url === undefined) bad(m('Le lien d’album doit être une adresse https:// de 500 caractères au plus.', 'The album link must be an https:// address of at most 500 characters.'));
  return url as string | null;
}
function coord(v: unknown, max: number, label: ReturnType<typeof m>): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > max) bad(label);
  return v as number;
}
const LAT = m('Latitude invalide.', 'Invalid latitude.');
const LNG = m('Longitude invalide.', 'Invalid longitude.');
const TITLE = m('Le titre doit faire entre 1 et 120 caractères.', 'The title must be 1 to 120 characters long.');
/** Most members that can be marked on one trip. */
export const MAX_COMPANIONS = 50;
const WHO = m('Les personnes du voyage doivent être d’autres membres de Globrr.', 'The people on the trip must be other members of Globrr.');
/** Longest leg: a month. */
export const MAX_TRANSPORT_MINUTES = 31 * 24 * 60;
function transport(v: unknown): TransportMode | null {
  if (v === null) return null;
  if (typeof v !== 'string' || !(TRANSPORT_MODES as readonly string[]).includes(v)) bad(m('Mode de transport inconnu.', 'Unknown means of transport.'));
  return v as TransportMode;
}
function minutes(v: unknown): number | null {
  if (v === null) return null;
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > MAX_TRANSPORT_MINUTES) bad(m('La durée du trajet est un nombre de minutes, un mois au plus.', 'The travel time is a number of minutes, a month at most.'));
  return v as number;
}
function flag(v: unknown): boolean {
  if (typeof v !== 'boolean') bad(m('Un coup de cœur se dit par vrai ou faux.', 'A favourite is said by true or false.'));
  return v as boolean;
}
const NAME = m('Le nom doit faire entre 1 et 120 caractères.', 'The name must be 1 to 120 characters long.');

export function checkRange(start: string | null, end: string | null) {
  if (start && end && end < start) bad(m('La fin ne peut pas précéder le début.', 'The end cannot be before the start.'));
}
function checkStay(arrive: string | null, leave: string | null) {
  if (arrive && leave && leave < arrive) bad(m('Le départ ne peut pas précéder l’arrivée.', 'Leaving cannot be before arriving.'));
}

/** Runs `fn` as one transaction: all its writes land together or none do. */
export function atomically<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

type TripFields = { title: string; startDate: string | null; endDate: string | null; notePublic: string; albumUrl: string | null };
/** `countryCode`: given when known better than the position tells (absent: from the position). */
type StepFields = { name: string; lat: number; lng: number; arriveDate: string | null; leaveDate: string | null; note: string; albumUrl: string | null; countryCode?: string | null };

/** Adds a trip (fields already checked); returns its id. */
export function insertTrip(db: DatabaseSync, userId: number, f: TripFields, at: number): number {
  const r = db.prepare('INSERT INTO trips (user_id, title, start_date, end_date, note_public, album_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, f.title, f.startDate, f.endDate, f.notePublic, f.albumUrl, at, at);
  return Number(r.lastInsertRowid);
}

/** Adds a step at `position` (fields already checked); its country comes from its position unless given. */
export function insertStep(db: DatabaseSync, tripId: number, position: number, f: StepFields): void {
  db.prepare('INSERT INTO steps (trip_id, position, name, lat, lng, country_code, arrive_date, leave_date, note, album_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tripId, position, f.name, f.lat, f.lng, f.countryCode !== undefined ? f.countryCode : countryAt(f.lat, f.lng), f.arriveDate, f.leaveDate, f.note, f.albumUrl);
}

/** A numeric id from the path; -1 (found nowhere) otherwise. */
export const id = (s: string) => (/^\d+$/.test(s) ? Number(s) : -1);
/** The one answer for anything missing or not the viewer's: the same whether it exists or not. */
export const notFound = (c: Context) => fail(c, 404, 'introuvable', m('Introuvable.', 'Not found.'));
/** Runs a handler turning validation errors into 400 answers. */
export function guard(c: Context, fn: () => Response | Promise<Response>): Response | Promise<Response> {
  const onErr = (e: unknown) => {
    if (e instanceof Invalid) return fail(c, 400, 'invalid', e.msg);
    throw e;
  };
  try {
    const out = fn();
    return out instanceof Promise ? out.catch(onErr) : out;
  } catch (e) { return onErr(e); }
}

export function registerTrips(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  const today = () => todayOf(now());
  const ownTrip = (c: any, tripId: number) => db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ?').get(tripId, viewerOf(c).userId) as Row | undefined;
  const tripJson = (tripId: number): Trip => loadTrips(db, [db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId) as Row], today())[0];
  const touch = (tripId: number) => db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now(), tripId);

  app.get('/api/trips', async (c) => {
    const target = await ctx.target(c);
    if (target === null) return fail(c, 404, 'introuvable', m('Membre introuvable.', 'Member not found.'));
    return c.json({ trips: tripsOf(db, target, today()) });
  });

  app.post('/api/trips', (c) => guard(c, async () => {
    const b = await body(c);
    const title = text(b.title, TITLE);
    const startDate = has(b, 'startDate') ? date(b.startDate) : null;
    const endDate = has(b, 'endDate') ? date(b.endDate) : null;
    checkRange(startDate, endDate);
    const notePublic = has(b, 'notePublic') ? note(b.notePublic) : '';
    const albumUrl = has(b, 'albumUrl') ? album(b.albumUrl) : null;
    const tid = insertTrip(db, viewerOf(c).userId, { title, startDate, endDate, notePublic, albumUrl }, now());
    return c.json({ trip: tripJson(tid) }, 201);
  }));

  app.patch('/api/trips/:id', (c) => guard(c, async () => {
    const tid = id(c.req.param('id'));
    const cur = ownTrip(c, tid);
    if (!cur) return notFound(c);
    const b = await body(c);
    const title = has(b, 'title') ? text(b.title, TITLE) : cur.title;
    const startDate = has(b, 'startDate') ? date(b.startDate) : cur.start_date;
    const endDate = has(b, 'endDate') ? date(b.endDate) : cur.end_date;
    checkRange(startDate, endDate);
    const notePublic = has(b, 'notePublic') ? note(b.notePublic) : cur.note_public;
    const albumUrl = has(b, 'albumUrl') ? album(b.albumUrl) : cur.album_url;
    // Who was on the trip: members of the app other than its owner. People already on it stay even if the member list cannot be read.
    let companions: number[] | null = null;
    if (has(b, 'companions')) {
      const ids = b.companions;
      if (!Array.isArray(ids) || ids.length > MAX_COMPANIONS || !ids.every((x) => Number.isInteger(x))) bad(WHO);
      companions = [...new Set(ids as number[])];
      const on = new Set((db.prepare('SELECT user_id FROM trip_members WHERE trip_id = ?').all(tid) as Row[]).map((x) => x.user_id as number));
      if (companions.some((x) => !on.has(x))) {
        const g = await ctx.group(c);
        if (!g) return fail(c, 503, 'identite_indisponible', m('La liste des membres est indisponible pour le moment.', 'The member list is unavailable right now.'));
        if (companions.some((x) => !on.has(x) && (x === cur.user_id || !g.has(x)))) bad(WHO);
      }
    }
    atomically(db, () => {
      db.prepare('UPDATE trips SET title = ?, start_date = ?, end_date = ?, note_public = ?, album_url = ?, updated_at = ? WHERE id = ?').run(title, startDate, endDate, notePublic, albumUrl, now(), tid);
      if (companions) {
        db.prepare('DELETE FROM trip_members WHERE trip_id = ?').run(tid);
        const add = db.prepare('INSERT INTO trip_members (trip_id, user_id) VALUES (?, ?)');
        for (const x of companions) add.run(tid, x);
      }
    });
    return c.json({ trip: tripJson(tid) });
  }));

  // Someone marked on a trip takes it off their own globe (the trip stays its owner's).
  app.delete('/api/trips/:id/companions/me', (c) => {
    const r = db.prepare('DELETE FROM trip_members WHERE trip_id = ? AND user_id = ?').run(id(c.req.param('id')), viewerOf(c).userId);
    return r.changes ? c.json({ ok: true }) : notFound(c);
  });

  // Everyone in the app, oneself included: the names behind `companions`, and who can be marked on a trip.
  app.get('/api/people', async (c) => {
    const g = await ctx.group(c);
    if (!g) return fail(c, 503, 'identite_indisponible', m('La liste des membres est indisponible pour le moment.', 'The member list is unavailable right now.'));
    const people: MemberSummary[] = [...g.values()].map((x) => ({ userId: x.userId, pseudo: x.pseudo, avatarUrl: x.avatarUrl ?? null })).sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'));
    return c.json({ people });
  });

  app.delete('/api/trips/:id', (c) => {
    const tid = id(c.req.param('id'));
    if (!ownTrip(c, tid)) return notFound(c);
    db.prepare('DELETE FROM trips WHERE id = ?').run(tid);
    return c.json({ ok: true });
  });

  // Copying a member's itinerary to prepare one's own trip: the title and the places in order, as a planned trip.
  // Dates, notes and albums are the other person's memories and stay theirs; the organizer is never read here.
  app.post('/api/trips/:id/copy', async (c) => {
    const src = db.prepare('SELECT * FROM trips WHERE id = ?').get(id(c.req.param('id'))) as Row | undefined;
    const me = viewerOf(c).userId;
    if (!src || (src.user_id !== me && !(await ctx.group(c))?.has(src.user_id))) return notFound(c);
    const steps = db.prepare('SELECT * FROM steps WHERE trip_id = ? ORDER BY position, id').all(src.id) as Row[];
    const tid = atomically(db, () => {
      const t = insertTrip(db, me, { title: src.title, startDate: null, endDate: null, notePublic: '', albumUrl: null }, now());
      steps.forEach((s, i) => insertStep(db, t, i, { name: s.name, lat: s.lat, lng: s.lng, countryCode: s.country_code, arriveDate: null, leaveDate: null, note: '', albumUrl: null }));
      return t;
    });
    return c.json({ trip: tripJson(tid) }, 201);
  });

  app.post('/api/trips/:id/steps', (c) => guard(c, async () => {
    const tid = id(c.req.param('id'));
    if (!ownTrip(c, tid)) return notFound(c);
    const b = await body(c);
    const name = text(b.name, NAME);
    const lat = coord(b.lat, 90, LAT);
    const lng = coord(b.lng, 180, LNG);
    const arrive = has(b, 'arriveDate') ? date(b.arriveDate) : null;
    const leave = has(b, 'leaveDate') ? date(b.leaveDate) : null;
    const n = has(b, 'note') ? note(b.note) : '';
    const albumUrl = has(b, 'albumUrl') ? album(b.albumUrl) : null;
    checkStay(arrive, leave);
    atomically(db, () => {
      const pos = (db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM steps WHERE trip_id = ?').get(tid) as Row).p;
      insertStep(db, tid, pos, { name, lat, lng, arriveDate: arrive, leaveDate: leave, note: n, albumUrl });
      touch(tid);
    });
    return c.json({ trip: tripJson(tid) }, 201);
  }));

  /** The step if it belongs to one of the viewer's trips. */
  const ownStep = (c: any, sid: number) => db.prepare('SELECT s.* FROM steps s JOIN trips t ON t.id = s.trip_id WHERE s.id = ? AND t.user_id = ?').get(sid, viewerOf(c).userId) as Row | undefined;

  app.patch('/api/steps/:id', (c) => guard(c, async () => {
    const sid = id(c.req.param('id'));
    const cur = ownStep(c, sid);
    if (!cur) return notFound(c);
    const b = await body(c);
    const name = has(b, 'name') ? text(b.name, NAME) : cur.name;
    const lat = has(b, 'lat') ? coord(b.lat, 90, LAT) : cur.lat;
    const lng = has(b, 'lng') ? coord(b.lng, 180, LNG) : cur.lng;
    const arrive = has(b, 'arriveDate') ? date(b.arriveDate) : cur.arrive_date;
    const leave = has(b, 'leaveDate') ? date(b.leaveDate) : cur.leave_date;
    const n = has(b, 'note') ? note(b.note) : cur.note;
    const albumUrl = has(b, 'albumUrl') ? album(b.albumUrl) : cur.album_url;
    const mode = has(b, 'transport') ? transport(b.transport) : (cur.transport ?? null);
    // No means of transport, no travel time; another means: the old time goes unless a new one is given.
    const took = mode === null ? null : has(b, 'transportMinutes') ? minutes(b.transportMinutes) : mode !== (cur.transport ?? null) ? null : (cur.transport_minutes ?? null);
    const favorite = has(b, 'favorite') ? flag(b.favorite) : !!cur.favorite;
    checkStay(arrive, leave);
    const moved = lat !== cur.lat || lng !== cur.lng;
    atomically(db, () => {
      db.prepare('UPDATE steps SET name = ?, lat = ?, lng = ?, country_code = ?, arrive_date = ?, leave_date = ?, note = ?, album_url = ?, transport = ?, transport_minutes = ?, favorite = ? WHERE id = ?')
        .run(name, lat, lng, moved ? countryAt(lat, lng) : cur.country_code, arrive, leave, n, albumUrl, mode, took, favorite ? 1 : 0, sid);
      touch(cur.trip_id);
    });
    if (moved || has(b, 'transport')) await ensureRoutes(db, ctx.router, cur.trip_id, now());
    return c.json({ trip: tripJson(cur.trip_id) });
  }));

  app.delete('/api/steps/:id', async (c) => {
    const cur = ownStep(c, id(c.req.param('id')));
    if (!cur) return notFound(c);
    atomically(db, () => {
      db.prepare('DELETE FROM steps WHERE id = ?').run(cur.id);
      touch(cur.trip_id);
    });
    await ensureRoutes(db, ctx.router, cur.trip_id, now());
    return c.json({ trip: tripJson(cur.trip_id) });
  });

  app.put('/api/trips/:id/steps/order', (c) => guard(c, async () => {
    const tid = id(c.req.param('id'));
    if (!ownTrip(c, tid)) return notFound(c);
    const { ids } = await body(c);
    const have = (db.prepare('SELECT id FROM steps WHERE trip_id = ?').all(tid) as Row[]).map((r) => r.id as number).sort((a, b) => a - b);
    const want = Array.isArray(ids) && ids.every((x) => Number.isInteger(x)) ? [...(ids as number[])].sort((a, b) => a - b) : null;
    if (!want || want.length !== have.length || want.some((x, i) => x !== have[i])) bad(m('La liste doit contenir exactement les étapes du voyage.', 'The list must contain exactly the trip steps.'));
    const up = db.prepare('UPDATE steps SET position = ? WHERE id = ?');
    atomically(db, () => {
      (ids as number[]).forEach((sid, i) => up.run(i, sid));
      touch(tid);
    });
    await ensureRoutes(db, ctx.router, tid, now());
    return c.json({ trip: tripJson(tid) });
  }));
}
