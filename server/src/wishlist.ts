// The wishlist: countries a member wants to visit. Public between members (read-only); only its owner changes it.
import type { Hono } from 'hono';
import { body, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { countryByCode, countryInfos } from './countries.ts';
import { m } from './i18n.ts';
import { guard, bad, has, notFound } from './trips.ts';
import type { Wish } from './types.ts';

/** Longest note on a wish. */
export const MAX_WISH_NOTE = 200;

type Row = { country_code: string; note: string; created_at: number };
const wishOf = (r: Row): Wish => ({ code: r.country_code, note: r.note, createdAt: r.created_at });

/** The listed country for a code from the path (any case), or a 400. */
function codeOf(raw: string): string {
  const code = raw.toUpperCase();
  if (!/^[A-Z0-9]{2}$/.test(code) || !countryByCode(code)) bad(m('Ce pays n’existe pas dans la liste.', 'This country is not in the list.'));
  return code;
}

export function registerWishlist(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  const wishesOf = (userId: number): Wish[] =>
    (db.prepare('SELECT country_code, note, created_at FROM wishlist WHERE user_id = ? ORDER BY created_at, country_code').all(userId) as Row[]).map(wishOf);

  // The countries with where to look at them (the draw, the wishlist screen); the outlines are in countries.geojson.
  app.get('/api/countries', (c) => c.json({ countries: countryInfos() }, 200, { 'Cache-Control': 'private, max-age=604800' }));

  app.get('/api/wishlist', (c) => c.json({ wishes: wishesOf(viewerOf(c).userId) }));

  // Anyone in the app, trips or not (the members list hides those without a trip, their profile link still works).
  app.get('/api/users/:id/wishlist', async (c) => {
    const raw = c.req.param('id');
    const id = /^\d+$/.test(raw) ? Number(raw) : -1;
    if (id !== viewerOf(c).userId && !(await ctx.group(c))?.has(id)) return notFound(c);
    return c.json({ wishes: wishesOf(id) });
  });

  app.put('/api/wishlist/:code', (c) => guard(c, async () => {
    const code = codeOf(c.req.param('code'));
    const b = await body(c);
    let note: string | null = null;
    if (has(b, 'note')) {
      const raw = b.note;
      if (typeof raw !== 'string') return bad(m('La note doit être un texte.', 'The note must be text.'));
      if (raw.trim().length > MAX_WISH_NOTE) bad(m(`La note est trop longue (${MAX_WISH_NOTE} caractères au plus).`, `The note is too long (${MAX_WISH_NOTE} characters at most).`));
      note = raw.trim();
    }
    const me = viewerOf(c).userId;
    db.prepare(`INSERT INTO wishlist (user_id, country_code, note, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id, country_code) DO UPDATE SET note = COALESCE(?, note)`).run(me, code, note ?? '', now(), note);
    const row = db.prepare('SELECT country_code, note, created_at FROM wishlist WHERE user_id = ? AND country_code = ?').get(me, code) as Row;
    return c.json({ wish: wishOf(row) });
  }));

  app.delete('/api/wishlist/:code', (c) => guard(c, () => {
    const code = codeOf(c.req.param('code'));
    db.prepare('DELETE FROM wishlist WHERE user_id = ? AND country_code = ?').run(viewerOf(c).userId, code);
    return c.json({ ok: true });
  }));
}
