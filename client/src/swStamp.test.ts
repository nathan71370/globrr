import { expect, test } from 'vitest';
import source from '../public/sw.js?raw';
import { stampServiceWorker } from './swStamp.ts';

const sw = "const CACHE = 'globrr-__BUILD__';";

test('the cache name follows the build, whatever the order of the files', () => {
  const a = stampServiceWorker(sw, ['index-aaa.js', 'index-bbb.css']);
  expect(a).not.toContain('__BUILD__');
  expect(stampServiceWorker(sw, ['index-bbb.css', 'index-aaa.js'])).toBe(a);
  expect(stampServiceWorker(sw, ['index-ccc.js', 'index-bbb.css'])).not.toBe(a);
});

/** The worker's own file, run with a stand-in for its global: what it listens to and its helpers. */
function worker(stamped: boolean) {
  const code = stamped ? stampServiceWorker(source, ['index-aaa.js', 'Organizer-bbb.js', "bad'name.js"]) : source;
  const listeners: Record<string, unknown> = {};
  const self = { addEventListener: (name: string, fn: unknown) => { listeners[name] = fn; }, location: { origin: 'https://globe.example.com' } };
  const out = new Function('self', 'caches', 'fetch', `${code}\nreturn { CACHE, DATA, ASSETS, keptOffline, isSignOut };`)(self, {}, () => {}) as {
    CACHE: string; DATA: string; ASSETS: string[]; keptOffline(u: URL): boolean; isSignOut(u: URL): boolean;
  };
  return { ...out, listeners };
}
const url = (path: string) => new URL(path, 'https://globe.example.com');

test('the worker keeps the build\'s files; unstamped (never served that way) it still runs', () => {
  const w = worker(true);
  expect(w.ASSETS).toEqual(['/assets/Organizer-bbb.js', '/assets/index-aaa.js']);
  expect(w.CACHE).not.toContain('__BUILD__');
  expect(w.DATA).not.toBe(w.CACHE);
  expect(Object.keys(w.listeners).sort()).toEqual(['activate', 'fetch', 'install']);
  expect(worker(false).ASSETS).toEqual([]);
});

test('kept for offline reading: one\'s own trips and organizers, never another member\'s globe or anything else', () => {
  const { keptOffline, isSignOut } = worker(true);
  for (const path of ['/api/me', '/api/trips', '/api/trips/12/organizer', '/api/trips/12/organizer/shared', '/api/trips/12/comments', '/api/config', '/api/countries.geojson', '/api/countries', '/api/people', '/api/wishlist'])
    expect(keptOffline(url(path)), path).toBe(true);
  for (const path of ['/api/trips?user=2', '/api/users/2/wishlist', '/api/members', '/api/feed', '/api/ai/settings', '/api/trips/12/share', '/api/trips/12/photos', '/api/trips/12/calendar.ics', '/api/geocode?q=paris', '/api/import/immich', '/share/abc', '/api/trips/12/organizer?x=1', '/api/health'])
    expect(keptOffline(url(path)), path).toBe(false);
  expect(isSignOut(url('/auth/logout'))).toBe(true);
  expect(isSignOut(url('/api/auth/logout'))).toBe(true);
  expect(isSignOut(url('/auth/login'))).toBe(false);
});
