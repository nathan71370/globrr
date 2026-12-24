import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  // Accounts (users, sessions, invites) and OIDC identities create their own tables.
  db.exec(`
    -- One-off data migrations already done.
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

    CREATE TABLE IF NOT EXISTS trips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      start_date TEXT,
      end_date TEXT,
      note_public TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS trips_user ON trips (user_id);
    CREATE TABLE IF NOT EXISTS steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      name TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      country_code TEXT,
      arrive_date TEXT,
      leave_date TEXT,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS steps_trip ON steps (trip_id, position);
  `);
  // The organizer (milestone 3): a trip's private planning data, in its own tables so no trip query can carry it.
  // Amounts are integer minor units (cents). Created by CREATE IF NOT EXISTS, an existing database gains them in place.
  db.exec(`
    CREATE TABLE IF NOT EXISTS trip_plans (
      trip_id INTEGER PRIMARY KEY REFERENCES trips (id) ON DELETE CASCADE,
      currency TEXT NOT NULL DEFAULT 'EUR',
      budget_planned INTEGER,
      note_private TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      step_id INTEGER REFERENCES steps (id) ON DELETE SET NULL,
      type TEXT NOT NULL DEFAULT 'other',
      title TEXT NOT NULL,
      url TEXT,
      start_date TEXT,
      end_date TEXT,
      price INTEGER,
      paid INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS bookings_trip ON bookings (trip_id);
    CREATE INDEX IF NOT EXISTS bookings_step ON bookings (step_id);
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'other',
      amount INTEGER NOT NULL,
      paid INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS expenses_trip ON expenses (trip_id);
    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      label TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS todos_trip ON todos (trip_id, position);
  `);
  // The wishlist (milestone 4), gained in place by an existing database. No foreign key to users: accounts live in
  // the identity provider or in local.ts, whose deletion trigger takes the wishes with an account.
  db.exec(`
    CREATE TABLE IF NOT EXISTS wishlist (
      user_id INTEGER NOT NULL,
      country_code TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, country_code)
    );
  `);
  // AI ideas: each member's own key for their AI service, encrypted (ai/keyBox.ts), gained in place by an existing
  // database. No foreign key to users, as for the wishlist: local.ts's deletion trigger takes it with an account.
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_settings (
      user_id INTEGER PRIMARY KEY,
      provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai')),
      key_cipher BLOB NOT NULL,
      key_last4 TEXT NOT NULL,
      base_url TEXT,
      model TEXT,
      updated_at INTEGER NOT NULL
    );
  `);
  // Photos from Immich: a member's Immich address and API key, encrypted like the AI keys, so the photos taken
  // during their trips show in Globrr. `failed_at`: when Immich last refused the key (null while it works).
  db.exec(`
    CREATE TABLE IF NOT EXISTS immich_links (
      user_id INTEGER PRIMARY KEY,
      origin TEXT NOT NULL,
      key_cipher BLOB NOT NULL,
      key_last4 TEXT NOT NULL,
      failed_at INTEGER,
      updated_at INTEGER NOT NULL
    );
  `);
  // The last answer of the AI ideas, one per member, so it is still there when the app is opened again.
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_ideas (
      user_id INTEGER PRIMARY KEY,
      prompt TEXT NOT NULL,
      exclude_visited INTEGER NOT NULL,
      answer TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // Trips made together: the members who were on a trip besides its owner. The trip shows on each one's globe,
  // read-only; only its owner edits it. No foreign key to users (see the wishlist above).
  db.exec(`
    CREATE TABLE IF NOT EXISTS trip_members (
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (trip_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS trip_members_user ON trip_members (user_id);
  `);
  // Comments on a trip or on one of its steps (a removed step leaves its comments on the trip).
  db.exec(`
    CREATE TABLE IF NOT EXISTS trip_comments (
      id INTEGER PRIMARY KEY,
      trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      step_id INTEGER REFERENCES steps (id) ON DELETE SET NULL,
      user_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS trip_comments_trip ON trip_comments (trip_id, created_at);
  `);
  // Columns added after milestone 1: an existing database gains them in place.
  // How one gets to a step from the one before, and the real routes of the legs travelled by road (asked once, kept).
  // the public link of a trip: a long random token, null when the trip has none
  addColumn(db, 'trips', 'share_token', 'TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS trips_share ON trips (share_token) WHERE share_token IS NOT NULL');
  addColumn(db, 'steps', 'transport', 'TEXT');
  addColumn(db, 'steps', 'transport_minutes', 'INTEGER');
  db.exec('CREATE TABLE IF NOT EXISTS routes (key TEXT PRIMARY KEY, line TEXT NOT NULL, minutes INTEGER NOT NULL, created_at INTEGER NOT NULL)');
  addColumn(db, 'trips', 'album_url', 'TEXT');
  // The organizer opened (read-only: budget, bookings, expenses) to the members marked on the trip.
  addColumn(db, 'trip_plans', 'shared', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'steps', 'album_url', 'TEXT');
  // A step its trip's owner marks as a favourite (a place to recommend, or to go back to).
  addColumn(db, 'steps', 'favorite', 'INTEGER NOT NULL DEFAULT 0');
  return db;
}

function addColumn(db: DatabaseSync, table: 'trips' | 'steps' | 'trip_plans', column: string, type: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
