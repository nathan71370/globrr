// Drag-to-reorder for a vertical list (the trip's steps, the organizer's todos): a row is dragged by its grip
// (mouse or touch, Escape puts it back) or moved with the up and down arrow keys on its grip.
// Rows carry `data-id` and their grip the class `grip`.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dropIndex } from '../reorder.ts';

type Drag = { id: number; from: number; to: number; dy: number; y0: number; tops: number[]; heights: number[] };

/** `onMove(from, to)`: a row was dropped elsewhere (indices in `ids`). */
export function useDragReorder<E extends HTMLElement>(ids: number[], onMove: (from: number, to: number) => void) {
  const list = useRef<E>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const settle = useRef<{ id: number; offset: number } | null>(null);
  const refocus = useRef<number | null>(null);

  const rowOf = (id: number) => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`) ?? null;

  // After a drop, the row glides from where it was let go into its new place; after a keyboard move, the grip keeps focus.
  useLayoutEffect(() => {
    const s = settle.current;
    settle.current = null;
    const el = s && rowOf(s.id);
    if (el && s.offset && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.style.transition = 'none';
      el.style.transform = `translateY(${s.offset}px)`;
      void el.offsetHeight;
      el.style.transition = 'transform 0.22s cubic-bezier(0.34, 1.4, 0.64, 1)';
      el.style.transform = '';
      el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
    }
    if (refocus.current !== null) { rowOf(refocus.current)?.querySelector<HTMLElement>('.grip')?.focus(); refocus.current = null; }
  });

  const down = (e: React.PointerEvent, i: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rows = [...(list.current?.children ?? [])].filter((r) => r instanceof HTMLElement && r.dataset.id !== undefined) as HTMLElement[];
    const rects = rows.map((r) => r.getBoundingClientRect());
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    setDrag({ id: ids[i], from: i, to: i, dy: 0, y0: e.clientY, tops: rects.map((r) => r.top), heights: rects.map((r) => r.height) });
  };
  const moveTo = (e: React.PointerEvent) => {
    if (!drag) return;
    const { from, tops, heights } = drag;
    const last = tops.length - 1;
    // the row's middle stays within the list (just past its ends, so the first and last places can be reached)
    const mid = tops[from] + heights[from] / 2;
    const dy = Math.max(tops[0] - mid - 1, Math.min(tops[last] + heights[last] - mid + 1, e.clientY - drag.y0));
    const to = dropIndex(tops.map((top, k) => top + heights[k] / 2), from, tops[from] + heights[from] / 2 + dy);
    setDrag({ ...drag, dy, to });
  };
  // A cancelled gesture (the browser took the pointer, or Escape) puts the row back: nothing is saved.
  const cancel = () => {
    if (!drag) return;
    settle.current = { id: drag.id, offset: drag.dy };
    setDrag(null);
  };
  const dragging = drag !== null;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    if (!dragging) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelRef.current(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [dragging]);
  const up = () => {
    if (!drag) return;
    const { id, from, to, dy, tops, heights } = drag;
    // where the row's new place starts, measured as before the drop
    const slot = to > from ? tops[to] + heights[to] - heights[from] : tops[to];
    settle.current = { id, offset: tops[from] + dy - slot };
    setDrag(null);
    if (to !== from) onMove(from, to);
  };

  // While dragging, the rows between the old and the new place make room.
  const gap = drag && drag.tops.length > 1 ? drag.tops[1] - drag.tops[0] - drag.heights[0] : 0;
  const shift = (k: number): number => {
    if (!drag || k === drag.from) return drag?.dy ?? 0;
    const room = drag.heights[drag.from] + gap;
    if (drag.from < drag.to && k > drag.from && k <= drag.to) return -room;
    if (drag.from > drag.to && k >= drag.to && k < drag.from) return room;
    return 0;
  };

  /** The handlers of row `i`'s grip. */
  const grip = (i: number) => ({
    onPointerDown: (e: React.PointerEvent) => down(e, i), onPointerMove: moveTo, onPointerUp: up, onPointerCancel: cancel,
    onKeyDown: (e: React.KeyboardEvent) => {
      const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null;
      if (to === null) return;
      e.preventDefault();
      if (to < 0 || to >= ids.length) return;
      refocus.current = ids[i];
      onMove(i, to);
    },
  });
  /** Row `i`'s offset while a row is dragged. */
  const rowStyle = (i: number): React.CSSProperties | undefined => {
    if (!drag) return undefined;
    const y = shift(i);
    return { transform: y ? `translateY(${y}px)` : undefined };
  };
  return { list, drag, grip, rowStyle };
}
