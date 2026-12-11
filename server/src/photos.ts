// The photos of a trip's or a step's album: a page of the listing, and each image through the server
// (the album services do not allow the browser to read them across origins). Nothing is stored:
// listings live in memory for a few minutes, images are streamed through.
import type { Context, Hono } from 'hono';
import { fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { detectAlbum, type AlbumRef } from './albums/detect.ts';
import { AlbumFailure, type AlbumError, type AlbumListing, type AlbumSource } from './albums/index.ts';
import { m } from './i18n.ts';
import type { PhotosResponse } from './types.ts';

type Row = Record<string, any>;
export type Albums = {
  immich: AlbumSource<Extract<AlbumRef, { provider: 'immich' }>>;
  icloud: AlbumSource<Extract<AlbumRef, { provider: 'icloud' }>>;
};

const PAGE_SIZE = 120;
const LISTING_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const MAX_ALBUMS = 200;
const LISTINGS_PER_MINUTE = 60;
const IMAGES_PER_MINUTE = 1200;
const WINDOW_MS = 60_000;
/** Raster images only: an SVG can carry script. */
const IMAGE_TYPE = /^image\/(jpeg|png|webp|avif|gif|heic|heif)$/;

/** The albums whose photos Globrr lists. */
type Listed = Extract<AlbumRef, { provider: 'immich' | 'icloud' }>;
type Kept = { at: number; listing: AlbumListing | null; ids: Set<string>; error: AlbumError | null };

/** One cache entry per album, however its link is spelled (trailing slash, query, locale…). */
const albumKey = (ref: Listed): string =>
  ref.provider === 'immich' ? `immich ${ref.origin} ${ref.slug ? 'slug' : 'key'} ${ref.key}` : `icloud ${ref.token}`;

/** Requests per member over the last minute, at most `limit`. */
function rateLimit(now: () => number, limit: number) {
  const recent = new Map<number, number[]>();
  return (userId: number): boolean => {
    const t = now();
    const times = (recent.get(userId) ?? []).filter((x) => t - x < WINDOW_MS);
    const ok = times.length < limit;
    if (ok) times.push(t);
    recent.set(userId, times);
    if (recent.size > 1000) for (const [id, xs] of recent) if (xs.every((x) => t - x >= WINDOW_MS)) recent.delete(id);
    return ok;
  };
}

export function registerPhotos(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  const listingAllowed = rateLimit(now, LISTINGS_PER_MINUTE);
  const imageAllowed = rateLimit(now, IMAGES_PER_MINUTE);
  /** per album (albumKey); insertion order = age, for eviction */
  const cache = new Map<string, Kept>();
  /** listings being read, so concurrent requests share one */
  const pending = new Map<string, Promise<Kept>>();

  const id = (s: string) => (/^\d+$/.test(s) ? Number(s) : -1);
  const notFound = (c: Context) => fail(c, 404, 'introuvable', m('Introuvable.', 'Not found.'));
  const tooMany = (c: Context) => fail(c, 429, 'trop_de_requetes', m('Trop de demandes de photos, réessaie dans une minute.', 'Too many photo requests, try again in a minute.'));

  /** The album link of a trip or step, if its owner is a member the viewer may read (any member, as for trips). */
  async function albumOf(c: Context, kind: 'trips' | 'steps', raw: string): Promise<{ url: string | null } | null> {
    const row = (kind === 'trips'
      ? db.prepare('SELECT user_id, album_url FROM trips WHERE id = ?').get(id(raw))
      : db.prepare('SELECT t.user_id, s.album_url FROM steps s JOIN trips t ON t.id = s.trip_id WHERE s.id = ?').get(id(raw))) as Row | undefined;
    if (!row) return null;
    if (row.user_id !== viewerOf(c).userId) {
      const group = await ctx.group(c);
      if (!group?.has(row.user_id)) return null;
    }
    return { url: typeof row.album_url === 'string' ? row.album_url : null };
  }

  async function read(ref: Listed): Promise<Kept> {
    const at = now();
    try {
      // Without sources (not configured) a known album is simply not reachable: the link stays.
      if (!ctx.albums) throw new AlbumFailure('unreachable');
      const listing = ref.provider === 'immich' ? await ctx.albums.immich.list(ref) : await ctx.albums.icloud.list(ref);
      return { at, listing, ids: new Set(listing.photos.map((p) => p.id)), error: null };
    } catch (err) {
      const reason = err instanceof AlbumFailure ? err.reason : 'unreachable';
      // The album address is the member's: only the provider and the reason are logged.
      if (!(err instanceof AlbumFailure)) console.error(`album ${ref.provider}: ${err instanceof Error ? err.message : 'failed'}`);
      return { at, listing: null, ids: new Set(), error: reason };
    }
  }

  /** The listing of an album, from the cache when fresh enough. */
  async function listing(ref: Listed): Promise<Kept> {
    const key = albumKey(ref);
    const kept = cache.get(key);
    if (kept && now() - kept.at < (kept.error ? FAILURE_TTL_MS : LISTING_TTL_MS)) return kept;
    let p = pending.get(key);
    if (!p) {
      p = read(ref).then((fresh) => {
        cache.delete(key);
        cache.set(key, fresh);
        while (cache.size > MAX_ALBUMS) cache.delete(cache.keys().next().value!);
        return fresh;
      }).finally(() => pending.delete(key));
      pending.set(key, p);
    }
    return p;
  }

  for (const kind of ['trips', 'steps'] as const) {
    app.get(`/api/${kind}/:id/photos`, async (c) => {
      if (!listingAllowed(viewerOf(c).userId)) return tooMany(c);
      const rawPage = c.req.query('page');
      const page = rawPage === undefined ? 1 : /^[1-9]\d{0,5}$/.test(rawPage) ? Number(rawPage) : -1;
      if (page < 1) return fail(c, 400, 'invalid', m('Numéro de page invalide.', 'Invalid page number.'));
      const album = await albumOf(c, kind, c.req.param('id'));
      if (!album) return notFound(c);
      const out: PhotosResponse = { provider: null, openUrl: album.url, title: null, total: 0, page, pages: 0, photos: null, error: null };
      if (!album.url) return c.json(out);
      const ref = detectAlbum(album.url);
      out.provider = ref.provider;
      if (ref.provider !== 'immich' && ref.provider !== 'icloud') return c.json(out);
      const kept = await listing(ref);
      if (!kept.listing) return c.json({ ...out, error: kept.error });
      const all = kept.listing.photos;
      return c.json({
        ...out,
        title: kept.listing.title,
        total: kept.listing.total,
        pages: Math.ceil(all.length / PAGE_SIZE),
        photos: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      });
    });

    app.get(`/api/${kind}/:id/photos/:photoId`, async (c) => {
      if (!imageAllowed(viewerOf(c).userId)) return tooMany(c);
      const size = c.req.query('size') ?? 'thumb';
      if (size !== 'thumb' && size !== 'full') return fail(c, 400, 'invalid', m('Taille invalide (thumb ou full).', 'Invalid size (thumb or full).'));
      const album = await albumOf(c, kind, c.req.param('id'));
      if (!album?.url) return notFound(c);
      const ref = detectAlbum(album.url);
      if (ref.provider !== 'immich' && ref.provider !== 'icloud') return notFound(c);
      const photoId = c.req.param('photoId');
      // Only an id the album itself listed ever reaches the source.
      const kept = await listing(ref);
      if (!kept.ids.has(photoId)) return notFound(c);
      let upstream: Response;
      try {
        upstream = ref.provider === 'immich' ? await ctx.albums!.immich.image(ref, photoId, size) : await ctx.albums!.icloud.image(ref, photoId, size);
      } catch (err) {
        if (err instanceof AlbumFailure && err.reason === 'gone') return notFound(c);
        return c.json({ error: 'album', message: err instanceof AlbumFailure ? err.reason : 'unreachable' }, 502);
      }
      const type = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPE.test(type) || !upstream.body) {
        await upstream.body?.cancel().catch(() => {});
        return c.json({ error: 'album', message: 'not an image' }, 502);
      }
      // A fresh set of headers: nothing from upstream but the image type.
      return new Response(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': type,
          'Cache-Control': 'private, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': 'inline',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    });
  }
}
