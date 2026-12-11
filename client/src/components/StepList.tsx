import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { stepBounds } from '../editing.ts';
import { dateRange } from '../format.ts';
import { msgs, useT } from '../i18n.ts';
import { dropIndex, move } from '../reorder.ts';
import { appStore } from '../store.ts';
import type { Step, Trip } from '../types.ts';
import { AlbumField } from './AlbumField.tsx';
import { DateField, NoteField, TextField } from './Fields.tsx';

const M = msgs(
  {
    steps: 'Étapes', grip: (name: string, n: number, of: number) => `Déplacer ${name}, étape ${n} sur ${of}`,
    gripHint: 'Glisse pour changer l’ordre, ou utilise les flèches haut et bas.',
    moved: (name: string, n: number, of: number) => `${name} : étape ${n} sur ${of}.`,
    name: 'Nom de l’étape', arrive: 'Arrivée', leave: 'Départ', note: 'Note', pub: 'visible par les autres membres',
    notePh: 'Ce qu’il faut retenir de cette étape', moveOnMap: 'Déplacer sur la carte', movingOnMap: 'Clique sur le globe…', remove: 'Supprimer l’étape',
    noDates: 'Sans dates',
  },
  {
    steps: 'Steps', grip: (name, n, of) => `Move ${name}, step ${n} of ${of}`,
    gripHint: 'Drag to change the order, or use the up and down arrow keys.',
    moved: (name, n, of) => `${name}: step ${n} of ${of}.`,
    name: 'Step name', arrive: 'Arrive', leave: 'Leave', note: 'Note', pub: 'visible to other members',
    notePh: 'What to remember about this step', moveOnMap: 'Move on the map', movingOnMap: 'Click on the globe…', remove: 'Delete the step',
    noDates: 'No dates',
  },
);

type Drag = { id: number; from: number; to: number; dy: number; y0: number; tops: number[]; heights: number[] };

const Grip = () => (
  <svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true">
    {[3, 9, 15].flatMap((y) => [<circle key={`a${y}`} cx="3" cy={y} r="1.5" />, <circle key={`b${y}`} cx="9" cy={y} r="1.5" />])}
  </svg>
);
const Chevron = () => <svg className="chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
export const Pin = () => <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 14.5s5-4.6 5-8.3a5 5 0 0 0-10 0c0 3.7 5 8.3 5 8.3Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><circle cx="8" cy="6.2" r="1.7" fill="currentColor" /></svg>;

type Props = {
  trip: Trip;
  /** the step shown open (one at a time) */
  openId: number | null;
  onOpen(step: Step | null): void;
  /** a step just placed on the map: its name is put in edit mode, text selected */
  renameId: number | null;
  onRenamed(): void;
  /** the step being moved on the map, if any */
  movingId: number | null;
  onMoveOnMap(step: Step): void;
};

/** The trip's steps, in order: drag a row by its grip (mouse or touch) or move it with the arrow keys. */
export function StepList({ trip, openId, onOpen, renameId, onRenamed, movingId, onMoveOnMap }: Props) {
  const t = useT(M);
  const { reorderSteps, updateStep, deleteStep } = appStore.getState();
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const settle = useRef<{ id: number; offset: number } | null>(null);
  const refocus = useRef<number | null>(null);
  const [said, setSaid] = useState('');
  const steps = trip.steps;
  const ids = steps.map((s) => s.id);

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

  const reorder = (from: number, to: number) => {
    const next = move(ids, from, to);
    if (next === ids) return;
    reorderSteps(trip.id, next);
    setSaid(t.moved(steps[from].name, to + 1, steps.length));
  };

  const down = (e: React.PointerEvent, i: number) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rows = [...(list.current?.children ?? [])] as HTMLElement[];
    const rects = rows.map((r) => r.getBoundingClientRect());
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    setDrag({ id: steps[i].id, from: i, to: i, dy: 0, y0: e.clientY, tops: rects.map((r) => r.top), heights: rects.map((r) => r.height) });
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
    if (to !== from) reorder(from, to);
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

  return (
    <>
      <ol ref={list} className="edit-steps" data-dragging={drag ? 'true' : undefined} aria-label={t.steps}>
        {steps.map((s, i) => {
          const open = s.id === openId;
          const lifted = drag?.id === s.id;
          const when = dateRange(s.arriveDate, s.leaveDate);
          const b = stepBounds(trip, s);
          const y = shift(i);
          return (
            <li key={s.id} data-id={s.id} className="edit-step" data-open={open} data-lifted={lifted || undefined}
              style={drag ? { transform: y ? `translateY(${y}px)` : undefined } : undefined}>
              <div className="edit-step-row">
                <button type="button" className="grip" aria-label={t.grip(s.name, i + 1, steps.length)} aria-describedby="grip-hint"
                  onPointerDown={(e) => down(e, i)} onPointerMove={moveTo} onPointerUp={up} onPointerCancel={cancel}
                  onKeyDown={(e) => {
                    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null;
                    if (to === null) return;
                    e.preventDefault();
                    if (to < 0 || to >= steps.length) return;
                    refocus.current = s.id;
                    reorder(i, to);
                  }}><Grip /></button>
                <span className="route-n">{i + 1}</span>
                <button type="button" className="edit-step-toggle" aria-expanded={open} onClick={() => onOpen(open ? null : s)}>
                  <span className="edit-step-name">{s.name}</span>
                  <span className="edit-step-when">{when ?? t.noDates}</span>
                  <Chevron />
                </button>
              </div>
              {open && (
                <div className="edit-step-body">
                  <TextField value={s.name} label={t.name} onSave={(name) => updateStep(trip.id, s.id, { name })}
                    selectOnMount={renameId === s.id} onSelected={onRenamed} />
                  <div className="date-pair">
                    <DateField label={t.arrive} value={s.arriveDate} min={b.arrive.min} max={b.arrive.max} onSave={(arriveDate) => updateStep(trip.id, s.id, { arriveDate })} />
                    <DateField label={t.leave} value={s.leaveDate} min={b.leave.min} max={b.leave.max} onSave={(leaveDate) => updateStep(trip.id, s.id, { leaveDate })} />
                  </div>
                  <NoteField label={t.note} hint={t.pub} value={s.note} placeholder={t.notePh} onSave={(note) => updateStep(trip.id, s.id, { note })} />
                  <AlbumField value={s.albumUrl} onSave={(albumUrl) => updateStep(trip.id, s.id, { albumUrl })} />
                  <div className="edit-step-actions">
                    <button type="button" className="btn btn-quiet btn-small" aria-pressed={movingId === s.id} onClick={() => onMoveOnMap(s)}>
                      <Pin />{movingId === s.id ? t.movingOnMap : t.moveOnMap}
                    </button>
                    <button type="button" className="link danger" onClick={() => { onOpen(null); deleteStep(trip.id, s.id); }}>{t.remove}</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p id="grip-hint" className="sr">{t.gripHint}</p>
      <p className="sr" role="status" aria-live="polite">{said}</p>
    </>
  );
}
