// Photos from Immich: a member may keep their Immich address and an API key in Globrr, so the photos taken
// during each of their trips show on it, for them and for the members who may read their trips.
//
// The key is kept encrypted (ai/keyBox.ts, as the AI keys) and never sent back: the API only says that one is
// set and how it ends. A trip shows the geotagged photos taken between its dates; a step shows those of its own
// dates that were taken nearer to it than to the trip's other steps of those days. An album link put on a trip
// or a step takes over from the library there. Nothing is stored: months of the library live in memory for a
// few minutes, images are streamed through.
import type { Context, Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { body, fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { AlbumFailure, MAX_PHOTOS, type AlbumListing } from './albums/index.ts';
import { LibraryRefusal, type LibraryCode, type LibraryLink, type LibraryPhoto, type LibrarySource } from './albums/library.ts';
import type { KeyBox } from './ai/keyBox.ts';
import { todayOf } from './dates.ts';
import { haversineKm } from './geo.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import { rateLimit } from './rateLimit.ts';
import type { ImmichLink } from './types.ts';

/** How the keys are kept and the libraries read. */
export type LibraryOptions = { box: KeyBox; source: LibrarySource };

type Row = { user_id: number; origin: string; key_cipher: Uint8Array; key_last4: string; failed_at: number | null };
/** A step as the selection needs it: where it is and the days it covers. */
export type DatedPlace = { lat: number; lng: number; start: string; end: string };
/** Which photos of a library: those of the days `start` to `end`, and for a step only those nearest to it. */
export type Selection = { start: string; end: string; near?: { step: DatedPlace; others: DatedPlace[] } };

const MAX_URL = 500;
const KEY_SHAPE = /^[\x21-\x7e]{16,512}$/;
const SAVES_PER_HOUR = 12;
const HOUR_MS = 60 * 60_000;
const MONTH_TTL_MS = 10 * 60_000;
/** Months of all libraries kept in memory at once (a month of a keen photographer is a few thousand entries). */
const MAX_MONTHS_KEPT = 60;
/** Months read at most for one trip: a longer one shows its first three years. */
const MAX_MONTHS_READ = 36;
const DAY_MS = 86_400_000;

const ERRORS: Record<LibraryCode, Msg> = {
  unauthorized: m('Immich refuse cette clé d’API : vérifie-la, ou crée-en une nouvelle.', 'Immich refuses this API key: check it, or create a new one.'),
  forbidden: m('Cette clé d’API n’a pas la permission « asset.read » : coche-la dans Immich.', 'This API key lacks the “asset.read” permission: tick it in Immich.'),
  no_view: m('Cette clé d’API n’a pas la permission « asset.view », qui sert à afficher les images : coche-la dans Immich.', 'This API key lacks the “asset.view” permission, needed to show the images: tick it in Immich.'),
  not_immich: m('Cette adresse ne répond pas comme un serveur Immich (version 2 ou plus récente).', 'This address does not answer like an Immich server (version 2 or later).'),
  unreachable: m('Le serveur Immich ne répond pas : vérifie l’adresse et qu’il est joignable depuis Internet.', 'The Immich server does not answer: check the address and that it can be reached from the Internet.'),
  proxy: m('Un proxy placé devant cet Immich a refusé Globrr (protection anti-robots, pare-feu ou CDN) : autorise les requêtes vers /api, ou essaie une autre adresse de ton serveur.', 'A proxy in front of this Immich refused Globrr (bot protection, firewall or CDN): let requests to /api through, or try another address of your server.'),
  blocked: m('Cette adresse est sur un réseau privé : l’administrateur de Globrr doit l’autoriser (PHOTO_ALLOWED_HOSTS).', 'This address is on a private network: the Globrr administrator must allow it (PHOTO_ALLOWED_HOSTS).'),
  timeout: m('Immich a mis trop de temps à répondre : réessaie dans un moment.', 'Immich took too long to answer: try again in a moment.'),
  too_large: m('La photothèque est trop volumineuse pour être lue.', 'The library is too large to be read.'),
};

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);

/** `YYYY-MM` of every month from `start` to `end` (both days included, with a day of slack at each end). */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const last = addDays(end, 1).slice(0, 7);
  let [y, mo] = addDays(start, -1).slice(0, 7).split('-').map(Number);
  for (let k = 0; k < 1200; k++) {
    const ym = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}`;
    if (ym > last) break;
    out.push(ym);
    if (++mo > 12) { mo = 1; y++; }
  }
  return out;
}

/** The photos of `all` the selection keeps, oldest first. */
export function select(all: LibraryPhoto[], sel: Selection): LibraryPhoto[] {
  const inDays = all.filter((p) => p.day >= sel.start && p.day <= sel.end);
  const near = sel.near;
  if (!near) return inDays;
  const covers = (s: DatedPlace, day: string) => day >= s.start && day <= s.end;
  return inDays.filter((p) => {
    const mine = haversineKm(p, near.step);
    // A photo of a day two steps share goes to the nearer one (the first of two equally near).
    return !near.others.some((o) => covers(o, p.day) && haversineKm(p, o) < mine);
  });
}

export type Library = {
  /** Whether this member's photos can be read from their library (a key is set and still opens). */
  linked(userId: number): boolean;
  /** The photos of a selection; an AlbumFailure when the library cannot be read. */
  list(userId: number, sel: Selection): Promise<AlbumListing>;
  image(userId: number, photoId: string, size: 'thumb' | 'full'): Promise<Response>;
};

const LIBRARIES = new WeakMap<Ctx, Library>();
/** The library reader of a mounted app; null when the server keeps no key (not configured). */
export const libraryOf = (ctx: Ctx): Library | null => LIBRARIES.get(ctx) ?? null;

/** Whether a member has an Immich link (for the trips' `library` flag; no key is opened). */
export const hasLibrary = (db: DatabaseSync, userId: number): boolean =>
  !!db.prepare('SELECT 1 FROM immich_links WHERE user_id = ? AND failed_at IS NULL').get(userId);

export function registerLibrary(app: Hono, ctx: Ctx): void {
  const { db, now, library } = ctx;
  if (!library) {
    app.get('/api/immich', (c) => c.json({ available: false, linked: false, host: null, last4: null, readable: false, failed: false } satisfies ImmichLink));
    return;
  }
  const { box, source } = library;
  const saveAllowed = rateLimit(now, SAVES_PER_HOUR, HOUR_MS);
  const rowOf = (userId: number) => db.prepare('SELECT * FROM immich_links WHERE user_id = ?').get(userId) as Row | undefined;
  const linkOf = (userId: number): LibraryLink | null => {
    const r = rowOf(userId);
    const apiKey = r ? box.open(r.key_cipher, userId, 'immich') : null;
    return r && apiKey ? { origin: r.origin, apiKey } : null;
  };
  const view = (r: Row | undefined): ImmichLink => ({
    available: true,
    linked: !!r,
    host: r ? new URL(r.origin).host : null,
    last4: r?.key_last4 ?? null,
    readable: !!r && box.open(r.key_cipher, r.user_id, 'immich') !== null,
    failed: !!r?.failed_at,
  });

  /** Months in memory: `<user> list` → the months of a library, `<user> <YYYY-MM>` → that month's photos. Insertion order = age. */
  const kept = new Map<string, { at: number; value: Promise<unknown> }>();
  const forget = (userId: number) => { for (const k of kept.keys()) if (k.startsWith(`${userId} `)) kept.delete(k); };
  function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
    const hit = kept.get(key);
    if (hit && now() - hit.at < MONTH_TTL_MS) return hit.value as Promise<T>;
    const value = read();
    kept.delete(key);
    kept.set(key, { at: now(), value });
    // A failed reading is not kept: the next request tries again.
    value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); });
    while (kept.size > MAX_MONTHS_KEPT) kept.delete(kept.keys().next().value!);
    return value;
  }
  /** Immich refused the key itself: said in Settings, and the trips stop offering photos until it is replaced. */
  const refused = (userId: number, err: unknown) => {
    if (err instanceof LibraryRefusal && (err.code === 'unauthorized' || err.code === 'forbidden' || err.code === 'no_view')) {
      db.prepare('UPDATE immich_links SET failed_at = ? WHERE user_id = ? AND failed_at IS NULL').run(now(), userId);
      forget(userId);
    }
  };
  const asAlbumFailure = (err: unknown): AlbumFailure => {
    const code = err instanceof LibraryRefusal ? err.code : 'unreachable';
    return new AlbumFailure(code === 'blocked' ? 'blocked' : code === 'unauthorized' || code === 'forbidden' || code === 'no_view' ? 'gone' : 'unreachable');
  };

  LIBRARIES.set(ctx, {
    linked: (userId) => hasLibrary(db, userId),
    async list(userId, sel) {
      const link = linkOf(userId);
      if (!link) throw new AlbumFailure('gone');
      // Nothing was taken tomorrow: a trip to come asks Immich nothing.
      const end = [sel.end, addDays(todayOf(now()), 1)].sort()[0];
      if (sel.start > end) return { title: null, total: 0, photos: [] };
      try {
        const months = await cached(`${userId} list`, () => source.months(link));
        const wanted = monthsBetween(sel.start, end).filter((ym) => months.has(ym)).slice(0, MAX_MONTHS_READ);
        const found: LibraryPhoto[] = [];
        for (const ym of wanted) found.push(...await cached(`${userId} ${ym}`, () => source.month(link, months.get(ym)!)));
        const photos = select(found, { ...sel, end }).map((p) => p.photo);
        return { title: null, total: photos.length, photos: photos.slice(0, MAX_PHOTOS) };
      } catch (err) {
        refused(userId, err);
        throw asAlbumFailure(err);
      }
    },
    async image(userId, photoId, size) {
      const link = linkOf(userId);
      if (!link) throw new AlbumFailure('gone');
      try {
        return await source.image(link, photoId, size);
      } catch (err) {
        refused(userId, err);
        throw asAlbumFailure(err);
      }
    },
  });

  app.get('/api/immich', (c) => c.json(view(rowOf(viewerOf(c).userId))));

  app.put('/api/immich', async (c: Context) => {
    const me = viewerOf(c).userId;
    const b = await body(c);
    let url: URL | null = null;
    try {
      if (typeof b.url === 'string' && b.url.length <= MAX_URL) url = new URL(b.url.trim());
    } catch { /* not an address */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password) {
      return fail(c, 400, 'invalid', m('L’adresse d’Immich doit être une adresse https:// complète (500 caractères au plus).', 'The Immich address must be a full https:// address (500 characters at most).'));
    }
    if (typeof b.apiKey !== 'string' || !KEY_SHAPE.test(b.apiKey)) {
      return fail(c, 400, 'invalid', m('Colle la clé d’API créée dans Immich (16 à 512 caractères, sans espace).', 'Paste the API key created in Immich (16 to 512 characters, no spaces).'));
    }
    if (!saveAllowed(me)) return fail(c, 429, 'trop_de_requetes', m('Trop d’essais : réessaie dans une heure.', 'Too many tries: try again in an hour.'));
    const link: LibraryLink = { origin: url.origin, apiKey: b.apiKey };
    try {
      await source.check(link);
    } catch (err) {
      const code: LibraryCode = err instanceof LibraryRefusal ? err.code : 'unreachable';
      // Never the error itself: nothing of the member's address or key goes to the logs.
      return c.json({ error: code, message: say(ERRORS[code], langOf(c)) }, 422);
    }
    db.prepare(`INSERT INTO immich_links (user_id, origin, key_cipher, key_last4, failed_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?)
      ON CONFLICT (user_id) DO UPDATE SET origin = excluded.origin, key_cipher = excluded.key_cipher, key_last4 = excluded.key_last4, failed_at = NULL, updated_at = excluded.updated_at`)
      .run(me, link.origin, box.seal(link.apiKey, me, 'immich'), link.apiKey.slice(-4), now());
    forget(me);
    return c.json(view(rowOf(me)));
  });

  app.delete('/api/immich', (c) => {
    const me = viewerOf(c).userId;
    db.prepare('DELETE FROM immich_links WHERE user_id = ?').run(me);
    forget(me);
    return c.json(view(undefined));
  });
}
