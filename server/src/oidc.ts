// AUTH_MODE=oidc: sign-in is delegated to an OpenID Connect provider (the `oidc-app-auth` package
// serves /auth/*). This module links the people the provider vouches for to Globrr's own data.
import type { DatabaseSync } from 'node:sqlite';
import type { OidcAuth } from 'oidc-app-auth';
import { parseDevUser, type AuthResolver } from './auth.ts';
import { parseDevMembers, type Member, type MembersResolver } from './members.ts';

/**
 * All data is keyed by an integer `user_id`, while a provider names a person by an arbitrary string
 * (`sub`). Ids are given once, at the first sign-in, and never change:
 *
 * - a `sub` that is a canonical positive integer below FIRST_ALLOCATED_ID ("1", "42"; not "007") keeps
 *   that integer, unless it already belongs to someone from another issuer. Installations that were
 *   keyed by a provider's numeric ids thus keep every library where it is;
 * - any other `sub` gets a fresh id at or above FIRST_ALLOCATED_ID, above every id already mapped and
 *   every id found in the data.
 *
 * The two ranges never meet, so an allocated id can never be claimed later by a numeric `sub`.
 */
export const FIRST_ALLOCATED_ID = 1_000_000_000;

/** Columns that hold a member's id, in whatever table they appear. */
const ID_COLUMNS = new Set(['user_id', 'created_by', 'for_user']);

export interface OidcPerson {
  userId: number;
  pseudo: string;
  avatarUrl: string | null;
}

export interface OidcIdentities {
  /** The local person behind a provider's user; creates them at first sight, then keeps name and picture current. */
  resolve(user: { sub: string; name: string; picture?: string }): OidcPerson;
  /** Everyone who has signed in through this issuer. */
  members(): OidcPerson[];
}

/** The `picture` claim, kept only when it is a plain http(s) address. */
function pictureUrl(raw: string | undefined): string | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

type Row = { user_id: number; name: string; picture: string | null };

export function createOidcIdentities({ db, issuer, now = () => Date.now() }: { db: DatabaseSync; issuer: string; now?: () => number }): OidcIdentities {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oidc_users (
      issuer TEXT NOT NULL,
      sub TEXT NOT NULL,
      user_id INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      picture TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (issuer, sub)
    );
  `);
  const person = (r: Row): OidcPerson => ({ userId: r.user_id, pseudo: r.name, avatarUrl: r.picture });

  /** The highest member id anywhere: mapped people, data of every kind, accounts of the `local` mode. */
  function highestKnownId(): number {
    let max = 0;
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    for (const { name: table } of tables) {
      const columns = (db.prepare(`PRAGMA table_info("${table.replaceAll('"', '""')}")`).all() as { name: string }[]).map((c) => c.name);
      for (const column of columns) {
        if (!ID_COLUMNS.has(column) && !(table === 'users' && column === 'id')) continue;
        const row = db.prepare(`SELECT MAX("${column}") AS m FROM "${table.replaceAll('"', '""')}"`).get() as { m: number | null };
        if (typeof row.m === 'number' && row.m > max) max = row.m;
      }
    }
    return max;
  }

  function newId(sub: string): number {
    if (/^[1-9][0-9]{0,8}$/.test(sub)) {
      const same = Number(sub);
      if (same < FIRST_ALLOCATED_ID && !db.prepare('SELECT 1 FROM oidc_users WHERE user_id = ?').get(same)) return same;
    }
    return Math.max(FIRST_ALLOCATED_ID, highestKnownId() + 1);
  }

  return {
    // Synchronous from the lookup to the insert: two requests of a newcomer cannot both allocate.
    resolve(user) {
      const name = user.name.trim().slice(0, 80) || user.sub.slice(0, 80);
      const picture = pictureUrl(user.picture);
      const known = db.prepare('SELECT user_id, name, picture FROM oidc_users WHERE issuer = ? AND sub = ?').get(issuer, user.sub) as Row | undefined;
      if (!known) {
        const row: Row = { user_id: newId(user.sub), name, picture };
        db.prepare('INSERT INTO oidc_users (issuer, sub, user_id, name, picture, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(issuer, user.sub, row.user_id, name, picture, now());
        return person(row);
      }
      if (known.name !== name || known.picture !== picture) {
        db.prepare('UPDATE oidc_users SET name = ?, picture = ? WHERE issuer = ? AND sub = ?').run(name, picture, issuer, user.sub);
      }
      return { userId: known.user_id, pseudo: name, avatarUrl: picture };
    },
    members() {
      return (db.prepare('SELECT user_id, name, picture FROM oidc_users WHERE issuer = ?').all(issuer) as Row[]).map(person);
    },
  };
}

export interface OidcResolverOptions {
  auth: OidcAuth;
  identities: OidcIdentities;
  /** `DEV_USER=1:Camille:admin` stands in for the provider, outside production only. */
  devUser?: string;
  nodeEnv?: string;
}

/** Reads the session of the request; a renewed (or ended) session travels back in the response's cookies. */
export function oidcResolver({ auth, identities, devUser, nodeEnv = process.env.NODE_ENV }: OidcResolverOptions): AuthResolver {
  const dev = nodeEnv !== 'production' ? parseDevUser(devUser) : null;
  return async (c) => {
    if (dev) return { status: 'ok', viewer: dev };
    const check = await auth.check(c.req.raw);
    for (const cookie of check.setCookies) c.header('set-cookie', cookie, { append: true });
    if (check.status !== 'ok') return { status: check.status };
    return { status: 'ok', viewer: { ...identities.resolve(check.user), isAdmin: check.user.isAdmin } };
  };
}

/** The group = the people who have signed in to Globrr through the provider. */
export function oidcMembers({ identities, devMembers, nodeEnv = process.env.NODE_ENV }: { identities: OidcIdentities; devMembers?: string; nodeEnv?: string }): MembersResolver {
  const dev = nodeEnv !== 'production' && devMembers ? parseDevMembers(devMembers) : null;
  return async (): Promise<Member[]> => dev ?? identities.members();
}
