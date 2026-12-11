// The photo viewer: full screen over everything (the globe included), one image at a time. Previous / next by
// buttons, arrow keys and swipes; Escape or the close button leaves, and focus goes back where it was. While it
// is open the rest of the app is inert: the map gets no key and no pointer.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { photoUrl, type AlbumKind } from '../api.ts';
import { locale, msgs, useLang, useT } from '../i18n.ts';
import { keyAction, stepIndex, swipeAction, takenLabel, type ViewerAction } from '../photos.ts';
import type { Photo } from '../types.ts';
import { Chevron, Close, OpenIcon, PictureIcon } from './AlbumIcons.tsx';

const M = msgs(
  { viewer: (title: string) => `Photos : ${title}`, close: 'Fermer', prev: 'Photo précédente', next: 'Photo suivante', open: 'Ouvrir l’album', of: (n: string, total: string) => `${n} sur ${total}` },
  { viewer: (title) => `Photos: ${title}`, close: 'Close', prev: 'Previous photo', next: 'Next photo', open: 'Open album', of: (n, total) => `${n} of ${total}` },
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
  openUrl: string;
  /** more images than these exist: read the next page when the end comes near */
  onNearEnd?(): void;
  /** how many images the album holds, when more than are loaded */
  total?: number;
};

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const FOCUSABLE = 'button, a[href]';

export function Lightbox({ kind, id, images, index, onIndex, onClose, title, openUrl, onNearEnd, total }: Props) {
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

  const act = (a: ViewerAction) => {
    if (a === 'close') { onClose(); return; }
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
      before?.focus({ preventScroll: true });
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

  // The next and previous images are fetched ahead; near the end, the next page of the album.
  useEffect(() => {
    for (const k of [i + 1, i - 1]) {
      const p = images[k];
      if (p) new Image().src = photoUrl(kind, id, p.id, 'full');
    }
    if (onNearEnd && i >= n - 6) onNearEnd();
  }, [i, images, kind, id, n, onNearEnd]);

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

  if (!photo) return null;
  const full = photoUrl(kind, id, photo.id, 'full');
  const thumb = photoUrl(kind, id, photo.id, 'thumb');
  const fullShown = fullOf === photo.id;
  const lost = broken[photo.id];
  const when = takenLabel(photo.takenAt, locale());
  const totalShown = Math.max(total ?? 0, n);

  return createPortal(
    <div ref={root} className="viewer" role="dialog" aria-modal="true" aria-label={t.viewer(title)}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('viewer-stage')) { if (!moved.current) onClose(); } }}>
      <div className="viewer-top">
        <p className="viewer-count" aria-live="polite"><span className="sr">{t.of(String(i + 1), String(totalShown))}</span><span aria-hidden="true"><b>{i + 1}</b> / {totalShown}</span></p>
        <p className="viewer-title">{title}</p>
        <div className="viewer-tools">
          <a className="viewer-btn viewer-open" href={openUrl} target="_blank" rel="noopener noreferrer"><OpenIcon /><span>{t.open}</span></a>
          <button ref={closeBtn} type="button" className="viewer-btn viewer-round" aria-label={t.close} onClick={onClose}><Close /></button>
        </div>
      </div>
      <div className="viewer-stage">
        <div ref={frame} className="viewer-frame">
          <figure key={photo.id} className="viewer-photo" data-dir={dir ?? undefined}>
            {lost ? <span className="viewer-lost"><PictureIcon /></span> : (
              <>
                <img className="viewer-thumb" src={thumb} alt="" draggable={false} />
                <img className="viewer-full" src={full} alt={when ?? ''} draggable={false} data-shown={fullShown || undefined}
                  onLoad={() => setFullOf(photo.id)} onError={() => setBroken((b) => ({ ...b, [photo.id]: true }))} />
              </>
            )}
          </figure>
        </div>
      </div>
      <button type="button" className="viewer-btn viewer-round viewer-nav viewer-prev" aria-label={t.prev} disabled={i === 0} onClick={() => act('prev')}><Chevron dir="left" /></button>
      <button type="button" className="viewer-btn viewer-round viewer-nav viewer-next" aria-label={t.next} disabled={i === n - 1} onClick={() => act('next')}><Chevron dir="right" /></button>
      <p className="viewer-when">{when}</p>
    </div>,
    document.body,
  );
}
