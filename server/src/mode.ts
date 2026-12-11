// Where accounts come from, decided once at startup from the environment.
import type { AuthMode } from './app.ts';

type Env = Record<string, string | undefined>;

/**
 * `local`, `none` or `oidc`. Without AUTH_MODE: `oidc` when an issuer is given (or a DEV_USER outside
 * production), else `local`. An unknown AUTH_MODE value throws rather than guess.
 */
export function authModeFrom(env: Env): AuthMode {
  const get = (key: string) => env[key]?.trim() || undefined;
  const asked = get('AUTH_MODE');
  if (asked === 'local' || asked === 'none' || asked === 'oidc') return asked;
  if (asked) throw new Error(`AUTH_MODE=${asked} unknown: local, none, oidc. / AUTH_MODE=${asked} inconnu : local, none, oidc.`);
  if (get('OIDC_ISSUER')) return 'oidc';
  if (env.NODE_ENV !== 'production' && get('DEV_USER')) return 'oidc';
  return 'local';
}
