import { useSyncExternalStore } from 'react';

export type Route = { name: 'home' } | { name: 'members' } | { name: 'settings' };

export function parse(hash: string): Route {
  const [, a] = hash.replace(/^#/, '').split('/');
  switch (a) {
    case 'membres': return { name: 'members' };
    case 'reglages': return { name: 'settings' };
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
