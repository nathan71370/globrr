// The photos of a trip's or a step's album, in the trip panel (one's own, or a member's: the same, read-only).
// Immich and iCloud albums are read by the server and shown here; any other link only opens. Whatever the
// service and whatever fails, the album can always be opened on its own site.
// Without a link (`url` null), the photos are those of the owner's own Immich library taken during the trip or the
// step: there is no album to open, and a step with no photo shows nothing at all.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { photoUrl, type AlbumKind } from '../api.ts';
import { OpenIcon, PictureIcon, Play } from '../components/AlbumIcons.tsx';
import { Lightbox } from '../components/Lightbox.tsx';
import { count } from '../format.ts';
import { msgs, useT } from '../i18n.ts';
import { albumBadge, hasMore, justify, ratioOf, showsPhotos, viewerTotal, type Album, type Provider } from '../photos.ts';
import { appStore, selectAlbum, useApp, type AlbumSource } from '../store.ts';
import type { AlbumError, Photo } from '../types.ts';

const M = msgs(
  {
    open: 'Ouvrir l’album', photos: 'Photos', reading: 'Lecture de l’album…',
    slowIcloud: 'Un album iCloud peut mettre jusqu’à une minute à se lire.', slow: 'Encore un instant…',
    gone: 'Cet album n’existe plus, ou son lien a changé.',
    protected: 'Cet album est protégé par un mot de passe : il ne s’ouvre que sur son site.',
    unreachable: 'L’album ne répond pas pour le moment.',
    blocked: 'Globrr n’a pas le droit de lire cette adresse.',
    failed: 'Les photos n’ont pas pu être chargées.', retry: 'Réessayer',
    empty: 'Cet album ne contient encore aucune photo.',
    more: (n: number) => (n > 1 ? `Voir ${n} photos de plus` : 'Voir une photo de plus'), loadingMore: 'Chargement…',
    photo: (n: number, total: number) => `Photo ${n} sur ${total}`, video: 'Vidéo, s’ouvre dans l’album',
    google: 'Google Photos', link: 'Album', on: (where: string) => `Les photos sont sur ${where}.`,
    stepPhotos: (name: string) => `Photos de ${name}`, rest: (n: number) => `Encore ${n} photos`,
  },
  {
    open: 'Open album', photos: 'Photos', reading: 'Reading the album…',
    slowIcloud: 'An iCloud album can take up to a minute to read.', slow: 'Just a moment…',
    gone: 'This album no longer exists, or its link has changed.',
    protected: 'This album is password-protected: it only opens on its own site.',
    unreachable: 'The album is not answering right now.',
    blocked: 'Globrr is not allowed to read this address.',
    failed: 'The photos could not be loaded.', retry: 'Try again',
    empty: 'This album has no photos yet.',
    more: (n) => (n === 1 ? 'Show one more photo' : `Show ${n} more photos`), loadingMore: 'Loading…',
    photo: (n, total) => `Photo ${n} of ${total}`, video: 'Video, opens in the album',
    google: 'Google Photos', link: 'Album', on: (where) => `The photos are on ${where}.`,
    stepPhotos: (name) => `Photos of ${name}`, rest: (n) => `${n} more photos`,
  },
);
type T = typeof M.fr;

const PAGE = 120;

/** "Open album", in a new tab, always there. */
export function OpenAlbum({ url, className = 'btn btn-quiet btn-small' }: { url: string; className?: string }) {
  const t = useT(M);
  return <a className={className} href={url} target="_blank" rel="noopener noreferrer"><OpenIcon />{t.open}</a>;
}

/** An album's slot in the store, asked for (again) when shown. */
function useAlbum(kind: AlbumKind, id: number, url: string | null, tripId: number) {
  const source = useMemo<AlbumSource>(() => ({ kind, id, url, tripId }), [kind, id, url, tripId]);
  const slot = useApp(selectAlbum(source));
  useEffect(() => { void appStore.getState().loadAlbum(source); }, [source]);
  const more = useCallback(() => void appStore.getState().loadMorePhotos(source), [source]);
  return { source, slot, more };
}

/** The album's images (what the viewer goes through) and, for each photo, its place among them. */
function useImages(album: Album | null) {
  return useMemo(() => {
    const images = album?.photos?.filter((p) => !p.video) ?? [];
    const at = new Map(images.map((p, k) => [p.id, k]));
    return { images, at };
  }, [album?.photos]);
}

/** A thumbnail in a box of the photo's shape: nothing moves when it arrives; a broken one is a quiet tile. */
function Thumb({ kind, id, photo }: { kind: AlbumKind; id: number; photo: Photo }) {
  const [state, setState] = useState<'loading' | 'ok' | 'broken'>('loading');
  // a failed image is asked for once more a little later (a busy album, a hiccup); after that it stays a quiet tile
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (state !== 'broken' || retry > 0) return;
    const k = setTimeout(() => { setRetry(1); setState('loading'); }, RETRY_MS);
    return () => clearTimeout(k);
  }, [state, retry]);
  const src = photoUrl(kind, id, photo.id, 'thumb') + (retry ? '&retry=1' : '');
  return (
    <span className="thumb" data-state={state}>
      {state === 'broken' ? <PictureIcon /> : (
        <img key={retry} src={src} alt="" loading="lazy" decoding="async" draggable={false}
          onLoad={() => setState('ok')} onError={() => setState('broken')} />
      )}
      {photo.video && <span className="play"><Play /></span>}
    </span>
  );
}
const RETRY_MS = 4000;

const GAP = 3;

/** Justified rows sized from each photo's shape and the panel's width: every box is placed before its image arrives. */
function PhotoGrid({ photos, tile }: { photos: Photo[]; tile(p: Photo): ReactNode }) {
  const el = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const ul = el.current;
    if (!ul) return;
    setWidth(ul.clientWidth);
    const ro = new ResizeObserver(() => setWidth(ul.clientWidth));
    ro.observe(ul);
    return () => ro.disconnect();
  }, []);
  const rows = useMemo(() => justify(photos.map(ratioOf), width, width < 360 ? 88 : 104, GAP), [photos, width]);
  let k = 0;
  return (
    <ul ref={el} className="photo-grid">
      {rows.flatMap((row) => row.widths.map((w) => {
        const p = photos[k++];
        return <li key={p.id} style={{ width: Math.floor(w * 100) / 100, height: Math.round(row.height) }}>{tile(p)}</li>;
      }))}
    </ul>
  );
}

/** Waiting for the album: tiles in place, and after a while a word on why it takes long. */
function Waiting({ provider, tiles }: { provider: Provider | null; tiles: number[] }) {
  const t = useT(M);
  const [slow, setSlow] = useState(false);
  useEffect(() => { const k = setTimeout(() => setSlow(true), 5000); return () => clearTimeout(k); }, []);
  return (
    <div className="photos-wait" aria-busy="true">
      <ul className="photo-grid" aria-hidden="true">
        {tiles.map((r, k) => <li key={k} className="skeleton" style={{ '--r': r, '--k': k } as React.CSSProperties} />)}
      </ul>
      <p className="muted photos-wait-text" role="status">{slow ? (provider === 'icloud' ? t.slowIcloud : t.slow) : t.reading}</p>
    </div>
  );
}
const GRID_WAIT = [1.5, 0.75, 1, 1.33, 1.5, 0.67, 1.5, 1, 1.33];

/** Why there is nothing to show, in one sentence (the header above keeps "Open album" at hand). */
function Trouble({ t, error, onRetry }: { t: T; error: AlbumError | 'failed' | 'empty'; onRetry?(): void }) {
  return (
    <div className="photos-trouble" data-kind={error}>
      <PictureIcon />
      <p>{t[error]}</p>
      {onRetry && <button type="button" className="link" onClick={onRetry}>{t.retry}</button>}
    </div>
  );
}

/** Opens the next page when the "show more" button comes near (and on click). */
function MoreButton({ t, left, busy, onMore }: { t: T; left: number; busy: boolean; onMore(): void }) {
  const el = useRef<HTMLButtonElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const b = el.current;
    if (!b || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more.current(); }, { root: b.closest('.panel-body'), rootMargin: '600px 0px' });
    io.observe(b);
    return () => io.disconnect();
  }, []);
  return <button ref={el} type="button" className="btn btn-quiet photos-more" disabled={busy} onClick={onMore}>{busy ? t.loadingMore : t.more(Math.min(PAGE, left))}</button>;
}

/** The Photos tab of a trip: header, the grid of the whole album, the viewer. */
export function TripPhotos({ kind, id, url, title, tripId }: { kind: AlbumKind; id: number; url: string | null; title: string; tripId: number }) {
  const t = useT(M);
  const { source, slot, more } = useAlbum(kind, id, url, tripId);
  const album = slot?.album ?? null;
  const { images, at } = useImages(album);
  const [viewing, setViewing] = useState<number | null>(null);
  const provider = url ? albumBadge(url) : null;
  const total = album ? viewerTotal(album) : 0;

  let body;
  if (!album && slot?.failed) body = <Trouble t={t} error="failed" onRetry={() => void appStore.getState().loadAlbum(source)} />;
  else if (!album) body = <Waiting provider={provider === 'invalid' ? null : provider} tiles={GRID_WAIT} />;
  else if (album.error || !album.photos) body = <Trouble t={t} error={album.error ?? 'unreachable'} />;
  else if (album.photos.length === 0) body = <Trouble t={t} error="empty" />;
  else {
    body = (
      <>
        <PhotoGrid photos={album.photos} tile={(p) => (
          p.video && url
            ? <a className="tile" href={url} target="_blank" rel="noopener noreferrer" aria-label={t.video}><Thumb kind={kind} id={id} photo={p} /></a>
            : <button type="button" className="tile" aria-label={t.photo((at.get(p.id) ?? 0) + 1, total)} onClick={() => setViewing(at.get(p.id) ?? 0)}><Thumb kind={kind} id={id} photo={p} /></button>
        )} />
        {hasMore(album) && <MoreButton t={t} left={album.total - album.photos.length} busy={!!slot?.more} onMore={more} />}
      </>
    );
  }

  return (
    <section className="photos" aria-label={t.photos}>
      <header className="photos-head">
        <p className="photos-title">
          <span>{album?.title ?? t.photos}</span>
        </p>
        {url && <OpenAlbum url={url} />}
      </header>
      {body}
      {viewing !== null && album && (
        <Lightbox kind={kind} id={id} images={images} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)}
          title={album.title ?? title} openUrl={url} total={total} onNearEnd={hasMore(album) ? more : undefined} />
      )}
    </section>
  );
}

/** How many photos the trip's album (`url`) or its owner's library (`url` null) holds, once known (for the tab); `on` false: nothing to count. */
export function useAlbumCount(kind: AlbumKind, id: number, url: string | null, on = url !== null): number | null {
  const source = useMemo<AlbumSource | null>(() => (on ? { kind, id, url } : null), [kind, id, url, on]);
  const slot = useApp((s) => (source ? selectAlbum(source)(s) : null));
  return slot?.album?.photos ? slot.album.total : null;
}

/** A link that only opens (Google Photos, any other page): a quiet row with the way there. */
export function AlbumLink({ url, provider }: { url: string; provider: Provider }) {
  const t = useT(M);
  let where: string = t.google;
  if (provider !== 'google') try { where = new URL(url).hostname.replace(/^www\./, ''); } catch { where = t.link; }
  return (
    <div className="album-link">
      <PictureIcon />
      <p>{t.on(where)}</p>
      <OpenAlbum url={url} />
    </div>
  );
}

const STRIP = 4;

/** Under a step with its own album: its first photos, opening the same viewer on that album. */
export function StepPhotos({ stepId, tripId, name, url }: { stepId: number; tripId: number; name: string; url: string | null }) {
  if (url === null) return <StepStrip stepId={stepId} tripId={tripId} name={name} url={null} />;
  const provider = albumBadge(url);
  if (provider === null || provider === 'invalid') return null;
  if (!showsPhotos(provider)) return <div className="step-photos"><OpenAlbum url={url} className="step-album" /></div>;
  return <StepStrip stepId={stepId} tripId={tripId} name={name} url={url} />;
}

function StepStrip({ stepId, tripId, name, url }: { stepId: number; tripId: number; name: string; url: string | null }) {
  const t = useT(M);
  const { slot, more } = useAlbum('steps', stepId, url, tripId);
  const album = slot?.album ?? null;
  const { images, at } = useImages(album);
  const [viewing, setViewing] = useState<number | null>(null);
  const photos = album?.photos ?? [];
  const shown = photos.slice(0, STRIP);
  const rest = album ? album.total - shown.length : 0;
  const total = album ? viewerTotal(album) : 0;

  // Out of the library: only a step that has photos says anything.
  if (url === null && !photos.length) return null;
  if (!album && !slot?.failed) {
    return <div className="step-photos" aria-busy="true"><ul className="strip" aria-hidden="true">{[0, 1, 2].map((k) => <li key={k} className="skeleton" style={{ '--k': k } as React.CSSProperties} />)}</ul></div>;
  }
  if (!album || album.error || !album.photos || photos.length === 0) {
    const why: AlbumError | 'failed' | 'empty' = !album ? 'failed' : album.error ?? (album.photos ? 'empty' : 'unreachable');
    return <div className="step-photos step-photos-trouble"><p className="muted">{t[why]}</p>{url && <OpenAlbum url={url} className="step-album" />}</div>;
  }
  return (
    <div className="step-photos">
      <ul className="strip" aria-label={t.stepPhotos(name)}>
        {shown.map((p) => (
          <li key={p.id}>
            {p.video && url
              ? <a className="tile" href={url} target="_blank" rel="noopener noreferrer" aria-label={t.video}><Thumb kind="steps" id={stepId} photo={p} /></a>
              : <button type="button" className="tile" aria-label={t.photo((at.get(p.id) ?? 0) + 1, total)} onClick={() => setViewing(at.get(p.id) ?? 0)}><Thumb kind="steps" id={stepId} photo={p} /></button>}
          </li>
        ))}
        {rest > 0 && (
          <li>
            {images.length > 0 || !url
              ? <button type="button" className="tile strip-rest" aria-label={t.rest(rest)} onClick={() => setViewing(Math.min(images.length - 1, shown.filter((p) => !p.video).length))}>+{count(rest)}</button>
              : <a className="tile strip-rest" href={url} target="_blank" rel="noopener noreferrer" aria-label={t.rest(rest)}>+{count(rest)}</a>}
          </li>
        )}
      </ul>
      {url && <OpenAlbum url={url} className="step-album" />}
      {viewing !== null && (
        <Lightbox kind="steps" id={stepId} images={images} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)}
          title={album.title ?? name} openUrl={url} total={total}
          onNearEnd={hasMore(album) ? more : undefined} />
      )}
    </div>
  );
}
