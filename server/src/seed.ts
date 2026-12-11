// Demo data: `npm run seed` fills an empty database with three invented members and eight trips.
// Everything here is made up. Dates are relative to the day the seed runs, so one trip is always
// ongoing and two are planned (one of them without dates).
//
// What "members" means depends on the sign-in mode (AUTH_MODE, as for the server):
//   local  creates the three accounts Camille (admin), Bob and Alice, all with the demo password below;
//   oidc   uses the ids 1, 2 and 3 that `npm run dev` gives its DEV_USER and DEV_MEMBERS;
//   none   has a single user (id 1): every trip goes to them.
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthMode } from './app.ts';
import { countryAt } from './countries.ts';
import { openDb } from './db.ts';
import { createLocalAuth, hashPassword } from './local.ts';
import { authModeFrom } from './mode.ts';

export const DEMO_PASSWORD = 'globrr-demo';

type Stop = { name: string; lat: number; lng: number; arrive?: number; leave?: number; note?: string; album?: string };
type Demo = { owner: 1 | 2 | 3; title: string; start?: number; end?: number; note?: string; album?: string; stops: Stop[] };

// Album links that open a page only (no provider Globrr reads): the feature shows without reaching any server.
const DEMO_ALBUM = 'https://photos.example.com/share/demo';

// Offsets are days from today.
const TRIPS: Demo[] = [
  { owner: 1, title: 'Cherry blossoms and the West Coast', start: -245, end: -222, note: 'Three weeks of temples and trains, then the long flight over the Pacific to the coast road.', album: DEMO_ALBUM, stops: [
    { name: 'Tokyo', lat: 35.68, lng: 139.76, arrive: -245, leave: -240, note: 'Jet lag, ramen and Shinjuku at night.' },
    { name: 'Kyoto', lat: 35.01, lng: 135.77, arrive: -240, leave: -235, note: 'Hanami under the trees along the river.', album: `${DEMO_ALBUM}-kyoto` },
    { name: 'Osaka', lat: 34.69, lng: 135.5, arrive: -235, leave: -233 },
    { name: 'Los Angeles', lat: 34.05, lng: -118.24, arrive: -232, leave: -228 },
    { name: 'San Francisco', lat: 37.77, lng: -122.42, arrive: -228, leave: -222, note: 'Fog, hills and a borrowed bike.' },
  ] },
  { owner: 1, title: 'Morocco by road', start: -520, end: -508, stops: [
    { name: 'Marrakech', lat: 31.63, lng: -8.01, arrive: -520, leave: -516 },
    { name: 'Essaouira', lat: 31.51, lng: -9.77, arrive: -516, leave: -513, note: 'Grilled fish on the harbour.' },
    { name: 'Fes', lat: 34.03, lng: -5.0, arrive: -512, leave: -509 },
    { name: 'Chefchaouen', lat: 35.17, lng: -5.27, arrive: -509, leave: -508 },
  ] },
  { owner: 1, title: 'Patagonia', start: 118, end: 133, note: 'Booked the trek, still looking for a ride to the glacier.', stops: [
    { name: 'El Calafate', lat: -50.34, lng: -72.26 },
    { name: 'El Chaltén', lat: -49.33, lng: -72.89 },
    { name: 'Puerto Natales', lat: -51.73, lng: -72.5 },
    { name: 'Torres del Paine', lat: -50.94, lng: -73.41 },
  ] },
  { owner: 1, title: 'Iceland, some day', stops: [
    { name: 'Reykjavik', lat: 64.15, lng: -21.94 },
    { name: 'Vik', lat: 63.42, lng: -19.01 },
    { name: 'Akureyri', lat: 65.69, lng: -18.09 },
  ] },
  { owner: 2, title: 'Interrail across Europe', start: -170, end: -150, stops: [
    { name: 'Lisbon', lat: 38.72, lng: -9.14, arrive: -170, leave: -166 },
    { name: 'Madrid', lat: 40.42, lng: -3.7, arrive: -166, leave: -163 },
    { name: 'Paris', lat: 48.86, lng: 2.35, arrive: -163, leave: -160 },
    { name: 'Berlin', lat: 52.52, lng: 13.4, arrive: -160, leave: -156, note: 'Night trains were worth it.' },
    { name: 'Prague', lat: 50.08, lng: 14.44, arrive: -156, leave: -153 },
    { name: 'Vienna', lat: 48.21, lng: 16.37, arrive: -153, leave: -150 },
  ] },
  { owner: 2, title: 'A week in the Alps', start: -3, end: 4, note: 'Snow every day so far.', stops: [
    { name: 'Chamonix', lat: 45.92, lng: 6.87, arrive: -3, leave: -1 },
    { name: 'Zermatt', lat: 46.02, lng: 7.75, arrive: -1, leave: 2 },
    { name: 'Milan', lat: 45.46, lng: 9.19, arrive: 2, leave: 4 },
  ] },
  { owner: 3, title: 'Down under and the islands', start: -400, end: -375, stops: [
    { name: 'Sydney', lat: -33.87, lng: 151.21, arrive: -400, leave: -394 },
    { name: 'Melbourne', lat: -37.81, lng: 144.96, arrive: -394, leave: -390 },
    { name: 'Auckland', lat: -36.85, lng: 174.76, arrive: -389, leave: -385 },
    { name: 'Queenstown', lat: -45.03, lng: 168.66, arrive: -385, leave: -380, note: 'Bungee? Absolutely not.' },
    { name: 'Nadi', lat: -17.8, lng: 177.42, arrive: -378, leave: -375, note: 'Crossed the date line without noticing.' },
  ] },
  { owner: 3, title: 'Andes and altitude', start: -700, end: -684, stops: [
    { name: 'Lima', lat: -12.05, lng: -77.04, arrive: -700, leave: -697 },
    { name: 'Cusco', lat: -13.53, lng: -71.97, arrive: -697, leave: -692 },
    { name: 'Machu Picchu', lat: -13.16, lng: -72.55, arrive: -692, leave: -690, note: 'Up at four to beat the crowds.' },
    { name: 'Puno', lat: -15.84, lng: -70.02, arrive: -689, leave: -686 },
  ] },
];

const MEMBERS = [{ id: 1, pseudo: 'Camille', admin: 1 }, { id: 2, pseudo: 'Bob', admin: 0 }, { id: 3, pseudo: 'Alice', admin: 0 }];

/** `YYYY-MM-DD` of the calendar day `days` from `now`, on the server's own calendar like the API. */
function dayOf(now: number, days: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Fills an empty database; throws, changing nothing, when it already holds trips or accounts. Returns the number of trips. */
export async function seed(db: DatabaseSync, opts: { mode: AuthMode; now?: number; password?: string }): Promise<number> {
  const { mode, now = Date.now() } = opts;
  const local = mode === 'local' ? createLocalAuth({ db }) : null;
  // Trips, and any account or identity table (they exist only once a sign-in mode has run on this database).
  const count = (table: string) => (db.prepare('SELECT name FROM sqlite_master WHERE type = \'table\' AND name = ?').get(table) ? (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n : 0);
  if (['trips', 'users', 'oidc_users'].some((t) => count(t) > 0)) throw new Error('the database is not empty: nothing done (delete the data folder to start over)');
  const hash = local ? await hashPassword(opts.password ?? DEMO_PASSWORD) : '';

  db.exec('BEGIN IMMEDIATE');
  try {
    if (local) for (const m of MEMBERS) db.prepare('INSERT INTO users (id, pseudo, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?)').run(m.id, m.pseudo, hash, m.admin, now);
    const insertTrip = db.prepare('INSERT INTO trips (user_id, title, start_date, end_date, note_public, album_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insertStep = db.prepare('INSERT INTO steps (trip_id, position, name, lat, lng, country_code, arrive_date, leave_date, note, album_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const day = (n: number | undefined) => (n === undefined ? null : dayOf(now, n));
    TRIPS.forEach((t, i) => {
      const owner = mode === 'none' ? 1 : t.owner;
      // Created in order, a minute apart, so lists that tie on dates keep a stable order.
      const at = now - (TRIPS.length - i) * 60_000;
      const trip = insertTrip.run(owner, t.title, day(t.start), day(t.end), t.note ?? '', t.album ?? null, at, at);
      t.stops.forEach((s, pos) => insertStep.run(Number(trip.lastInsertRowid), pos, s.name, s.lat, s.lng, countryAt(s.lat, s.lng), day(s.arrive), day(s.leave), s.note ?? '', s.album ?? null));
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return TRIPS.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const dataDir = process.env.DATA_DIR ?? join(here, '..', '..', 'data');
  const mode = authModeFrom(process.env);
  const db = openDb(join(dataDir, 'globrr.db'));
  try {
    const n = await seed(db, { mode });
    console.log(`${n} demo trips created in ${dataDir} (sign-in: ${mode}).`);
    if (mode === 'local') console.log(`Demo accounts Camille (admin), Bob and Alice, password: ${DEMO_PASSWORD}. For trying the app only.`);
    if (mode === 'none') console.log('Single-user mode: all the demo trips belong to the one user.');
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
