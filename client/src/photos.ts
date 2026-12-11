// Album photos on the client: what a link will do (the server's own rules, bundled), the pages of a listing
// as they arrive, and the small sums of the viewer. Pure: no React, no request.
import { detectAlbum, normalizeAlbumUrl } from '../../server/src/albums/detect.ts';
import type { AlbumError, Photo, PhotosResponse } from './types.ts';

export type Provider = NonNullable<PhotosResponse['provider']>;

/** What the album field says about its text: nothing (empty), `invalid`, or the service the link points to. */
export function albumBadge(text: string): Provider | 'invalid' | null {
  const url = normalizeAlbumUrl(text);
  if (url === null) return null;
  if (url === undefined) return 'invalid';
  return detectAlbum(url).provider;
}

/** Albums whose photos are shown inside Globrr; the others only open. */
export const showsPhotos = (p: Provider | null): p is 'immich' | 'icloud' => p === 'immich' || p === 'icloud';

/** An album as shown: the listing's pages read so far (`loaded`), put end to end. */
export type Album = {
  provider: Provider | null;
  openUrl: string | null;
  title: string | null;
  total: number;
  pages: number;
  loaded: number;
  photos: Photo[] | null;
  error: AlbumError | null;
};

export function firstPage(r: PhotosResponse): Album {
  return { provider: r.provider, openUrl: r.openUrl, title: r.title, total: r.total, pages: r.pages, loaded: r.photos ? 1 : 0, photos: r.photos, error: r.error };
}

/** The next page, added after the ones shown; anything else (a page again, a failure) changes nothing. */
export function appendPage(a: Album, r: PhotosResponse): Album {
  if (!a.photos || !r.photos || r.page !== a.loaded + 1) return a;
  const seen = new Set(a.photos.map((p) => p.id));
  return { ...a, total: r.total, pages: r.pages, loaded: r.page, photos: [...a.photos, ...r.photos.filter((p) => !seen.has(p.id))] };
}

/**
 * A fresh first page over what is kept: the same album (same total, same first photos) keeps the pages already
 * read; a changed one starts over; a failure keeps the photos shown (they were good a moment ago).
 */
export function refreshPage(kept: Album | null, r: PhotosResponse): Album {
  if (!kept) return firstPage(r);
  // Not reachable for now: what was shown a moment ago stays. Gone, protected or blocked: say so.
  if (!r.photos) return kept.photos && r.provider === kept.provider && r.error === 'unreachable' ? kept : firstPage(r);
  const same = kept.photos !== null && kept.provider === r.provider && kept.total === r.total && kept.pages === r.pages
    && r.photos.every((p, i) => kept.photos![i]?.id === p.id);
  return same ? { ...kept, title: r.title, openUrl: r.openUrl, error: null } : firstPage(r);
}

export const hasMore = (a: Album): boolean => a.photos !== null && a.loaded < a.pages;

/** How many images the viewer goes through (videos open the album): those loaded, or the album's total less the videos seen so far while more pages remain. */
export function viewerTotal(a: Album): number {
  const photos = a.photos ?? [];
  const videos = photos.filter((p) => p.video).length;
  const images = photos.length - videos;
  return hasMore(a) ? Math.max(images, a.total - videos) : images;
}

/** Width over height for a tile: square when unknown, and never thinner than 1:2 nor wider than 3:1. */
export function ratioOf(p: Photo): number {
  if (!p.width || !p.height) return 1;
  return Math.min(3, Math.max(0.5, p.width / p.height));
}

// ---- the viewer ----

/** `i + delta`, kept inside `0 … n - 1` (the viewer stops at both ends). */
export const stepIndex = (i: number, delta: number, n: number): number => (n <= 0 ? 0 : Math.max(0, Math.min(n - 1, i + delta)));

export type ViewerAction = 'prev' | 'next' | 'first' | 'last' | 'close';
const KEYS: Record<string, ViewerAction> = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', Escape: 'close' };
export const keyAction = (key: string): ViewerAction | null => KEYS[key] ?? null;

/** A finished touch gesture: a quarter of the width, or a quick flick, mostly sideways. */
export function swipeAction(dx: number, dy: number, ms: number, width: number): 'prev' | 'next' | null {
  if (Math.abs(dy) > Math.abs(dx)) return null;
  const far = Math.abs(dx) > width / 4;
  const flick = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, ms) > 0.35;
  if (!far && !flick) return null;
  return dx < 0 ? 'next' : 'prev';
}

/** "mercredi 12 mars 2025 à 14:32" / "Wednesday 12 March 2025 at 14:32"; null without a (valid) date. */
export function takenLabel(iso: string | null, loc: string, timeZone?: string): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat(loc, { dateStyle: 'full', timeStyle: 'short', timeZone }).format(t);
}

/**
 * Justified rows: photos (by width/height ratio) go into rows that fill `width` exactly, each row at one height,
 * as close above `target` as the photos allow; the last, unfinished row keeps the target height.
 */
export function justify(ratios: number[], width: number, target: number, gap: number): { height: number; widths: number[] }[] {
  if (width <= 0) return [];
  const rows: { height: number; widths: number[] }[] = [];
  let row: number[] = [];
  const heightOf = (xs: number[]) => (width - gap * (xs.length - 1)) / xs.reduce((a, b) => a + b, 0);
  const close = (xs: number[]) => { const height = heightOf(xs); rows.push({ height, widths: xs.map((x) => x * height) }); };
  for (const r of ratios) {
    row.push(r);
    const height = heightOf(row);
    if (height > target) continue;
    // Closing here makes the row shorter than wanted: without this photo it may be closer (it then starts the next row).
    const without = row.length > 1 ? heightOf(row.slice(0, -1)) : Infinity;
    if (without - target < target - height) { close(row.slice(0, -1)); row = [r]; }
    else { close(row); row = []; }
  }
  if (row.length) rows.push({ height: target, widths: row.map((x) => x * target) });
  return rows;
}
