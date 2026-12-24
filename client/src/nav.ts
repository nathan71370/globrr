import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  /** `step`: a step of the trip to open it on (`#/trip/12?step=34`). */
  | { name: 'trip'; id: number; step?: number }
  | { name: 'edit'; id: number }
  | { name: 'new' }
  | { name: 'members' }
  | { name: 'member'; userId: number }
  | { name: 'memberTrip'; userId: number; id: number; step?: number }
  | { name: 'settings' }
  | { name: 'import' }
  | { name: 'timeline' }
  | { name: 'wishlist' }
  | { name: 'draw' }
  | { name: 'ideas' }
  | { name: 'recap'; year: number | null };

const num = (s: string | undefined): number | null => (s && /^\d+$/.test(s) ? Number(s) : null);

export function parse(hash: string): Route {
  const [, a, b, c, d] = hash.replace(/^#/, '').split('?')[0].split('/');
  switch (a) {
    case 'trip': {
      const id = num(b);
      if (id === null) return { name: 'home' };
      if (c === 'edit') return { name: 'edit', id };
      const step = num(new URLSearchParams(hash.split('?')[1] ?? '').get('step') ?? undefined);
      return step === null ? { name: 'trip', id } : { name: 'trip', id, step };
    }
    case 'new': return { name: 'new' };
    case 'u': {
      const userId = num(b);
      if (userId === null) return { name: 'members' };
      const id = c === 'trip' ? num(d) : null;
      if (id === null) return { name: 'member', userId };
      const step = num(new URLSearchParams(hash.split('?')[1] ?? '').get('step') ?? undefined);
      return step === null ? { name: 'memberTrip', userId, id } : { name: 'memberTrip', userId, id, step };
    }
    case 'members': return { name: 'members' };
    case 'settings': return { name: 'settings' };
    case 'import': return b === 'timeline' ? { name: 'timeline' } : { name: 'import' };
    case 'wishlist': return { name: 'wishlist' };
    case 'draw': return { name: 'draw' };
    case 'ideas': return { name: 'ideas' };
    case 'recap': return { name: 'recap', year: num(b) };
    default: return { name: 'home' };
  }
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
let cached = { hash: '', route: { name: 'home' } as Route };
function snapshot(): Route {
  if (cached.hash !== location.hash) cached = { hash: location.hash, route: parse(location.hash) };
  return cached.route;
}
export const useRoute = (): Route => useSyncExternalStore(subscribe, snapshot);
export const go = (hash: string) => { location.hash = hash; };
/** Goes to `hash` without leaving the current screen in the history (a deleted trip, a trip just created). */
export const replace = (hash: string) => { location.replace(hash); };
