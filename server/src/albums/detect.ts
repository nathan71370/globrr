// What kind of album a link points to. The link itself is public between members; nothing here fetches it.

export type AlbumRef =
  | { provider: 'immich'; origin: string; key: string; slug: boolean }
  | { provider: 'icloud'; token: string }
  | { provider: 'google' }
  | { provider: 'link' };

export const MAX_ALBUM_URL = 500;

/**
 * The album link to store: `null` to clear it (null or blank), the trimmed address when it is an
 * `https:` URL without credentials of at most 500 characters, `undefined` when it is invalid.
 */
export function normalizeAlbumUrl(raw: unknown): string | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (s === '') return null;
  // The URL parser silently drops tabs and newlines: refuse them (and any other control or space) instead.
  if (s.length > MAX_ALBUM_URL || /[\s\u0000-\u001f\u007f]/.test(s)) return undefined;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return undefined;
  return s;
}

const IMMICH_KEY = /^\/share\/([A-Za-z0-9_-]{20,})\/?$/;
const IMMICH_SLUG = /^\/s\/([^/]+)\/?$/;
const ICLOUD_TOKEN = /^[A-Za-z0-9]{3,64}$/;

/** Recognizes the album service from the address alone. */
export function detectAlbum(raw: string): AlbumRef {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { provider: 'link' };
  }
  if (url.protocol !== 'https:') return { provider: 'link' };
  const host = url.hostname;
  const path = url.pathname;

  if ((host === 'www.icloud.com' || host === 'icloud.com') && path.startsWith('/sharedalbum/')) {
    // `#B0abc…`, sometimes followed by `;<photo guid>` when the link points at one photo.
    const token = url.hash.slice(1).split(';')[0];
    return ICLOUD_TOKEN.test(token) ? { provider: 'icloud', token } : { provider: 'link' };
  }
  if (host === 'photos.app.goo.gl' || (host === 'photos.google.com' && /^\/(share|album)\//.test(path))) return { provider: 'google' };

  const key = IMMICH_KEY.exec(path);
  if (key) return { provider: 'immich', origin: url.origin, key: key[1], slug: false };
  const slug = IMMICH_SLUG.exec(path);
  if (slug) {
    let value: string;
    try {
      value = decodeURIComponent(slug[1]);
    } catch {
      return { provider: 'link' };
    }
    if (value && !/[\u0000-\u001f\u007f]/.test(value)) return { provider: 'immich', origin: url.origin, key: value, slug: true };
  }
  return { provider: 'link' };
}
