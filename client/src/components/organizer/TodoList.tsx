import { useLayoutEffect, useRef, useState } from 'react';
import { msgs, useT } from '../../i18n.ts';
import { todoOrder } from '../../organizer.ts';
import { move } from '../../reorder.ts';
import { appStore } from '../../store.ts';
import type { Organizer, Todo } from '../../types.ts';
import { TextField } from '../Fields.tsx';
import { Grip } from '../StepList.tsx';
import { useDragReorder } from '../useDragReorder.ts';
import { Cross, Plus, refocusAfterDelete, Tick } from './bits.tsx';

const M = msgs(
  {
    title: 'À faire', done: (n: number, of: number) => `${n} sur ${of} ${n > 1 ? 'faites' : 'faite'}`,
    label: 'Chose à faire', check: (label: string) => `Fait : ${label}`, grip: (label: string, n: number, of: number) => `Déplacer « ${label} », ${n} sur ${of}`,
    gripHint: 'Glisse pour changer l’ordre, ou utilise les flèches haut et bas.', moved: (label: string, n: number, of: number) => `« ${label} » : ${n} sur ${of}.`,
    newPh: 'Passeport, adaptateur, vaccins…', newLabel: 'Nouvelle chose à faire', remove: (label: string) => `Supprimer « ${label} »`,
    removed: (label: string) => `« ${label} » supprimée.`,
  },
  {
    title: 'To do', done: (n, of) => `${n} of ${of} done`,
    label: 'Thing to do', check: (label) => `Done: ${label}`, grip: (label, n, of) => `Move “${label}”, ${n} of ${of}`,
    gripHint: 'Drag to change the order, or use the up and down arrow keys.', moved: (label, n, of) => `“${label}”: ${n} of ${of}.`,
    newPh: 'Passport, adapter, vaccines…', newLabel: 'New thing to do', remove: (label) => `Delete “${label}”`,
    removed: (label) => `“${label}” deleted.`,
  },
);

/**
 * Things to do before leaving: check them off (done ones sink to the bottom, faded), drag them into order like the
 * steps, add the next one at the end.
 */
export function TodoList({ tripId, o }: { tripId: number; o: Organizer }) {
  const t = useT(M);
  const { updateTodo, reorderTodos, deleteOrganizerItem, organizerKey: keyOf } = appStore.getState();
  const todos = todoOrder(o.todos);
  const keys = todos.map((x) => keyOf(x.id));
  const done = todos.filter((x) => x.done).length;
  const [said, setSaid] = useState('');
  const [label, setLabel] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const reorder = (from: number, to: number) => {
    const next = move(keys, from, to);
    if (next === keys) return;
    // A row dropped among the done ones (or a done one among the rest) lands at the edge of its own part.
    const byKey = new Map(todos.map((x) => [keyOf(x.id), x]));
    const ordered = todoOrder(next.map((k) => byKey.get(k)!)).map((x) => keyOf(x.id));
    reorderTodos(tripId, ordered);
    const moved = todos[from];
    setSaid(t.moved(moved.label, ordered.indexOf(keyOf(moved.id)) + 1, todos.length));
  };
  const { list, drag, grip, rowStyle } = useDragReorder<HTMLUListElement>(keys, reorder);

  // Checking one off: rows glide to their new places instead of jumping (where they were is noted just before).
  const before = useRef<Map<string, number> | null>(null);
  const note = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !list.current) return;
    before.current = new Map([...list.current.querySelectorAll<HTMLElement>('[data-id]')].map((el) => [el.dataset.id!, el.getBoundingClientRect().top]));
  };
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!was || !list.current) return;
    for (const el of list.current.querySelectorAll<HTMLElement>('[data-id]')) {
      const dy = (was.get(el.dataset.id!) ?? el.getBoundingClientRect().top) - el.getBoundingClientRect().top;
      if (!dy) continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  });

  const toggle = (x: Todo) => { note(); updateTodo(tripId, x.id, { done: !x.done }); };
  const remove = (x: Todo, i: number) => {
    deleteOrganizerItem(tripId, 'todos', x.id, t.removed(x.label));
    refocusAfterDelete(list.current, i, '.row-del', input.current);
  };
  const add = () => {
    const v = label.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (!v) return;
    appStore.getState().addTodo(tripId, v);
    setLabel('');
  };

  return (
    <section className="org-sec" aria-labelledby="org-todos">
      <h3 id="org-todos" className="org-h">{t.title}{todos.length > 0 && <span className="org-h-sum">{t.done(done, todos.length)}</span>}</h3>
      <ul ref={list} className="todo-list" data-dragging={drag ? 'true' : undefined}>
        {todos.map((x, i) => {
          const key = keyOf(x.id);
          return (
            <li key={key} data-id={key} className="todo" data-done={x.done || undefined} data-lifted={drag?.id === key || undefined} data-new={key < 0 || undefined} style={rowStyle(i)}>
              <button type="button" className="grip" aria-label={t.grip(x.label, i + 1, todos.length)} aria-describedby="todo-grip-hint" {...grip(i)}><Grip /></button>
              <Tick done={x.done} label={t.check(x.label)} onToggle={() => toggle(x)} />
              <TextField value={x.label} label={t.label} className="inline todo-label" onSave={(l) => updateTodo(tripId, x.id, { label: l })} />
              <button type="button" className="row-del" aria-label={t.remove(x.label)} title={t.remove(x.label)} onClick={() => remove(x, i)}><Cross /></button>
            </li>
          );
        })}
      </ul>
      <form className="todo-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <span className="todo-add-mark" aria-hidden="true"><Plus /></span>
        <input ref={input} className="inline todo-add-input" maxLength={120} value={label} placeholder={t.newPh} aria-label={t.newLabel}
          enterKeyHint="enter" autoComplete="off" onChange={(e) => setLabel(e.target.value)} />
      </form>
      <p id="todo-grip-hint" className="sr">{t.gripHint}</p>
      <p className="sr" role="status" aria-live="polite">{said}</p>
    </section>
  );
}
