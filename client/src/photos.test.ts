import { describe, expect, test } from 'vitest';
import { albumBadge, appendPage, firstPage, hasMore, justify, viewerTotal, keyAction, ratioOf, refreshPage, stepIndex, swipeAction, takenLabel } from './photos.ts';
import type { Photo, PhotosResponse } from './types.ts';

const norm = (s: string | null) => s?.replace(/[  ]/g, ' ');

describe('albumBadge: what Globrr will do with a link (the server’s own rules)', () => {
  test('nothing for an empty field', () => {
    expect(albumBadge('')).toBeNull();
    expect(albumBadge('   ')).toBeNull();
  });
  test('invalid when it is not an https link', () => {
    expect(albumBadge('photos of Lisbon')).toBe('invalid');
    expect(albumBadge('http://example.com/share/abc')).toBe('invalid');
    expect(albumBadge('https://user:pw@example.com/a')).toBe('invalid');
    expect(albumBadge(`https://example.com/${'a'.repeat(500)}`)).toBe('invalid');
  });
  test('each provider', () => {
    expect(albumBadge('https://photos.example.org/share/abcdefghijklmnopqrstuvwxyz012345')).toBe('immich');
    expect(albumBadge('https://photos.example.org/s/lisbon-2025')).toBe('immich');
    expect(albumBadge('https://www.icloud.com/sharedalbum/#B0aGWZuqDGlvwvM')).toBe('icloud');
    expect(albumBadge('https://photos.app.goo.gl/AbCdEf123')).toBe('google');
    expect(albumBadge('https://photos.google.com/share/AF1Qxyz')).toBe('google');
    expect(albumBadge('https://example.com/my-trip')).toBe('link');
  });
  test('surrounding spaces are ignored, as the server trims them', () => {
    expect(albumBadge('  https://photos.app.goo.gl/AbCdEf123 ')).toBe('google');
  });
});

const photo = (id: string, extra: Partial<Photo> = {}): Photo => ({ id, width: 400, height: 300, takenAt: null, video: false, ...extra });
const res = (page: number, ids: string[], extra: Partial<PhotosResponse> = {}): PhotosResponse => ({
  provider: 'immich', openUrl: 'https://p.example/share/x', title: 'Lisbon', total: 300, page, pages: 3, photos: ids.map((id) => photo(id)), error: null, ...extra,
});

describe('paging', () => {
  test('the first page starts the album', () => {
    const a = firstPage(res(1, ['a', 'b']));
    expect(a.photos?.map((p) => p.id)).toEqual(['a', 'b']);
    expect(a.loaded).toBe(1);
    expect(hasMore(a)).toBe(true);
  });
  test('next pages are appended in order, never twice', () => {
    let a = firstPage(res(1, ['a', 'b']));
    a = appendPage(a, res(2, ['c', 'd']));
    expect(a.photos?.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(a.loaded).toBe(2);
    expect(appendPage(a, res(2, ['c', 'd']))).toBe(a); // the same page again: ignored
    a = appendPage(a, res(3, ['d', 'e']));
    expect(a.photos?.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(hasMore(a)).toBe(false);
  });
  test('a page that comes back with an error or without photos leaves what is shown', () => {
    const a = firstPage(res(1, ['a']));
    expect(appendPage(a, res(2, [], { photos: null, error: 'unreachable' }))).toBe(a);
  });
  test('an album without photos inside Globrr (a Google link) has nothing more', () => {
    const a = firstPage(res(1, [], { provider: 'google', photos: null, pages: 0, total: 0, title: null }));
    expect(a.photos).toBeNull();
    expect(hasMore(a)).toBe(false);
  });
  test('a fresh first page that matches what is kept keeps the pages already loaded', () => {
    const kept = appendPage(firstPage(res(1, ['a', 'b'])), res(2, ['c']));
    const same = refreshPage(kept, res(1, ['a', 'b']));
    expect(same.photos?.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(same.loaded).toBe(2);
  });
  test('a fresh first page that differs starts over', () => {
    const kept = appendPage(firstPage(res(1, ['a', 'b'])), res(2, ['c']));
    expect(refreshPage(kept, res(1, ['a', 'x'])).photos?.map((p) => p.id)).toEqual(['a', 'x']);
    expect(refreshPage(kept, res(1, ['a', 'b'], { total: 301 })).loaded).toBe(1);
  });
  test('a refresh that cannot reach the album keeps the photos shown', () => {
    const kept = firstPage(res(1, ['a', 'b']));
    expect(refreshPage(kept, res(1, [], { photos: null, error: 'unreachable' }))).toBe(kept);
  });
  test('an album now gone, protected or blocked replaces the photos shown', () => {
    const kept = firstPage(res(1, ['a', 'b']));
    for (const error of ['gone', 'protected', 'blocked'] as const) {
      const a = refreshPage(kept, res(1, [], { photos: null, error }));
      expect(a.photos).toBeNull();
      expect(a.error).toBe(error);
    }
  });
  test('without photos kept, a failing listing shows its error', () => {
    expect(refreshPage(null, res(1, [], { photos: null, error: 'gone' })).error).toBe('gone');
  });
});

describe('tiles', () => {
  test('the shape of a photo, kept within reason; square when unknown', () => {
    expect(ratioOf(photo('a', { width: 400, height: 300 }))).toBeCloseTo(4 / 3);
    expect(ratioOf(photo('a', { width: null, height: null }))).toBe(1);
    expect(ratioOf(photo('a', { width: 3000, height: 300 }))).toBe(3);
    expect(ratioOf(photo('a', { width: 100, height: 1000 }))).toBe(0.5);
  });
});

describe('viewer', () => {
  test('previous and next stay inside the album (no wrap)', () => {
    expect(stepIndex(0, -1, 5)).toBe(0);
    expect(stepIndex(0, 1, 5)).toBe(1);
    expect(stepIndex(4, 1, 5)).toBe(4);
    expect(stepIndex(9, 0, 5)).toBe(4);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
  test('keys', () => {
    expect(keyAction('ArrowLeft')).toBe('prev');
    expect(keyAction('ArrowRight')).toBe('next');
    expect(keyAction('Escape')).toBe('close');
    expect(keyAction('Home')).toBe('first');
    expect(keyAction('End')).toBe('last');
    expect(keyAction('a')).toBeNull();
  });
  test('swipes: far enough or fast enough, and mostly sideways', () => {
    expect(swipeAction(-120, 10, 400, 400)).toBe('next');
    expect(swipeAction(120, 10, 400, 400)).toBe('prev');
    expect(swipeAction(-30, 0, 400, 400)).toBeNull(); // short and slow
    expect(swipeAction(-40, 0, 80, 400)).toBe('next'); // a flick
    expect(swipeAction(-120, 200, 400, 400)).toBeNull(); // mostly vertical
  });
  test('the date taken, in each language', () => {
    expect(norm(takenLabel('2025-03-12T14:32:00.000Z', 'fr-FR', 'UTC'))).toBe('mercredi 12 mars 2025 à 14:32');
    expect(norm(takenLabel('2025-03-12T14:32:00.000Z', 'en-GB', 'UTC'))).toBe('Wednesday, 12 March 2025 at 14:32');
    expect(takenLabel(null, 'en-GB')).toBeNull();
    expect(takenLabel('not a date', 'en-GB')).toBeNull();
  });
});

describe('justified rows', () => {
  test('rows fill the width exactly at one height each; the last row keeps the target height', () => {
    const rows = justify([1.5, 1.5, 1, 0.75, 1.5, 1.5, 1.5, 1], 300, 100, 4);
    for (const r of rows.slice(0, -1)) {
      const used = r.widths.reduce((a, b) => a + b, 0) + 4 * (r.widths.length - 1);
      expect(used).toBeCloseTo(300, 5);
      expect(r.height).toBeGreaterThan(60);
      expect(r.height).toBeLessThanOrEqual(140);
    }
    expect(rows.at(-1)).toEqual({ height: 100, widths: [100] });
    expect(rows.flatMap((r) => r.widths)).toHaveLength(8);
  });
  test('a lone very wide photo is never taller than allowed', () => {
    const rows = justify([3], 300, 100, 4);
    expect(rows[0].height).toBe(100);
    expect(rows[0].widths[0]).toBe(300);
  });
  test('nothing without width', () => {
    expect(justify([1, 2], 0, 100, 4)).toEqual([]);
  });
});

describe('viewer total (videos left out, as in the viewer)', () => {
  test('all loaded: the images loaded', () => {
    const a = firstPage(res(1, ['a', 'b', 'c'], { total: 3, pages: 1 }));
    a.photos![1] = { ...a.photos![1], video: true };
    expect(viewerTotal(a)).toBe(2);
  });
  test('more to come: the album total less the videos seen so far', () => {
    const a = firstPage(res(1, ['a', 'b', 'c'], { total: 300, pages: 3 }));
    a.photos![1] = { ...a.photos![1], video: true };
    expect(viewerTotal(a)).toBe(299);
  });
});
