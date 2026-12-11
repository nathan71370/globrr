import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import type { DatabaseSync } from 'node:sqlite';
import { countriesGeojson } from './countries.ts';
import { authGuard, viewerOf, type AuthResolver } from './auth.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import type { LocalAuth } from './local.ts';
import type { Member, MembersResolver } from './members.ts';
import { registerTrips } from './trips.ts';
import type { Geocoder, Me, MemberSummary } from './types.ts';

export const DEFAULT_TILES_URL = 'https://tiles.openfreemap.org/planet';

export type AuthMode = 'oidc' | 'local' | 'none';

export interface AppOptions {
  db: DatabaseSync;
  auth: AuthResolver;
  members: MembersResolver;
  staticDir?: string;
  publicOrigin?: string;
  /** same-origin address the sign-out form posts to (`/auth/logout` in `oidc` mode) */
  logoutHref?: string | null;
  /** serves the sign-in routes of the `oidc` mode (/auth/*); answers null for any other path */
  authRoutes?: (request: Request) => Promise<Response | null>;
  /** where accounts come from: an OpenID Connect provider, Globrr itself, or nobody (a single user) */
  authMode?: AuthMode;
  /** les comptes tenus par Globrr, quand `authMode` vaut `local` */
  local?: LocalAuth;
  now?: () => number;
  /** nombre dans [0, 1[ */
  random?: () => number;
  /** place search for the trip editor; absent: no search */
  geocoder?: Geocoder;
  /** vector tiles address given to the map */
  tilesUrl?: string;
}

/** Ce que reçoivent les modules de routes. */
export type Ctx = Required<Pick<AppOptions, 'db' | 'now' | 'random'>> & Pick<AppOptions, 'geocoder'> & {
  /** app members by id; `null` if the identity service does not answer */
  group(c: Context): Promise<Map<number, Member> | null>;
  /**
   * The member whose data is being looked at (`?user=`), oneself by default.
   * `null` if that is not a member of the app.
   */
  target(c: Context): Promise<number | null>;
};

export const fail = (c: Context, status: 400 | 403 | 404 | 409 | 429 | 503, error: string, message?: Msg | string) => c.json({ error, message: message ? say(message, langOf(c)) : error }, status);

export async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const b: unknown = await c.req.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createApp(opts: AppOptions): Hono {
  const { db, auth, members, staticDir, publicOrigin, logoutHref = null, authRoutes, authMode = 'oidc', local, now = () => Date.now(), random = Math.random, tilesUrl = DEFAULT_TILES_URL } = opts;
  const app = new Hono();
  app.get('/api/health', (c) => c.json({ ok: true }));

  /** Sert des fichiers de `staticDir` en imposant leur politique de cache. */
  const files = (o: { path?: string }, pick: (path: string) => string | null): MiddlewareHandler => {
    const serve = serveStatic({ root: staticDir!, ...o });
    return async (c, next) => {
      const res = await serve(c, next);
      const out = res ?? c.res;
      const policy = out.ok ? pick(o.path ?? c.req.path) : null;
      if (policy) out.headers.set('Cache-Control', policy);
      return res;
    };
  };
  const isPage = (path: string) => path === '/' || path.endsWith('.html') || !/\.[a-z0-9]+$/i.test(path);
  // Fichiers de la PWA : lisibles sans session, sinon l'installation échoue sur la redirection de connexion.
  if (staticDir) {
    for (const path of ['/manifest.webmanifest', '/sw.js', '/offline.html']) app.use(path, files({}, () => 'no-cache'));
    app.use('/icons/*', serveStatic({ root: staticDir }));
  }

  // Comptes locaux : la page se charge sans session et affiche elle-même la connexion ; seule l'API est gardée.
  if (local) {
    local.publicRoutes(app, { secure: (c) => (publicOrigin ?? '').startsWith('https://') || c.req.header('x-forwarded-proto') === 'https' });
  } else {
    app.get('/api/auth/state', (c) => c.json({ mode: authMode }));
  }
  // The sign-in routes answer before the guard: they are how one gets a session.
  if (authRoutes) app.use('/auth/*', async (c, next) => (await authRoutes(c.req.raw)) ?? next());
  app.use('*', authGuard({ resolve: auth, pagesPublic: !!local }));
  local?.privateRoutes(app, viewerOf);

  const group: Ctx['group'] = async (c) => {
    const m = await members(c);
    return m ? new Map(m.map((x) => [x.userId, x])) : null;
  };
  const ctx: Ctx = {
    db, now, random,
    geocoder: opts.geocoder,
    group,
    async target(c) {
      const me = viewerOf(c).userId;
      const raw = c.req.query('user');
      if (raw === undefined || raw === '') return me;
      const id = Number(raw);
      if (!Number.isInteger(id)) return null;
      if (id === me) return me;
      const g = await group(c);
      return g?.has(id) ? id : null;
    },
  };

  app.get('/api/config', (c) => c.json({ tilesUrl }));

  app.get('/api/me', (c) => {
    const v = viewerOf(c);
    const me: Me = {
      userId: v.userId,
      pseudo: v.pseudo,
      isAdmin: v.isAdmin,
      avatarUrl: v.avatarUrl ?? null,
      logoutHref,
      authMode,
    };
    return c.json(me);
  });

  app.get('/api/countries.geojson', (c) => c.body(countriesGeojson(), 200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'public, max-age=604800' }));

  // The app members.
  app.get('/api/members', async (c) => {
    const g = await group(c);
    if (!g) return fail(c, 503, 'identite_indisponible', m('La liste des membres est indisponible pour le moment.', 'The member list is unavailable right now.'));
    const out: MemberSummary[] = [...g.values()].map((x) => ({ userId: x.userId, pseudo: x.pseudo, avatarUrl: x.avatarUrl ?? null }));
    return c.json(out.sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr')));
  });

  for (const register of ROUTES) register(app, ctx);
  CTX.set(app, ctx);

  app.all('/api/*', (c) => c.json({ error: 'introuvable' }, 404));
  if (staticDir) {
    app.use('/assets/*', files({}, () => 'public, max-age=31536000, immutable'));
    app.use('/*', files({}, (path) => (isPage(path) ? 'no-cache' : null)));
    app.get('/*', files({ path: 'index.html' }, () => 'no-cache'));
  }
  return app;
}

const CTX = new WeakMap<Hono, Ctx>();
/** Le contexte d'une application montée : pour les tâches de fond et les tests. */
export const ctxOf = (app: Hono): Ctx => CTX.get(app)!;

/** Route modules, added as features come. */
const ROUTES: ((app: Hono, ctx: Ctx) => void)[] = [registerTrips];
