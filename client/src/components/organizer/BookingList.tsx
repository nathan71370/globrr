import { useEffect, useRef, useState } from 'react';
import { BOOKING_TYPES } from '../../../../server/src/budget.ts';
import { dateRange } from '../../format.ts';
import { msgs, useLang, useT } from '../../i18n.ts';
import { groupBookings, money } from '../../organizer.ts';
import { appStore, useApp } from '../../store.ts';
import type { Booking, BookingType, Organizer, Trip } from '../../types.ts';
import { DateField, NoteField, TextField, useDraft, useFlushOnLeave } from '../Fields.tsx';
import { Pin } from '../StepList.tsx';
import { MoneyField } from './MoneyField.tsx';
import { OpenOut, PaidToggle, Plus, refocusAfterDelete } from './bits.tsx';

const M = msgs(
  {
    title: 'Réservations', lodging: 'Hébergement', transport: 'Transport', activity: 'Activités', other: 'Autre',
    lodgingOne: 'Hébergement', transportOne: 'Transport', activityOne: 'Activité', otherOne: 'Autre',
    add: 'Ajouter une réservation', addHint: 'Hôtel, train, vol, musée…', newTitle: 'Nom de la réservation', create: 'Ajouter', cancel: 'Annuler',
    type: 'Type', name: 'Nom', from: 'Du', to: 'Au', price: 'Prix', step: 'Étape', noStep: 'Aucune étape', link: 'Lien de la réservation',
    linkBad: 'Le lien doit commencer par https:// ou http://.', note: 'Note', notePh: 'Numéro de réservation, heure d’arrivée…',
    open: (title: string) => `Ouvrir le site de « ${title} »`, paid: 'Payé', toPay: 'À payer',
    paidOf: (title: string) => `Payé : ${title}`, close: 'Fermer', remove: 'Supprimer la réservation', removed: (title: string) => `« ${title} » supprimée.`,
    noDates: 'Sans dates', empty: 'Rien de réservé pour l’instant.',
  },
  {
    title: 'Bookings', lodging: 'Lodging', transport: 'Transport', activity: 'Activities', other: 'Other',
    lodgingOne: 'Lodging', transportOne: 'Transport', activityOne: 'Activity', otherOne: 'Other',
    add: 'Add a booking', addHint: 'Hotel, train, flight, museum…', newTitle: 'Booking name', create: 'Add', cancel: 'Cancel',
    type: 'Type', name: 'Name', from: 'From', to: 'To', price: 'Price', step: 'Step', noStep: 'No step', link: 'Booking link',
    linkBad: 'The link must start with https:// or http://.', note: 'Note', notePh: 'Booking number, check-in time…',
    open: (title) => `Open the site of “${title}”`, paid: 'Paid', toPay: 'To pay',
    paidOf: (title) => `Paid: ${title}`, close: 'Close', remove: 'Delete the booking', removed: (title) => `“${title}” deleted.`,
    noDates: 'No dates', empty: 'Nothing booked yet.',
  },
);
type T = typeof M.fr;
const one = (t: T, type: BookingType) => t[`${type}One`];

/** A link the server takes: http(s), a host, no space, 500 characters at most. */
export function linkOk(s: string): boolean {
  if (s.length > 500 || !/^https?:\/\/\S+$/i.test(s)) return false;
  try { return !!new URL(s).hostname; } catch { return false; }
}

/**
 * The trip's bookings, by type: each row says what, when, where and how much, opens the booking site, and
 * unfolds in place to be edited. A new one is named and typed first, then opens to be filled in.
 */
export function BookingList({ trip, o }: { trip: Trip; o: Organizer }) {
  const t = useT(M);
  const lang = useLang();
  const { updateBooking, deleteOrganizerItem, organizerKey: keyOf } = appStore.getState();
  const [openKey, setOpenKey] = useState<number | null>(null);
  // While a booking is open, it stays where it was (its type or date may change under the pointer).
  const [frozen, setFrozen] = useState<Pick<Booking, 'type' | 'startDate'> | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const open = (b: Booking | null) => {
    setOpenKey(b ? keyOf(b.id) : null);
    setFrozen(b ? { type: b.type, startDate: b.startDate } : null);
  };
  const isOpen = (b: Booking) => openKey !== null && keyOf(b.id) === openKey;
  const groups = groupBookings(o.bookings.map((b) => (isOpen(b) && frozen ? { ...b, ...frozen } : b)))
    .map((g) => ({ ...g, items: g.items.map((x) => o.bookings.find((b) => b.id === x.id)!) }));
  const stepName = (id: number | null) => (id === null ? null : trip.steps.find((s) => s.id === id)?.name ?? null);
  const remove = (b: Booking) => {
    const at = [...(list.current?.querySelectorAll('.bk-toggle') ?? [])].findIndex((el) => el.closest('[data-key]')?.getAttribute('data-key') === String(keyOf(b.id)));
    open(null);
    deleteOrganizerItem(trip.id, 'bookings', b.id, t.removed(b.title));
    refocusAfterDelete(list.current, at, '.bk-toggle', addBtn.current);
  };

  return (
    <section className="org-sec" aria-labelledby="org-bookings">
      <h3 id="org-bookings" className="org-h">{t.title}{o.bookings.length > 0 && <span className="count">{o.bookings.length}</span>}</h3>
      <div ref={list} className="bk-groups">
        {groups.map((g) => (
          <div key={g.type} className="bk-group">
            <h4 className="bk-type">{t[g.type]}</h4>
            <ul className="bk-list">
              {g.items.map((b) => {
                const key = keyOf(b.id);
                const opened = isOpen(b);
                const when = dateRange(b.startDate, b.endDate);
                const step = stepName(b.stepId);
                return (
                  <li key={key} data-key={key} className="bk" data-open={opened} data-new={key < 0 || undefined}>
                    <div className="bk-row">
                      <button type="button" className="bk-toggle" aria-expanded={opened} onClick={() => open(opened ? null : b)}>
                        <span className="bk-title">{b.title}</span>
                        <span className="bk-meta">
                          <span>{when ?? t.noDates}</span>
                          {step && <span className="bk-step"><Pin />{step}</span>}
                        </span>
                      </button>
                      {b.url && <a className="icon-btn" href={b.url} target="_blank" rel="noopener noreferrer" aria-label={t.open(b.title)} title={t.open(b.title)}><OpenOut /></a>}
                      <span className="amount" data-none={b.price === null || undefined}>{b.price === null ? '—' : money(b.price, o.currency, lang)}</span>
                      <PaidToggle paid={b.paid} label={t.paidOf(b.title)} title={b.paid ? t.paid : t.toPay} onToggle={() => updateBooking(trip.id, b.id, { paid: !b.paid })} />
                    </div>
                    {opened && <BookingEditor trip={trip} o={o} b={b} t={t} onClose={() => { open(null); list.current?.querySelector<HTMLElement>(`[data-key="${key}"] .bk-toggle`)?.focus(); }} onRemove={() => remove(b)} />}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      {adding
        ? <NewBooking t={t} onCancel={() => { setAdding(false); requestAnimationFrame(() => addBtn.current?.focus()); }}
            onCreate={(title, type) => {
              const key = appStore.getState().addBooking(trip.id, { title, type });
              setAdding(false);
              if (key !== null) { setOpenKey(key); setFrozen({ type, startDate: null }); }
            }} />
        : <button ref={addBtn} type="button" className="org-add" onClick={() => setAdding(true)}><Plus />{t.add}</button>}
    </section>
  );
}

function TypeChips({ value, onChange, t, label }: { value: BookingType; onChange(v: BookingType): void; t: T; label: string }) {
  return (
    <div className="type-chips" role="radiogroup" aria-label={label}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = BOOKING_TYPES[(BOOKING_TYPES.indexOf(value) + step + BOOKING_TYPES.length) % BOOKING_TYPES.length];
        onChange(next);
        requestAnimationFrame(() => e.currentTarget.querySelector<HTMLElement>(`[data-type="${next}"]`)?.focus());
      }}>
      {BOOKING_TYPES.map((type) => (
        <button key={type} type="button" role="radio" data-type={type} className="chip" aria-checked={value === type}
          tabIndex={value === type ? 0 : -1} onClick={() => onChange(type)}>{one(t, type)}</button>
      ))}
    </div>
  );
}

/** Name and type first: the booking is created on Enter, then opens to be filled in. */
function NewBooking({ t, onCreate, onCancel }: { t: T; onCreate(title: string, type: BookingType): void; onCancel(): void }) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<BookingType>('lodging');
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} className="bk-new" onSubmit={(e) => { e.preventDefault(); const v = title.trim(); if (v) onCreate(v, type); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
      // leaving it empty puts the button back
      onBlur={(e) => { if (!title.trim() && !form.current?.contains(e.relatedTarget as Node | null)) onCancel(); }}>
      <input className="field" autoFocus maxLength={120} value={title} placeholder={t.addHint} aria-label={t.newTitle} enterKeyHint="done" onChange={(e) => setTitle(e.target.value)} />
      <TypeChips value={type} onChange={setType} t={t} label={t.type} />
      <div className="bk-new-actions">
        <button type="submit" className="btn btn-small" disabled={!title.trim()}>{t.create}</button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onCancel}>{t.cancel}</button>
      </div>
    </form>
  );
}

function BookingEditor({ trip, o, b, t, onClose, onRemove }: { trip: Trip; o: Organizer; b: Booking; t: T; onClose(): void; onRemove(): void }) {
  const { updateBooking } = appStore.getState();
  const save = (patch: Partial<Booking>) => updateBooking(trip.id, b.id, patch);
  return (
    <div className="bk-body" onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target as HTMLElement).matches('input, textarea, select')) onClose(); }}>
      <TextField value={b.title} label={t.name} className="field bk-name" onSave={(title) => save({ title })} />
      <TypeChips value={b.type} onChange={(type) => save({ type })} t={t} label={t.type} />
      <div className="date-pair">
        <DateField label={t.from} value={b.startDate} max={b.endDate ?? undefined} onSave={(startDate) => save({ startDate })} />
        <DateField label={t.to} value={b.endDate} min={b.startDate ?? undefined} onSave={(endDate) => save({ endDate })} />
      </div>
      <div className="bk-pair">
        <label className="bk-labelled">
          <span className="field-label">{t.price}</span>
          <MoneyField value={b.price} currency={o.currency} label={t.price} className="field" onSave={(price) => save({ price })} />
        </label>
        <label className="bk-labelled">
          <span className="field-label">{t.step}</span>
          <span className="select-wrap">
            <select className="field" value={b.stepId !== null && trip.steps.some((s) => s.id === b.stepId) ? String(b.stepId) : ''}
              onChange={(e) => save({ stepId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{t.noStep}</option>
              {trip.steps.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.name}</option>)}
            </select>
          </span>
        </label>
      </div>
      <LinkField value={b.url} t={t} onSave={(url) => save({ url })} />
      <NoteField label={t.note} value={b.note} placeholder={t.notePh} maxLength={1000} onSave={(note) => save({ note })} />
      <div className="bk-actions">
        <button type="button" className="link danger" onClick={onRemove}>{t.remove}</button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onClose}>{t.close}</button>
      </div>
    </div>
  );
}

/** The booking site's address: saved when left if it is one; otherwise kept, marked, and said under it. */
function LinkField({ value, t, onSave }: { value: string | null; t: T; onSave(v: string | null): unknown }) {
  const [draft, setDraft] = useDraft(value ?? '');
  const [bad, setBad] = useState(false);
  const notify = useApp((s) => s.notify);
  const sent = useRef<string | null | undefined>(undefined);
  const read = (s: string): string | null | undefined => { const v = s.trim(); return !v ? null : linkOk(v) ? v : undefined; };
  useFlushOnLeave(() => {
    const v = read(draft);
    if (v === undefined) { if (draft.trim() !== (value ?? '')) notify(t.linkBad); return; }
    if (v !== value && v !== sent.current) onSave(v);
  });
  useEffect(() => { setBad(false); }, [value]);
  const commit = () => {
    const v = read(draft);
    setBad(v === undefined);
    if (v !== undefined && v !== value) { sent.current = v; onSave(v); }
  };
  return (
    <label className="bk-labelled">
      <span className="field-label">{t.link}</span>
      <input className="field bk-link" type="url" inputMode="url" maxLength={500} placeholder="https://" value={draft} aria-invalid={bad || undefined}
        aria-describedby={bad ? 'bk-link-bad' : undefined} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {bad && <span id="bk-link-bad" className="field-problem">{t.linkBad}</span>}
    </label>
  );
}
