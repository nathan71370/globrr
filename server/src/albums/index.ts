// What an album source gives the photo routes: a listing (ids and shapes, no image) and one image at a time.
import { BlockedAddress } from './safeFetch.ts';

export type Photo = { id: string; width: number | null; height: number | null; takenAt: string | null; video: boolean };
/** `photos`: at most MAX_PHOTOS, oldest first; `total`: how many the album really holds. */
export type AlbumListing = { photos: Photo[]; total: number; title: string | null };
export type AlbumError = 'gone' | 'protected' | 'unreachable' | 'blocked';

export const MAX_PHOTOS = 2000;

export class AlbumFailure extends Error {
  reason: AlbumError;
  constructor(reason: AlbumError) {
    super(`album ${reason}`);
    this.name = 'AlbumFailure';
    this.reason = reason;
  }
}

export interface AlbumSource<R> {
  list(ref: R): Promise<AlbumListing>;
  image(ref: R, photoId: string, size: 'thumb' | 'full'): Promise<Response>;
}

/** Any failure as an AlbumFailure: refusals of the guarded fetch are `blocked`, everything else unexpected is `unreachable`. */
export function asFailure(err: unknown): AlbumFailure {
  if (err instanceof AlbumFailure) return err;
  if (err instanceof BlockedAddress) return new AlbumFailure('blocked');
  return new AlbumFailure('unreachable');
}

/** A date as an ISO string in UTC, or null. Timestamps without a zone are read as UTC. */
export function isoDate(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null;
  const s = /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? `${v}Z` : v;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Oldest first, undated last; order kept among equals. Capped at MAX_PHOTOS. */
export function oldestFirst(photos: Photo[]): Photo[] {
  return photos
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.takenAt ?? '￿').localeCompare(b.p.takenAt ?? '￿') || a.i - b.i)
    .slice(0, MAX_PHOTOS)
    .map((x) => x.p);
}

export const dimension = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e6 ? Math.round(v) : null);
