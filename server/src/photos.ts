// The photos of a trip's or a step's album: a page of the listing, and each image through the server
// (the album services do not allow the browser to read them across origins). Nothing is stored:
// listings live in memory for a few minutes, images are streamed through.
// Without an album link, the photos come from the owner's own Immich library when they linked it (library.ts):
// those taken during the trip, or during the step and near it.
import type { Context, Hono } from 'hono';
import { fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { detectAlbum, type AlbumRef } from './albums/detect.ts';
import { AlbumFailure, type AlbumError, type AlbumListing, type AlbumSource } from './albums/index.ts';
import { m } from './i18n.ts';
import { libraryOf, type DatedPlace, type Selection } from './library.ts';
import { rateLimit } from './rateLimit.ts';
import type { PhotosResponse } from './types.ts';

type Row = Record<string, any>;
export type Albums = {
  immich: AlbumSource<Extract<AlbumRef, { provider: 'immich' }>>;
  icloud: AlbumSource<Extract<AlbumRef, { provider: 'icloud' }>>;
};

const PAGE_SIZE = 120;
const LISTING_TTL_MS = 10 * 60_000;
const FAILURE_TTL_MS = 60_000;
const MAX_ALBUMS = 400;
/** Listings out of a member's library cost Immich little (its months are kept in memory): a trip asks one per dated step. */
const LIBRARY_LISTINGS_PER_MINUTE = 600;
const LISTINGS_PER_MINUTE = 60;
const IMAGES_PER_MINUTE = 1200;
const WINDOW_MS = 60_000;
/** Raster images only: an SVG can carry script. */
const IMAGE_TYPE = /^image\/(jpeg|png|webp|avif|gif|heic|heif)$/;

/** Photos out of a member's own Immich library (never an address or a key: library.ts holds those). */
type LibraryRef = { provider: 'library'; userId: number; sel: Selection };
/** The albums whose photos Globrr lists. */
type Listed = Extract<AlbumRef, { provider: 'immich' | 'icloud' }> | LibraryRef;
type Found = { url: string | null; library: LibraryRef | null };
type Kept = { at: number; listing: AlbumListing | null; ids: Set<string>; error: AlbumError | null };

/** One cache entry per album, however its link is spelled (trailing slash, query, locale…). */
const albumKey = (ref: Listed): string =>
  ref.provider === 'library' ? `library ${ref.userId} ${JSON.stringify(ref.sel)}` : ref.provider === 'immich' ? `immich ${ref.origin} ${ref.slug ? 'slug' : 'key'} ${ref.key}` : `icloud ${ref.token}`;

export function registerPhotos(app: Hono, ctx: Ctx): void {
  const { db, now } = ctx;
  const listingAllowed = rateLimit(now, LISTINGS_PER_MINUTE, WINDOW_MS);
  const libraryListingAllowed = rateLimit(now, LIBRARY_LISTINGS_PER_MINUTE, WINDOW_MS);
  const imageAllowed = rateLimit(now, IMAGES_PER_MINUTE, WINDOW_MS);
  /** per album (albumKey); insertion order = age, for eviction */
  const cache = new Map<string, Kept>();
  /** listings being read, so concurrent requests share one */
  const pending = new Map<string, Promise<Kept>>();

  const id = (s: string) => (/^\d+$/.test(s) ? Number(s) : -1);
  const notFound = (c: Context) => fail(c, 404, 'introuvable', m('Introuvable.', 'Not found.'));
  const tooMany = (c: Context) => fail(c, 429, 'trop_de_requetes', m('Trop de demandes de photos, réessaie dans une minute.', 'Too many photo requests, try again in a minute.'));

  /** The days a row covers, from its two dates (one alone is a single day). */
  const daysOf = (from: unknown, to: unknown): { start: string; end: string } | null => {
    const a = typeof from === 'string' ? from : null;
    const b = typeof to === 'string' ? to : null;
    return a || b ? { start: (a ?? b)!, end: (b ?? a)! } : null;
  };
  const placeOf = (s: Row): DatedPlace | null => {
    const days = daysOf(s.arrive_date, s.leave_date);
    return days ? { lat: s.lat, lng: s.lng, ...days } : null;
  };
  /** What the owner's library would show for a trip or a step without an album; null when it has no date or the owner no library. */
  function libraryRef(kind: 'trips' | 'steps', row: Row): LibraryRef | null {
    if (!libraryOf(ctx)?.linked(row.user_id)) return null;
    const steps = db.prepare('SELECT id, lat, lng, arrive_date, leave_date FROM steps WHERE trip_id = ? ORDER BY position, id').all(row.trip_id) as Row[];
    if (kind === 'steps') {
      const step = placeOf(row);
      if (!step) return null;
      const others = steps.filter((s) => s.id !== row.id).map(placeOf).filter((s): s is DatedPlace => !!s);
      return { provider: 'library', userId: row.user_id, sel: { start: step.start, end: step.end, near: { step, others } } };
    }
    // The trip's own dates, or else the days its steps cover.
    const dated = steps.map(placeOf).filter((s): s is DatedPlace => !!s);
    const days = daysOf(row.start_date, row.end_date)
      ?? (dated.length ? { start: dated.map((s) => s.start).sort()[0], end: dated.map((s) => s.end).sort().at(-1)! } : null);
    return days ? { provider: 'library', userId: row.user_id, sel: days } : null;
  }

  /**
   * The album link of a trip or step, if its owner is a member the viewer may read (any member, as for trips);
   * without a link, the owner's library when it can show something.
   */
  async function albumOf(c: Context, kind: 'trips' | 'steps', raw: string): Promise<Found | null> {
    const row = (kind === 'trips'
      ? db.prepare('SELECT id AS trip_id, user_id, album_url, start_date, end_date FROM trips WHERE id = ?').get(id(raw))
      : db.prepare('SELECT s.id, s.trip_id, t.user_id, s.album_url, s.lat, s.lng, s.arrive_date, s.leave_date FROM steps s JOIN trips t ON t.id = s.trip_id WHERE s.id = ?').get(id(raw))) as Row | undefined;
    if (!row) return null;
    if (row.user_id !== viewerOf(c).userId) {
      const group = await ctx.group(c);
      if (!group?.has(row.user_id)) return null;
    }
    const url = typeof row.album_url === 'string' ? row.album_url : null;
    return { url, library: url ? null : libraryRef(kind, row) };
  }

  async function read(ref: Listed): Promise<Kept> {
    const at = now();
    try {
      if (ref.provider === 'library') {
        const listing = await libraryOf(ctx)!.list(ref.userId, ref.sel);
        return { at, listing, ids: new Set(listing.photos.map((p) => p.id)), error: null };
      }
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
      const rawPage = c.req.query('page');
      const page = rawPage === undefined ? 1 : /^[1-9]\d{0,5}$/.test(rawPage) ? Number(rawPage) : -1;
      if (page < 1) return fail(c, 400, 'invalid', m('Numéro de page invalide.', 'Invalid page number.'));
      const album = await albumOf(c, kind, c.req.param('id'));
      if (!album) return notFound(c);
      if (!(album.library ? libraryListingAllowed : listingAllowed)(viewerOf(c).userId)) return tooMany(c);
      const out: PhotosResponse = { provider: null, openUrl: album.url, title: null, total: 0, page, pages: 0, photos: null, error: null };
      const ref: AlbumRef | LibraryRef | null = album.library ?? (album.url ? detectAlbum(album.url) : null);
      if (!ref) return c.json(out);
      // A library is an Immich too; it has no page of its own to open.
      out.provider = ref.provider === 'library' ? 'immich' : ref.provider;
      if (ref.provider !== 'immich' && ref.provider !== 'icloud' && ref.provider !== 'library') return c.json(out);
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
      const ref: AlbumRef | LibraryRef | null = album ? album.library ?? (album.url ? detectAlbum(album.url) : null) : null;
      if (!ref || (ref.provider !== 'immich' && ref.provider !== 'icloud' && ref.provider !== 'library')) return notFound(c);
      const photoId = c.req.param('photoId');
      // Only an id the album itself listed ever reaches the source.
      const kept = await listing(ref);
      if (!kept.ids.has(photoId)) return notFound(c);
      let upstream: Response;
      try {
        upstream = ref.provider === 'library' ? await libraryOf(ctx)!.image(ref.userId, photoId, size)
          : ref.provider === 'immich' ? await ctx.albums!.immich.image(ref, photoId, size) : await ctx.albums!.icloud.image(ref, photoId, size);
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
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': 'inline',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      });
    });
  }
}
