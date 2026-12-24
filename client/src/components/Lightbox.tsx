// The photo viewer: full screen over everything (the globe included), one image at a time. Previous / next by
// buttons, arrow keys and swipes; Escape or the close button leaves, and focus goes back where it was. While it
// is open the rest of the app is inert: the map gets no key and no pointer.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { photoUrl, type AlbumKind } from '../api.ts';
import { locale, msgs, useLang, useT } from '../i18n.ts';
import { keyAction, stepIndex, swipeAction, takenLabel, type ViewerAction } from '../photos.ts';
import type { Photo } from '../types.ts';
import { Chevron, Close, OpenIcon } from './AlbumIcons.tsx';

const M = msgs(
  {
    viewer: (title: string) => `Photos : ${title}`, close: 'Fermer', prev: 'Photo précédente', next: 'Photo suivante', open: 'Ouvrir l’album',
    of: (n: string, total: string) => `${n} sur ${total}`,
    alt: (n: string, total: string, when: string | null) => `Photo ${n} sur ${total}${when ? `, ${when}` : ''}`,
    lost: 'Cette photo n’a pas pu être chargée en grand.',
  },
  {
    viewer: (title) => `Photos: ${title}`, close: 'Close', prev: 'Previous photo', next: 'Next photo', open: 'Open album',
    of: (n, total) => `${n} of ${total}`,
    alt: (n, total, when) => `Photo ${n} of ${total}${when ? `, ${when}` : ''}`,
    lost: 'This photo could not be loaded in full size.',
  },
);

type Props = {
  kind: AlbumKind;
  id: number;
  /** the album's images (videos left out: they open the album) */
  images: Photo[];
  index: number;
  onIndex(i: number): void;
  onClose(): void;
  title: string;
  /** the album's own page; none for photos out of the owner's library */
  openUrl: string | null;
  /** more images than these exist: read the next page when the end comes near */
  onNearEnd?(): void;
  /** how many images the viewer goes through in all (see `viewerTotal`) */
  total: number;
};

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FOCUSABLE = 'button, a[href]';
/** The full image (and its neighbours) is asked for once the viewer rests on a photo this long. */
const SETTLE_MS = 150;

/** The viewer, or nothing (and closed) when the album has no image to show: nothing is ever left inert. */
export function Lightbox(props: Props) {
  const empty = props.images.length === 0;
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => { if (empty) close.current(); }, [empty]);
  return empty ? null : <Viewer {...props} />;
}

function Viewer({ kind, id, images, index, onIndex, onClose, title, openUrl, onNearEnd, total }: Props) {
  const t = useT(M);
  useLang(); // the date follows the language
  const root = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  // which way the last move went, for the slide-in of the new image
  const [dir, setDir] = useState<'prev' | 'next' | null>(null);
  const [fullOf, setFullOf] = useState<string | null>(null);
  const [broken, setBroken] = useState<Record<string, true>>({});
  const n = images.length;
  const i = stepIndex(index, 0, n);
  const photo = images[i];
  // the photo the viewer rests on: its full image and the neighbours' are asked for (not while flicking through)
  const [settled, setSettled] = useState(photo.id);

  // Back (the phone's, the browser's) closes the viewer: an entry is added while it is open (same address, so the
  // routes do not move); closing by hand goes back over it, so no stray entry is left.
  const entry = useRef<{ token: string; pushed: boolean }>({ token: Math.random().toString(36).slice(2), pushed: false });
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const ours = () => entry.current.pushed && (history.state as { globrrViewer?: string } | null)?.globrrViewer === entry.current.token;
  const close = () => { if (ours()) history.back(); else onClose(); };
  useEffect(() => {
    const e = entry.current;
    // deferred: a development double mount must not push and pop an entry
    const timer = setTimeout(() => { history.pushState({ ...(history.state ?? {}), globrrViewer: e.token }, ''); e.pushed = true; }, 0);
    const onPop = () => { if ((history.state as { globrrViewer?: string } | null)?.globrrViewer !== e.token) { e.pushed = false; closeRef.current(); } };
    window.addEventListener('popstate', onPop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', onPop);
      // closed some other way while the entry is still on top: take it back
      if (e.pushed && (history.state as { globrrViewer?: string } | null)?.globrrViewer === e.token) history.back();
      e.pushed = false;
    };
  }, []);

  const act = (a: ViewerAction) => {
    if (a === 'close') { close(); return; }
    const to = a === 'first' ? 0 : a === 'last' ? n - 1 : stepIndex(i, a === 'next' ? 1 : -1, n);
    if (to === i) return;
    setDir(to > i ? 'next' : 'prev');
    onIndex(to);
  };
  const actRef = useRef(act);
  actRef.current = act;

  // The rest of the app goes inert (no focus, no pointer, hidden from screen readers); focus comes back on close.
  useLayoutEffect(() => {
    const app = document.getElementById('root');
    const before = document.activeElement as HTMLElement | null;
    if (app) app.inert = true;
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      if (app) app.inert = false;
      // the tile that opened it, unless it went away meanwhile (a refresh): then the Photos tab
      const back = before?.isConnected ? before : document.getElementById('tab-photos');
      back?.focus({ preventScroll: true });
    };
  }, []);

  // Keys: taken first (capture) so nothing behind reacts; Tab cycles inside the viewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const els = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => !(el as HTMLButtonElement).disabled);
        if (!els.length) return;
        const at = els.indexOf(document.activeElement as HTMLElement);
        const next = e.shiftKey ? (at <= 0 ? els.length - 1 : at - 1) : (at === els.length - 1 ? 0 : at + 1);
        e.preventDefault();
        els[next].focus();
        return;
      }
      const a = keyAction(e.key);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      actRef.current(a);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Resting on a photo: its full image, then the next and previous ones fetched ahead; near the end, the next page.
  useEffect(() => {
    if (settled === photo.id) return;
    const k = setTimeout(() => setSettled(photo.id), SETTLE_MS);
    return () => clearTimeout(k);
  }, [photo.id, settled]);
  useEffect(() => {
    if (settled !== photo.id) return;
    for (const k of [i + 1, i - 1]) {
      const p = images[k];
      if (p) new Image().src = photoUrl(kind, id, p.id, 'full');
    }
  }, [settled, photo.id, i, images, kind, id]);
  useEffect(() => { if (onNearEnd && i >= n - 6) onNearEnd(); }, [i, n, onNearEnd]);

  // Swipes: the image follows the finger, then goes on or springs back.
  const swipe = useRef<{ x: number; y: number; t: number; id: number } | null>(null);
  const moved = useRef(false);
  const setShift = (dx: number, animate: boolean) => {
    const el = frame.current;
    if (!el) return;
    el.style.transition = animate && !calm() ? 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none';
    el.style.transform = dx ? `translateX(${dx}px)` : '';
  };
  const onDown = (e: React.PointerEvent) => {
    moved.current = false;
    if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('button, a')) return;
    swipe.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    moved.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) > 6) moved.current = true;
    // past the ends, the image resists
    const edge = (dx > 0 && i === 0) || (dx < 0 && i === n - 1);
    setShift(edge ? dx / 4 : dx, false);
  };
  const onUp = (e: React.PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId) return;
    const a = swipeAction(e.clientX - s.x, e.clientY - s.y, performance.now() - s.t, root.current?.clientWidth ?? 400);
    const to = a ? stepIndex(i, a === 'next' ? 1 : -1, n) : i;
    if (to === i) { setShift(0, true); return; }
    setShift(0, false);
    act(a!);
  };

  const full = photoUrl(kind, id, photo.id, 'full');
  const thumb = photoUrl(kind, id, photo.id, 'thumb');
  const fullShown = fullOf === photo.id;
  const lost = !!broken[photo.id];
  const when = takenLabel(photo.takenAt, locale());
  const totalShown = Math.max(total, n);

  return createPortal(
    <div ref={root} className="viewer" role="dialog" aria-modal="true" aria-label={t.viewer(title)}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('viewer-stage')) { if (!moved.current) close(); } }}>
      <div className="viewer-top">
        <p className="viewer-count" aria-live="polite"><span className="sr">{t.of(String(i + 1), String(totalShown))}</span><span aria-hidden="true"><b>{i + 1}</b> / {totalShown}</span></p>
        <p className="viewer-title">{title}</p>
        <div className="viewer-tools">
          {openUrl && <a className="viewer-btn viewer-open" href={openUrl} target="_blank" rel="noopener noreferrer"><OpenIcon /><span>{t.open}</span></a>}
          <button ref={closeBtn} type="button" className="viewer-btn viewer-round" aria-label={t.close} onClick={close}><Close /></button>
        </div>
      </div>
      <div className="viewer-stage">
        <div ref={frame} className="viewer-frame">
          <figure key={photo.id} className="viewer-photo" data-dir={dir ?? undefined} data-lost={lost || undefined}>
            <img className="viewer-thumb" src={thumb} alt={lost ? t.alt(String(i + 1), String(totalShown), when) : ''} draggable={false} />
            {!lost && settled === photo.id && (
              <img className="viewer-full" src={full} alt={t.alt(String(i + 1), String(totalShown), when)} draggable={false} data-shown={fullShown || undefined}
                onLoad={() => setFullOf(photo.id)} onError={() => setBroken((b) => ({ ...b, [photo.id]: true }))} />
            )}
          </figure>
        </div>
      </div>
      <button type="button" className="viewer-btn viewer-round viewer-nav viewer-prev" aria-label={t.prev} disabled={i === 0} onClick={() => act('prev')}><Chevron dir="left" /></button>
      <button type="button" className="viewer-btn viewer-round viewer-nav viewer-next" aria-label={t.next} disabled={i === n - 1} onClick={() => act('next')}><Chevron dir="right" /></button>
      <p className="viewer-when">{when}{lost && <span className="viewer-lost-note">{t.lost}</span>}</p>
    </div>,
    document.body,
  );
}
