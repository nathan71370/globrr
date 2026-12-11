// Where accounts come from, decided once at startup from the environment.
import type { AuthMode } from './app.ts';

type Env = Record<string, string | undefined>;

const MOVED =
  'the "sso" sign-in mode was replaced by standard OpenID Connect. Set AUTH_MODE=oidc with OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and APP_URL ' +
  '(plus OIDC_SCOPES if your provider needs a scope to send groups), and remove AUTH_INTERNAL_URL, AUTH_PUBLIC_URL and AUTH_APP_SLUG. See "Accounts" in the README. / ' +
  'le mode de connexion « sso » est remplacé par OpenID Connect : règle AUTH_MODE=oidc avec OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET et APP_URL.';

/**
 * `local`, `none` or `oidc`. Without AUTH_MODE: `oidc` when an issuer is given (or a DEV_USER outside
 * production), else `local`. Throws rather than guess when the environment still describes the retired
 * `sso` mode: an upgrade must never land silently on another kind of accounts.
 */
export function authModeFrom(env: Env): AuthMode {
  const get = (key: string) => env[key]?.trim() || undefined;
  const asked = get('AUTH_MODE');
  if (asked === 'sso') throw new Error(`AUTH_MODE=sso is no longer supported: ${MOVED}`);
  if (asked === 'local' || asked === 'none' || asked === 'oidc') return asked;
  if (asked) throw new Error(`AUTH_MODE=${asked} unknown: local, none, oidc. / AUTH_MODE=${asked} inconnu : local, none, oidc.`);
  if (get('OIDC_ISSUER')) return 'oidc';
  if (env.NODE_ENV !== 'production' && get('DEV_USER')) return 'oidc';
  if (get('AUTH_INTERNAL_URL')) throw new Error(`AUTH_INTERNAL_URL is set without AUTH_MODE: ${MOVED}`);
  return 'local';
}
