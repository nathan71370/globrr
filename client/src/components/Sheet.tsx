import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { msgs, useT } from '../i18n.ts';

const M = msgs(
  { expand: 'Agrandir le panneau', collapse: 'Réduire le panneau' },
  { expand: 'Expand the panel', collapse: 'Collapse the panel' },
);

/** Height of the sheet when lowered, in px (also the room the globe keeps clear below). */
export const PEEK_PX = 168;
const PHONE = '(max-width: 760px)';

export function usePhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * The panel beside the globe: a column on wide screens, a bottom sheet on phones that is dragged
 * (or tapped) between a low "peek" position and full height. It lowers itself when `lowerKey` changes,
 * so the globe can be seen flying to what was just chosen, and raises itself when `raiseKey` changes to
 * something other than null (a screen that needs room, like the trip editor); raising wins when both change.
 */
export function Sheet({ phone, lowerKey, raiseKey = null, label, keepScroll = false, children }: { phone: boolean; lowerKey: unknown; raiseKey?: unknown; label: string; keepScroll?: boolean; children: ReactNode }) {
  const t = useT(M);
  const el = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const drag = useRef<{ y0: number; t0: number; from: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<number | null>(null); // px from the top position while dragging

  useLayoutEffect(() => { setOpen(false); }, [lowerKey]);
  useLayoutEffect(() => { if (raiseKey !== null) setOpen(true); }, [raiseKey]);
  // Lowered, the body shows its top only: never leave it scrolled. With `keepScroll`, raising it again goes
  // back to where the list was (a long list leafed through on the globe).
  const savedScroll = useRef(0);
  useLayoutEffect(() => {
    const b = body.current;
    if (!b) return;
    if (!open) { if (keepScroll) savedScroll.current = b.scrollTop; b.scrollTop = 0; }
    else if (keepScroll && savedScroll.current) { b.scrollTop = savedScroll.current; savedScroll.current = 0; }
  }, [open]);

  if (!phone) return <aside className="panel" aria-label={label}><div className="panel-body">{children}</div></aside>;

  const travel = () => Math.max(0, (el.current?.offsetHeight ?? 0) - PEEK_PX);
  const onDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y0: e.clientY, t0: performance.now(), from: open ? 0 : travel(), moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y0;
    if (Math.abs(dy) > 4) d.moved = true;
    if (d.moved) setOffset(Math.min(travel(), Math.max(0, d.from + dy)));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) { setOpen((o) => !o); setOffset(null); return; }
    const dy = e.clientY - d.y0;
    const speed = dy / Math.max(1, performance.now() - d.t0); // px/ms, > 0 downwards
    const at = Math.min(travel(), Math.max(0, d.from + dy));
    setOpen(Math.abs(speed) > 0.4 ? speed < 0 : at < travel() / 2);
    setOffset(null);
  };

  return (
    <aside
      ref={el} className="panel sheet-phone" data-open={open} aria-label={label}
      style={offset === null ? undefined : { transform: `translateY(${offset}px)`, transition: 'none' }}
    >
      <button
        type="button" className="sheet-handle" aria-expanded={open} aria-label={open ? t.collapse : t.expand}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        // Keyboard activation (Enter, Space) arrives as a click without a pointer; pointers are handled above.
        onClick={(e) => { if (e.detail === 0) setOpen((o) => !o); }}
      ><span /></button>
      {/* Keyboard focus reaching below the peek edge raises the sheet, so the focused element is in view.
          Taps are left alone: a tapped row opens its trip, which lowers the sheet anyway. */}
      <div ref={body} className="panel-body" onFocus={(e) => { if (!open && e.target.matches(':focus-visible')) setOpen(true); }}>{children}</div>
    </aside>
  );
}
