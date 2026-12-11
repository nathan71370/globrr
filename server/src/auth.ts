import type { Context, MiddlewareHandler } from 'hono';
import { langOf, m, say, type Lang } from './i18n.ts';

export interface Viewer {
  userId: number;
  pseudo: string;
  isAdmin: boolean;
  /** absolute address of the person's picture, when the sign-in mode provides one */
  avatarUrl?: string | null;
}

/**
 * - `ok`          signed in (in `oidc` mode, who may get in is decided by the provider or OIDC_ALLOWED_GROUPS)
 * - `signedOut`   no valid session
 * - `unavailable` the identity provider does not answer: fail closed
 */
export type AuthState =
  | { status: 'ok'; viewer: Viewer }
  | { status: 'signedOut' }
  | { status: 'unavailable' };

export type AuthResolver = (c: Context) => Promise<AuthState>;

/** `DEV_USER=1:Camille:admin` — hors production seulement. */
export function parseDevUser(raw: string | undefined): Viewer | null {
  if (!raw) return null;
  const [id, pseudo, flag] = raw.split(':');
  const userId = Number(id);
  if (!Number.isInteger(userId) || !pseudo) return null;
  return { userId, pseudo, isAdmin: flag === 'admin' };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

function page(lang: Lang, title: string, body: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} — Globrr</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;color:#e9e6df;text-align:center;background:#121113}main{padding:32px;max-width:420px}h1{font-size:1.6rem;margin:0 0 12px}p{color:#a39f97;line-height:1.5;margin:0}button,a.btn{display:inline-block;margin-top:28px;padding:10px 20px;border:0;border-radius:10px;background:#e9e6df;color:#121113;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}</style></head>
<body><main>${body}</main></body></html>`;
}

/** Where sign-in starts in `oidc` mode (same origin), coming back to the local path `next`. */
export const loginPath = (next = '/'): string => (next === '/' ? '/auth/login' : `/auth/login?next=${encodeURIComponent(next)}`);

export interface GuardOptions {
  resolve: AuthResolver;
  /** les pages passent sans session (le client affiche la connexion) ; l'API reste gardée */
  pagesPublic?: boolean;
}

/**
 * Guards everything but /api/health (the sign-in routes are mounted before it). Without a session,
 * pages go to the sign-in and come back; the API answers in JSON (401/503) with the sign-in address to follow.
 */
export function authGuard({ resolve, pagesPublic }: GuardOptions): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path === '/api/health') return next();
    const isApi = c.req.path.startsWith('/api/');
    if (pagesPublic && !isApi) return next();
    const state = await resolve(c);
    const lang = langOf(c);
    if (state.status === 'ok') {
      c.set('viewer' as never, state.viewer as never);
      return next();
    }
    if (state.status === 'signedOut') {
      // Local accounts: the client shows its own sign-in screen, there is no address to follow.
      if (isApi || !['GET', 'HEAD'].includes(c.req.method)) return c.json({ error: 'non connecté', loginUrl: pagesPublic ? null : loginPath() }, 401);
      const url = new URL(c.req.url);
      return c.redirect(loginPath(url.pathname + url.search), 302);
    }
    if (isApi) return c.json({ error: 'service de connexion indisponible' }, 503);
    return c.html(page(lang, say(m('Indisponible', 'Unavailable'), lang), say(m('<h1>Connexion indisponible</h1><p>Le service d’identité ne répond pas. Réessaie dans un instant.</p><a class="btn" href="">Réessayer</a>', '<h1>Sign-in unavailable</h1><p>The identity service is not responding. Try again in a moment.</p><a class="btn" href="">Try again</a>'), lang)), 503);
  };
}

export function viewerOf(c: Context): Viewer {
  return c.get('viewer' as never) as Viewer;
}
