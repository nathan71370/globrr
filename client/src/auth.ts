/** What `/api/auth/state` answers. `setup`: no account exists yet. */
export type AuthInfo = { mode: 'oidc' | 'local' | 'none'; setup?: boolean; invite?: { valid: boolean; pseudo: string | null } };
export type AuthView = 'setup' | 'login' | 'join' | 'reset' | 'deadLink';

export const inviteLink = (origin: string, token: string) => `${origin}/#/rejoindre/${token}`;

export function inviteFromHash(hash: string): string | null {
  const [, a, b] = hash.replace(/^#/, '').split('/');
  return a === 'rejoindre' && b ? b : null;
}

export function authView(info: AuthInfo): AuthView {
  if (info.setup) return 'setup';
  if (!info.invite) return 'login';
  if (!info.invite.valid) return 'deadLink';
  return info.invite.pseudo ? 'reset' : 'join';
}

/** Where to go when the session is over: the sign-in address, coming back to the screen one was on. */
export function signInUrl(loginUrl: string, at: { pathname: string; search: string; hash: string }): string {
  const here = at.pathname + at.search + at.hash;
  return loginUrl === '/auth/login' && here !== '/' ? `${loginUrl}?next=${encodeURIComponent(here)}` : loginUrl;
}

/** The link to the provider's account page, which links back to the screen one was on. */
export function accountUrl(accountHref: string, at: { pathname: string; search: string; hash: string }): string {
  const here = at.pathname + at.search + at.hash;
  return here !== '/' ? `${accountHref}?next=${encodeURIComponent(here)}` : accountHref;
}
