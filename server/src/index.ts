import { serve } from '@hono/node-server';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOidcAuth, readConfig, type OidcAuth } from 'oidc-app-auth';
import { icloudSource } from './albums/icloud.ts';
import { immichSource } from './albums/immich.ts';
import { librarySource } from './albums/library.ts';
import { createSafeFetch } from './albums/safeFetch.ts';
import { serverKeyBox } from './ai/keyBox.ts';
import { createApp, DEFAULT_GLYPHS_URL, DEFAULT_TILES_URL, type AuthMode } from './app.ts';
import { parseDevUser } from './auth.ts';
import { openDb } from './db.ts';
import { osrmRouter } from './routes.ts';
import { nominatim, photonGeocoder, photonNamer } from './geocode.ts';
import { createLocalAuth, soloAuth } from './local.ts';
import { authModeFrom } from './mode.ts';
import { countryInfos } from './countries.ts';
import { createOidcIdentities, oidcMembers, oidcResolver } from './oidc.ts';

const env = (k: string) => process.env[k]?.trim() || undefined;
const port = Number(process.env.PORT ?? 3000);
const here = fileURLToPath(new URL('.', import.meta.url));
const dataDir = process.env.DATA_DIR ?? join(here, '..', '..', 'data');
const staticDir = process.env.STATIC_DIR ?? join(here, '..', '..', 'client', 'dist');

// Where accounts come from. Without AUTH_MODE: an OpenID Connect provider when OIDC_ISSUER is set, else Globrr's own accounts.
let authMode: AuthMode;
try {
  authMode = authModeFrom(process.env);
} catch (err) {
  console.error(`${(err as Error).message}\nStopping.`);
  process.exit(1);
}
// DEV_USER=1:Camille:admin stands in for the provider outside production: no sign-in, nothing to configure.
const devUser = authMode === 'oidc' && process.env.NODE_ENV !== 'production' && parseDevUser(process.env.DEV_USER) ? process.env.DEV_USER : undefined;
let oidc: OidcAuth | undefined;
if (authMode === 'oidc' && !devUser) {
  try {
    // Throws, naming what is missing, when the mode is half configured.
    oidc = createOidcAuth({ config: readConfig(), appName: 'Globrr' });
  } catch (err) {
    console.error(`AUTH_MODE=oidc: ${(err as Error).message}\nStopping.`);
    process.exit(1);
  }
}

// The home button of the header leaves for this address (a start page listing the apps); none without it.
const homeHref = env('HOME_URL');
if (homeHref && !/^https?:\/\//.test(homeHref)) {
  console.error(`HOME_URL=${homeHref} is not an http(s) address.\nStopping.`);
  process.exit(1);
}

const db = openDb(join(dataDir, 'globrr.db'));
const local = authMode === 'local' ? createLocalAuth({ db }) : undefined;
// The people the provider vouches for, each linked to a local id (see oidc.ts).
const identities = authMode === 'oidc' ? createOidcIdentities({ db, issuer: oidc?.config.issuer ?? 'dev' }) : undefined;
const solo = authMode === 'none' ? soloAuth(env('GLOBRR_USER') ?? 'Me') : undefined;
// Album links and the Immich import: Immich and iCloud are read by the server, which never reaches a private
// address unless its host is listed here (your own Immich on the local network, for instance).
const photoFetch = createSafeFetch({ allowedHosts: (env('PHOTO_ALLOWED_HOSTS') ?? '').split(',').map((h) => h.trim()).filter(Boolean) });
// Asked when the Photon server does not answer (GEOCODER_FALLBACK_URL=off: no second server).
const backup = env('GEOCODER_FALLBACK_URL') === 'off' ? undefined : nominatim({ baseUrl: env('GEOCODER_FALLBACK_URL') ?? 'https://nominatim.openstreetmap.org' });
// The members' own keys (AI service, Immich) are kept encrypted with SECRET_KEY, or a secret file made in the data directory.
const keyBox = serverKeyBox({ secret: env('SECRET_KEY'), dataDir });
const app = createApp({
  db,
  staticDir,
  authMode,
  local,
  auth: local?.resolver ?? solo?.resolver ?? oidcResolver({ auth: oidc!, identities: identities!, devUser }),
  members: local?.members ?? solo?.members ?? oidcMembers({ identities: identities!, devMembers: process.env.DEV_MEMBERS }),
  authRoutes: oidc ? (request) => oidc.handle(request) : undefined,
  publicOrigin: env('PUBLIC_ORIGIN') ?? oidc?.config.appUrl,
  logoutHref: oidc ? '/auth/logout' : null,
  accountHref: oidc ? oidc.accountPath() : null,
  homeHref: homeHref ?? null,
  tilesUrl: env('MAP_TILES_URL') ?? DEFAULT_TILES_URL,
  glyphsUrl: env('MAP_GLYPHS_URL') ?? DEFAULT_GLYPHS_URL,
  geocoder: photonGeocoder({ baseUrl: env('GEOCODER_URL') ?? 'https://photon.komoot.io', fallback: backup?.search }),
  placeNamer: photonNamer({ baseUrl: env('GEOCODER_URL') ?? 'https://photon.komoot.io', fallback: backup?.name }),
  // Real routes of the legs travelled by road (ROUTER_URL=off: straight lines only).
  router: env('ROUTER_URL') === 'off' ? undefined : osrmRouter({ baseUrl: env('ROUTER_URL') ?? 'https://router.project-osrm.org' }),
  // Public links of trips (PUBLIC_LINKS=off: none can be made, none is served).
  publicLinks: env('PUBLIC_LINKS') !== 'off',
  albums: { immich: immichSource(photoFetch), icloud: icloudSource(photoFetch) },
  // Import from Immich: same network rules as album links.
  importer: { fetch: photoFetch },
  // AI ideas: each member's key is kept encrypted with SECRET_KEY (or a secret file made in the data directory);
  // OpenAI-compatible addresses and custom Anthropic addresses follow the same network rules as album links.
  ai: { box: keyBox, fetch: photoFetch },
  // Photos from Immich: each member's Immich key, kept in the same way, reads their own library.
  library: { box: keyBox, source: librarySource(photoFetch) },
});

// Each country's point and box (about half a second of work) are worked out now, at boot, so the first
// `GET /api/countries` does not wait for them.
countryInfos();

serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`Globrr listening on http://0.0.0.0:${info.port} (static: ${staticDir}, data: ${dataDir}, sign-in: ${authMode}${devUser ? `, DEV_USER=${devUser}` : ''})`);
});
