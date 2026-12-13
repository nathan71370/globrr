// Comments on a trip, or on one of its steps: written and read by any member who can see the trip.
// One's own comment can be removed; the trip's owner can remove any comment on their trip.
import type { Context, Hono } from 'hono';
import { body, fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { m } from './i18n.ts';
import { rateLimit } from './rateLimit.ts';
import { bad, guard, has, id, notFound } from './trips.ts';
import type { TripComment } from './types.ts';

/** Longest comment. */
export const MAX_COMMENT = 1000;
/** Most comments one member writes in an hour. */
export const COMMENTS_PER_HOUR = 60;
/** Most comments kept on one trip. */
export const MAX_COMMENTS = 500;

type Row = { id: number; trip_id: number; step_id: number | null; user_id: number; body: string; created_at: number };
const commentOf = (r: Row): TripComment => ({ id: r.id, tripId: r.trip_id, stepId: r.step_id, userId: r.user_id, body: r.body, at: r.created_at });

export function registerComments(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  const allowed = rateLimit(now, COMMENTS_PER_HOUR, 3_600_000);

  /** The trip's owner if the viewer may read the trip (their own, or a member's), else null. */
  async function ownerOf(c: Context, tripId: number): Promise<number | null> {
    const row = db.prepare('SELECT user_id FROM trips WHERE id = ?').get(tripId) as { user_id: number } | undefined;
    if (!row) return null;
    if (row.user_id !== viewerOf(c).userId && !(await ctx.group(c))?.has(row.user_id)) return null;
    return row.user_id;
  }

  app.get('/api/trips/:id/comments', async (c) => {
    const tid = id(c.req.param('id'));
    if ((await ownerOf(c, tid)) === null) return notFound(c);
    const rows = db.prepare('SELECT * FROM trip_comments WHERE trip_id = ? ORDER BY created_at, id').all(tid) as Row[];
    return c.json({ comments: rows.map(commentOf) });
  });

  app.post('/api/trips/:id/comments', (c) => guard(c, async () => {
    const tid = id(c.req.param('id'));
    if ((await ownerOf(c, tid)) === null) return notFound(c);
    const b = await body(c);
    const text = typeof b.body === 'string' ? b.body.trim() : '';
    if (text.length < 1 || text.length > MAX_COMMENT) bad(m(`Le commentaire doit faire entre 1 et ${MAX_COMMENT} caractères.`, `The comment must be 1 to ${MAX_COMMENT} characters long.`));
    let stepId: number | null = null;
    if (has(b, 'stepId') && b.stepId !== null) {
      if (!Number.isInteger(b.stepId) || !db.prepare('SELECT 1 FROM steps WHERE id = ? AND trip_id = ?').get(b.stepId as number, tid)) bad(m('Cette étape n’est pas dans ce voyage.', 'This step is not part of this trip.'));
      stepId = b.stepId as number;
    }
    const me = viewerOf(c).userId;
    if ((db.prepare('SELECT count(*) AS n FROM trip_comments WHERE trip_id = ?').get(tid) as { n: number }).n >= MAX_COMMENTS) return fail(c, 409, 'plein', m('Ce voyage a déjà beaucoup de commentaires.', 'This trip already has a lot of comments.'));
    if (!allowed(me)) return fail(c, 429, 'trop_de_requetes', m('Trop de commentaires d’un coup, réessaie plus tard.', 'Too many comments at once, try again later.'));
    const r = db.prepare('INSERT INTO trip_comments (trip_id, step_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(tid, stepId, me, text, now());
    return c.json({ comment: commentOf(db.prepare('SELECT * FROM trip_comments WHERE id = ?').get(Number(r.lastInsertRowid)) as Row) }, 201);
  }));

  app.delete('/api/comments/:id', (c) => {
    const me = viewerOf(c).userId;
    const r = db.prepare('DELETE FROM trip_comments WHERE id = ? AND (user_id = ? OR trip_id IN (SELECT id FROM trips WHERE user_id = ?))').run(id(c.req.param('id')), me, me);
    return r.changes ? c.json({ ok: true }) : notFound(c);
  });
}
