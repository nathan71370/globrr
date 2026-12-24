import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AuthResolver, Viewer } from './auth.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import type { MembersResolver } from './members.ts';

/** Accounts kept by Globrr itself (`AUTH_MODE=local`): username, password, invitations. */
export interface LocalAuth {
  resolver: AuthResolver;
  members: MembersResolver;
  /** sign-up, sign-in, sign-out: mount before the guard */
  publicRoutes(app: Hono, o: { secure(c: Context): boolean }): void;
  /** invitations and password change: mount after the guard */
  privateRoutes(app: Hono, viewerOf: (c: Context) => Viewer): void;
}

export const SESSION_COOKIE = 'globrr_session';
const DAY = 86_400_000;
const SESSION_MS = 60 * DAY;
const INVITE_MS = 7 * DAY;
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = (bytes: number) => randomBytes(bytes).toString('base64url');

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 64, (err, key) => (err ? reject(err) : resolve(key))));
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
}
async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash ?? '', 'base64');
  const got = await derive(password, Buffer.from(salt ?? '', 'base64'));
  return expected.length === got.length && timingSafeEqual(expected, got);
}
/** Checked when the username does not exist, to answer as slowly as if it did. */
const DUMMY = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;

type User = { id: number; pseudo: string; password_hash: string; is_admin: number };
type Invite = { token_hash: string; for_user: number | null; expires_at: number; used_at: number | null };

export function createLocalAuth({ db, now = () => Date.now() }: { db: DatabaseSync; now?: () => number }): LocalAuth {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pseudo TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    -- The cookie token is only kept hashed.
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    -- for_user null: an invitation to create an account; otherwise a link for that member to change their password.
    CREATE TABLE IF NOT EXISTS invites (
      token_hash TEXT PRIMARY KEY,
      for_user INTEGER REFERENCES users(id) ON DELETE CASCADE,
      created_by INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    -- A deleted account takes its wishlist with it (the table belongs to db.ts; made here too in case this runs first).
    CREATE TABLE IF NOT EXISTS wishlist (user_id INTEGER NOT NULL, country_code TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY (user_id, country_code));
    CREATE TRIGGER IF NOT EXISTS users_delete_wishlist AFTER DELETE ON users BEGIN DELETE FROM wishlist WHERE user_id = OLD.id; END;
    -- And its place on the trips of others.
    CREATE TABLE IF NOT EXISTS trip_members (trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE, user_id INTEGER NOT NULL, PRIMARY KEY (trip_id, user_id));
    CREATE TRIGGER IF NOT EXISTS users_delete_trip_members AFTER DELETE ON users BEGIN DELETE FROM trip_members WHERE user_id = OLD.id; END;
    -- And its comments.
    CREATE TABLE IF NOT EXISTS trip_comments (id INTEGER PRIMARY KEY, trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE, step_id INTEGER REFERENCES steps (id) ON DELETE SET NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS users_delete_trip_comments AFTER DELETE ON users BEGIN DELETE FROM trip_comments WHERE user_id = OLD.id; END;
    -- And its AI settings (the encrypted key included).
    CREATE TABLE IF NOT EXISTS ai_settings (user_id INTEGER PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai')), key_cipher BLOB NOT NULL, key_last4 TEXT NOT NULL, base_url TEXT, model TEXT, updated_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS users_delete_ai_settings AFTER DELETE ON users BEGIN DELETE FROM ai_settings WHERE user_id = OLD.id; END;
    -- And its Immich address and key.
    CREATE TABLE IF NOT EXISTS immich_links (user_id INTEGER PRIMARY KEY, origin TEXT NOT NULL, key_cipher BLOB NOT NULL, key_last4 TEXT NOT NULL, failed_at INTEGER, updated_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS users_delete_immich_links AFTER DELETE ON users BEGIN DELETE FROM immich_links WHERE user_id = OLD.id; END;
    -- And its last AI ideas.
    CREATE TABLE IF NOT EXISTS ai_ideas (user_id INTEGER PRIMARY KEY, prompt TEXT NOT NULL, exclude_visited INTEGER NOT NULL, answer TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS users_delete_ai_ideas AFTER DELETE ON users BEGIN DELETE FROM ai_ideas WHERE user_id = OLD.id; END;
  `);
  const userByPseudo = (pseudo: string) => db.prepare('SELECT * FROM users WHERE pseudo = ?').get(pseudo) as User | undefined;
  const userById = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined;
  const countUsers = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  const liveInvite = (raw: unknown): Invite | undefined => {
    if (typeof raw !== 'string' || !raw) return undefined;
    const inv = db.prepare('SELECT * FROM invites WHERE token_hash = ?').get(sha(raw)) as Invite | undefined;
    return inv && inv.used_at === null && inv.expires_at > now() ? inv : undefined;
  };
  const sessionUser = (c: Context): User | undefined => {
    const raw = getCookie(c, SESSION_COOKIE);
    if (!raw) return undefined;
    return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').get(sha(raw), now()) as User | undefined;
  };

  /** Failed sign-ins per username, in memory: a restart forgets them. */
  const failures = new Map<string, { count: number; until: number }>();

  const fail = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 429, error: string, message: Msg) => c.json({ error, message: say(message, langOf(c)) }, status);
  const json = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const b: unknown = await c.req.json();
      return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const passwordOk = (p: unknown): p is string => typeof p === 'string' && p.length >= 8 && p.length <= 200;
  const SHORT = m('Le mot de passe doit faire au moins 8 caractères.', 'The password must be at least 8 characters long.');
  const INVITE = m('Il faut un lien d’invitation valable pour créer un compte.', 'You need a valid invite link to create an account.');
  const TAKEN = m('Ce pseudo est déjà pris.', 'This username is already taken.');

  return {
    resolver: async (c) => {
      const u = sessionUser(c);
      return u ? { status: 'ok', viewer: { userId: u.id, pseudo: u.pseudo, isAdmin: !!u.is_admin } } : { status: 'signedOut' };
    },
    members: async () => (db.prepare('SELECT id, pseudo FROM users').all() as { id: number; pseudo: string }[]).map((u) => ({ userId: u.id, pseudo: u.pseudo })),

    publicRoutes(app, { secure }) {
      const open = (c: Context, userId: number) => {
        db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
        const raw = token(32);
        db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(raw), userId, now() + SESSION_MS);
        setCookie(c, SESSION_COOKIE, raw, { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: SESSION_MS / 1000 });
      };

      app.get('/api/auth/state', (c) => {
        const state: { mode: 'local'; setup: boolean; invite?: { valid: boolean; pseudo: string | null } } = { mode: 'local', setup: countUsers() === 0 };
        const raw = c.req.query('invite');
        if (raw) {
          const inv = liveInvite(raw);
          state.invite = { valid: !!inv, pseudo: inv?.for_user ? (userById(inv.for_user)?.pseudo ?? null) : null };
        }
        return c.json(state);
      });

      // First account (admin), invited account, or a new password through an admin's link.
      app.post('/api/auth/signup', async (c) => {
        const b = await json(c);
        if (!passwordOk(b.password)) return fail(c, 400, 'mot_de_passe_court', SHORT);
        const invite = liveInvite(b.invite);
        if (invite?.for_user) {
          const hash = await hashPassword(b.password);
          if (!liveInvite(b.invite)) return fail(c, 403, 'invitation_requise', m('Ce lien n’est plus valable.', 'This link is no longer valid.'));
          db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, invite.for_user);
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(invite.for_user);
          db.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ?').run(now(), invite.token_hash);
          open(c, invite.for_user);
          return c.json({ ok: true });
        }
        const pseudo = typeof b.pseudo === 'string' ? b.pseudo.trim().replace(/\s+/g, ' ') : '';
        if (pseudo.length < 2 || pseudo.length > 24) return fail(c, 400, 'pseudo_invalide', m('Le pseudo doit faire entre 2 et 24 caractères.', 'The username must be 2 to 24 characters long.'));
        if (!invite && countUsers() > 0) return fail(c, 403, 'invitation_requise', INVITE);
        if (userByPseudo(pseudo)) return fail(c, 409, 'pseudo_pris', TAKEN);
        const hash = await hashPassword(b.password);
        // Hashing yielded: re-check everything before writing, in one go.
        const first = countUsers() === 0;
        if (!first && !liveInvite(b.invite)) return fail(c, 403, 'invitation_requise', INVITE);
        if (userByPseudo(pseudo)) return fail(c, 409, 'pseudo_pris', TAKEN);
        const { lastInsertRowid } = db.prepare('INSERT INTO users (pseudo, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?)').run(pseudo, hash, first ? 1 : 0, now());
        if (invite) db.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ?').run(now(), invite.token_hash);
        open(c, Number(lastInsertRowid));
        return c.json({ ok: true });
      });

      app.post('/api/auth/login', async (c) => {
        const b = await json(c);
        const pseudo = typeof b.pseudo === 'string' ? b.pseudo.trim() : '';
        const password = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
        const key = pseudo.toLowerCase();
        const f = failures.get(key);
        if (f && f.count >= MAX_FAILURES && f.until > now()) return fail(c, 429, 'trop_d_essais', m('Trop d’essais. Réessaie dans un quart d’heure.', 'Too many attempts. Try again in fifteen minutes.'));
        const u = userByPseudo(pseudo);
        if (!(await checkPassword(password, u?.password_hash ?? DUMMY)) || !u) {
          const live = f && f.until > now() ? f.count : 0;
          if (failures.size > 10_000) failures.clear();
          failures.set(key, { count: live + 1, until: now() + LOCK_MS });
          return fail(c, 401, 'identifiants', m('Pseudo ou mot de passe incorrect.', 'Wrong username or password.'));
        }
        failures.delete(key);
        open(c, u.id);
        return c.json({ ok: true });
      });

      app.post('/api/auth/logout', (c) => {
        const raw = getCookie(c, SESSION_COOKIE);
        if (raw) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(raw));
        deleteCookie(c, SESSION_COOKIE, { path: '/' });
        return c.json({ ok: true });
      });
    },

    privateRoutes(app, viewerOf) {
      // Every account, trips or not: members without a trip are hidden from /api/members.
      app.get('/api/local/accounts', (c) => {
        if (!viewerOf(c).isAdmin) return fail(c, 403, 'admin_requis', m('Réservé aux admins.', 'Admins only.'));
        const rows = db.prepare('SELECT id, pseudo FROM users').all() as { id: number; pseudo: string }[];
        const accounts = rows.map((r) => ({ userId: r.id, pseudo: r.pseudo })).sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'));
        return c.json({ accounts });
      });
      // Without userId: an invitation to join. With it: a link for that member to choose a new password.
      app.post('/api/auth/invites', async (c) => {
        const me = viewerOf(c);
        if (!me.isAdmin) return fail(c, 403, 'admin_requis', m('Seul un admin peut inviter.', 'Only an admin can invite.'));
        const b = await json(c);
        let forUser: number | null = null;
        if (b.userId !== undefined && b.userId !== null) {
          if (typeof b.userId !== 'number' || !userById(b.userId)) return fail(c, 404, 'membre_inconnu', m('Ce membre n’existe pas.', 'This member does not exist.'));
          forUser = b.userId;
        }
        db.prepare('DELETE FROM invites WHERE expires_at <= ?').run(now());
        const raw = token(24);
        const expiresAt = now() + INVITE_MS;
        db.prepare('INSERT INTO invites (token_hash, for_user, created_by, expires_at) VALUES (?, ?, ?, ?)').run(sha(raw), forUser, me.userId, expiresAt);
        return c.json({ token: raw, expiresAt });
      });

      app.post('/api/auth/password', async (c) => {
        const me = userById(viewerOf(c).userId)!;
        const b = await json(c);
        if (typeof b.current !== 'string' || !(await checkPassword(b.current.slice(0, 200), me.password_hash))) return fail(c, 403, 'mot_de_passe_actuel', m('Le mot de passe actuel n’est pas le bon.', 'The current password is wrong.'));
        if (!passwordOk(b.next)) return fail(c, 400, 'mot_de_passe_court', SHORT);
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(b.next), me.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(me.id, sha(getCookie(c, SESSION_COOKIE) ?? ''));
        return c.json({ ok: true });
      });
    },
  };
}

/** `AUTH_MODE=none`: no sign-in, a single user. Never expose outside a private network. */
export function soloAuth(pseudo: string): { resolver: AuthResolver; members: MembersResolver } {
  const viewer: Viewer = { userId: 1, pseudo, isAdmin: true };
  return { resolver: async () => ({ status: 'ok', viewer }), members: async () => [{ userId: 1, pseudo }] };
}
