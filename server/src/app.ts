import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import type { DatabaseSync } from 'node:sqlite';
import { countriesGeojson } from './countries.ts';
import { regionsGeojson } from './regions.ts';
import { authGuard, viewerOf, type AuthResolver } from './auth.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import type { LocalAuth } from './local.ts';
import type { Member, MembersResolver } from './members.ts';
import { registerGeocode } from './geocode.ts';
import { registerAi, type AiOptions } from './ai.ts';
import { registerCalendar } from './calendar.ts';
import { registerComments } from './comments.ts';
import { registerFeed } from './feed.ts';
import { registerImport, type Importer } from './importer.ts';
import { registerOrganizer } from './organizer.ts';
import { registerLibrary, type LibraryOptions } from './library.ts';
import { registerPhotos, type Albums } from './photos.ts';
import { registerShare, registerSharePage } from './share.ts';
import { registerSocial } from './social.ts';
import { registerTrips } from './trips.ts';
import { registerWishlist } from './wishlist.ts';
import type { Router } from './routes.ts';
import type { Geocoder, PlaceNamer } from './types.ts';

export const DEFAULT_TILES_URL = 'https://tiles.openfreemap.org/planet';
export const DEFAULT_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
/** Largest request body the API reads. */
export const MAX_BODY_BYTES = 64 * 1024;

export type AuthMode = 'oidc' | 'local' | 'none';

export interface AppOptions {
  db: DatabaseSync;
  auth: AuthResolver;
  members: MembersResolver;
  staticDir?: string;
  publicOrigin?: string;
  /** same-origin address the sign-out form posts to (`/auth/logout` in `oidc` mode) */
  logoutHref?: string | null;
  /** same-origin address of the link to the provider's account page (`/auth/account` in `oidc` mode) */
  accountHref?: string | null;
  /** where the home button of the header leads (a start page listing the apps); absent: no button */
  homeHref?: string | null;
  /** serves the sign-in routes of the `oidc` mode (/auth/*); answers null for any other path */
  authRoutes?: (request: Request) => Promise<Response | null>;
  /** where accounts come from: an OpenID Connect provider, Globrr itself, or nobody (a single user) */
  authMode?: AuthMode;
  /** the accounts kept by Globrr, when `authMode` is `local` */
  local?: LocalAuth;
  now?: () => number;
  /** number in [0, 1) */
  random?: () => number;
  /** place search for the trip editor; absent: no search */
  geocoder?: Geocoder;
  placeNamer?: PlaceNamer;
  /** real routes of the legs travelled by road; absent: straight lines */
  router?: Router;
  /** album sources (Immich, iCloud) whose photos are listed and proxied; absent: album links are links only */
  albums?: Albums;
  /** how the Immich import reaches the member's server; absent: no import */
  importer?: Importer;
  /** how the members' AI keys are kept and their AI services reached; absent: no AI ideas */
  ai?: AiOptions;
  /** how the members' Immich keys are kept and their libraries read; absent: no photos from a library */
  library?: LibraryOptions;
  /** owners may make a public, read-only link of a trip (default: yes); false: no such page is served */
  publicLinks?: boolean;
  /** vector tiles address given to the map */
  tilesUrl?: string;
  /** address of the map's font files (`{fontstack}` and `{range}` are filled in by the map) */
  glyphsUrl?: string;
}

/** What the route modules receive. */
export type Ctx = Required<Pick<AppOptions, 'db' | 'now' | 'random' | 'publicLinks'>> & Pick<AppOptions, 'geocoder' | 'placeNamer' | 'router' | 'albums' | 'importer' | 'ai' | 'library'> & {
  /** app members by id; `null` if the identity service does not answer */
  group(c: Context): Promise<Map<number, Member> | null>;
  /**
   * The member whose data is being looked at (`?user=`), oneself by default.
   * `null` if that is not a member of the app.
   */
  target(c: Context): Promise<number | null>;
};

export const fail = (c: Context, status: 400 | 403 | 404 | 409 | 413 | 415 | 429 | 503, error: string, message?: Msg | string) => c.json({ error, message: message ? say(message, langOf(c)) : error }, status);

export async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const b: unknown = await c.req.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createApp(opts: AppOptions): Hono {
  const { db, auth, members, staticDir, publicOrigin, logoutHref = null, accountHref = null, homeHref = null, authRoutes, authMode = 'oidc', local, now = () => Date.now(), random = Math.random, publicLinks = true, tilesUrl = DEFAULT_TILES_URL, glyphsUrl = DEFAULT_GLYPHS_URL } = opts;
  const app = new Hono();
  // Responses are compressed when the client accepts it (the API's JSON and the static files alike).
  app.use('*', compress());
  // Pages cannot be put in a frame (clickjacking).
  app.use('*', async (c, next) => {
    await next();
    if (c.res.headers.get('content-type')?.startsWith('text/html')) {
      c.res.headers.set('X-Frame-Options', 'DENY');
      // a page that brings a stricter policy of its own (a shared trip) keeps it
      if (!c.res.headers.has('Content-Security-Policy')) c.res.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
    }
  });
  // The API reads small JSON bodies only: a form post from another site cannot reach it.
  app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => fail(c, 413, 'trop volumineux', m('Requête trop volumineuse.', 'Request too large.')) }));
  app.use('/api/*', async (c, next) => {
    if (['POST', 'PUT', 'PATCH'].includes(c.req.method) && !/^application\/json\b/i.test(c.req.header('content-type') ?? '')) {
      return fail(c, 415, 'type non pris en charge', m('Envoie du JSON (content-type: application/json).', 'Send JSON (content-type: application/json).'));
    }
    return next();
  });
  app.get('/api/health', (c) => c.json({ ok: true }));

  /** Serves files from `staticDir`, imposing their cache policy. */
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
  // PWA files: readable without a session, otherwise installation fails on the sign-in redirect.
  if (staticDir) {
    for (const path of ['/manifest.webmanifest', '/sw.js', '/offline.html']) app.use(path, files({}, () => 'no-cache'));
    app.use('/icons/*', serveStatic({ root: staticDir }));
  }

  // Local accounts: the page loads without a session and shows the sign-in itself; only the API is guarded.
  if (local) {
    local.publicRoutes(app, { secure: (c) => (publicOrigin ?? '').startsWith('https://') || c.req.header('x-forwarded-proto') === 'https' });
  } else {
    app.get('/api/auth/state', (c) => c.json({ mode: authMode }));
  }
  // The sign-in routes answer before the guard: they are how one gets a session.
  if (authRoutes) app.use('/auth/*', async (c, next) => (await authRoutes(c.req.raw)) ?? next());
  // The page of a shared trip is the one thing read without an account: one trip, by its unguessable address.
  registerSharePage(app, { db, now, enabled: publicLinks });
  app.use('*', authGuard({ resolve: auth, pagesPublic: !!local }));
  local?.privateRoutes(app, viewerOf);

  const group: Ctx['group'] = async (c) => {
    const m = await members(c);
    return m ? new Map(m.map((x) => [x.userId, x])) : null;
  };
  const ctx: Ctx = {
    db, now, random, publicLinks,
    geocoder: opts.geocoder,
    placeNamer: opts.placeNamer,
    router: opts.router,
    albums: opts.albums,
    importer: opts.importer,
    ai: opts.ai,
    library: opts.library,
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

  app.get('/api/config', (c) => c.json({ tilesUrl, glyphsUrl }));

  app.get('/api/countries.geojson', (c) => c.body(countriesGeojson(), 200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'private, max-age=604800' }));
  // The regions of one country (states, provinces…), for the regions visited on the globe.
  app.get('/api/regions/:code', (c) => {
    const code = c.req.param('code');
    if (!/^[A-Za-z]{2}$/.test(code)) return c.json({ error: 'introuvable' }, 404);
    return c.body(regionsGeojson(code), 200, { 'Content-Type': 'application/geo+json', 'Cache-Control': 'private, max-age=604800' });
  });

  registerSocial(app, ctx, { authMode, logoutHref, accountHref, homeHref });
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
/** The context of a mounted app: for background tasks and tests. */
export const ctxOf = (app: Hono): Ctx => CTX.get(app)!;

/** Route modules, added as features come. */
const ROUTES: ((app: Hono, ctx: Ctx) => void)[] = [registerTrips, registerOrganizer, registerGeocode, registerPhotos, registerLibrary, registerImport, registerWishlist, registerAi, registerCalendar, registerFeed, registerComments, registerShare];
