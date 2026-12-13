// The news feed of the members screen: what the other members did lately, read from what is already kept
// (a trip's creation date, a wish's date). Nothing private: titles and wished countries are public between members.
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { m } from './i18n.ts';
import type { FeedItem } from './types.ts';

/** Most items the feed gives. */
export const FEED_SIZE = 20;
const DAY = 86_400_000;

/**
 * The latest news of `users`, newest first. What one member did the same day counts once: several trips added in a
 * row (an import) are one line, several wishes too.
 */
export function feedOf(db: DatabaseSync, users: number[], size = FEED_SIZE): FeedItem[] {
  if (!users.length) return [];
  const marks = users.map(() => '?').join(',');
  const trips = db.prepare(`SELECT id, user_id, title, created_at FROM trips WHERE user_id IN (${marks}) ORDER BY created_at DESC, id DESC LIMIT 400`).all(...users) as { id: number; user_id: number; title: string; created_at: number }[];
  const wishes = db.prepare(`SELECT user_id, country_code, created_at FROM wishlist WHERE user_id IN (${marks}) ORDER BY created_at DESC, country_code LIMIT 400`).all(...users) as { user_id: number; country_code: string; created_at: number }[];
  const items = new Map<string, FeedItem>();
  for (const t of trips) {
    const key = `t:${t.user_id}:${Math.floor(t.created_at / DAY)}`;
    const cur = items.get(key);
    if (!cur) items.set(key, { kind: 'trip', userId: t.user_id, at: t.created_at, tripId: t.id, title: t.title, count: 1 });
    else if (cur.kind === 'trip') cur.count++;
  }
  for (const w of wishes) {
    const key = `w:${w.user_id}:${Math.floor(w.created_at / DAY)}`;
    const cur = items.get(key);
    if (!cur) items.set(key, { kind: 'wish', userId: w.user_id, at: w.created_at, codes: [w.country_code] });
    else if (cur.kind === 'wish') cur.codes.push(w.country_code);
  }
  return [...items.values()].sort((a, b) => b.at - a.at).slice(0, size);
}

export function registerFeed(app: Hono, ctx: Ctx): void {
  app.get('/api/feed', async (c) => {
    const g = await ctx.group(c);
    if (!g) return fail(c, 503, 'identite_indisponible', m('La liste des membres est indisponible pour le moment.', 'The member list is unavailable right now.'));
    const me = viewerOf(c).userId;
    return c.json({ feed: feedOf(ctx.db, [...g.keys()].filter((id) => id !== me)) });
  });
}
