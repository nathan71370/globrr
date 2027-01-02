import type { Hono } from 'hono';
import { viewerOf } from './auth.ts';
import { todayOf } from './dates.ts';
import { m } from './i18n.ts';
import { fail, type Ctx } from './app.ts';
import { statsOf } from './stats.ts';
import { tripsOf } from './trips.ts';
import type { MemberEntry, MeResponse } from './types.ts';

export function registerSocial(app: Hono, ctx: Ctx, info: { authMode: MeResponse['authMode']; logoutHref: string | null; accountHref: string | null; homeHref: string | null }): void {
  app.get('/api/me', (c) => {
    const v = viewerOf(c);
    const out: MeResponse = {
      me: { userId: v.userId, pseudo: v.pseudo, isAdmin: v.isAdmin, avatarUrl: v.avatarUrl ?? null },
      authMode: info.authMode,
      logoutHref: info.logoutHref,
      accountHref: info.accountHref,
      homeHref: info.homeHref,
    };
    return c.json(out);
  });

  app.get('/api/members', async (c) => {
    const g = await ctx.group(c);
    if (!g) return fail(c, 503, 'identite_indisponible', m('La liste des membres est indisponible pour le moment.', 'The member list is unavailable right now.'));
    const viewer = viewerOf(c).userId;
    const today = todayOf(ctx.now());
    const members: MemberEntry[] = [];
    for (const x of g.values()) {
      const trips = tripsOf(ctx.db, x.userId, today);
      if (!trips.length && x.userId !== viewer) continue;
      members.push({ userId: x.userId, pseudo: x.pseudo, avatarUrl: x.avatarUrl ?? null, stats: statsOf(trips), planned: trips.filter((t) => t.state === 'planned').length });
    }
    members.sort((a, b) => Number(b.userId === viewer) - Number(a.userId === viewer)
      || b.stats.countries.length - a.stats.countries.length
      || a.pseudo.localeCompare(b.pseudo, 'fr'));
    return c.json({ members });
  });
}
