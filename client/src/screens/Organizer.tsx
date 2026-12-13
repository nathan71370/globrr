import { useEffect } from 'react';
import { BookingList } from '../components/organizer/BookingList.tsx';
import { BudgetHeader } from '../components/organizer/BudgetHeader.tsx';
import { ExpenseList } from '../components/organizer/ExpenseList.tsx';
import { TodoList } from '../components/organizer/TodoList.tsx';
import { Lock } from '../components/organizer/bits.tsx';
import { NoteField } from '../components/Fields.tsx';
import { msgs, useT } from '../i18n.ts';
import { appStore, selectOrganizer, useApp } from '../store.ts';
import type { Trip } from '../types.ts';

const M = msgs(
  {
    private: 'Privé : toi seul vois cet onglet', loading: 'Chargement de l’organisation', failed: 'L’organisation n’a pas pu être chargée.', retry: 'Réessayer',
    intro: 'Budget, réservations, dépenses, choses à faire : prépare ce voyage ici, à ton rythme.',
    calendar: 'Exporter dans mon agenda (.ics)', calendarHint: 'Les dates du voyage, des étapes et des réservations, à ouvrir dans ton agenda.',
    note: 'Note privée', notePh: 'Codes, numéros utiles, idées en vrac…', onlyYou: 'toi seul la vois',
    share: 'Ouvrir à ceux qui partent avec toi', shareHint: 'Ils lisent le budget, les réservations et les dépenses, sans pouvoir les modifier. Les choses à faire et la note restent privées.',
    partly: 'Budget, réservations et dépenses lus par ceux du voyage ; le reste est privé',
  },
  {
    private: 'Private: only you see this tab', loading: 'Loading the organiser', failed: 'The organiser could not be loaded.', retry: 'Try again',
    intro: 'Budget, bookings, expenses, things to do: plan this trip here, at your own pace.',
    calendar: 'Export to my calendar (.ics)', calendarHint: 'The dates of the trip, its steps and its bookings, to open in your calendar.',
    note: 'Private note', notePh: 'Codes, useful numbers, loose ideas…', onlyYou: 'only you see it',
    share: 'Open it to those who travel with you', shareHint: 'They read the budget, the bookings and the expenses, and cannot change them. The things to do and the note stay private.',
    partly: 'Budget, bookings and expenses read by those on the trip; the rest is private',
  },
);

/**
 * The owner's planning of a trip: money, bookings, expenses, todos and a private note. Rendered only for one's
 * own trips (TripPanel), so nothing of it is in the page, nor asked for, on someone else's profile.
 */
export function Organizer({ trip }: { trip: Trip }) {
  const t = useT(M);
  const slot = useApp(selectOrganizer(trip.id));
  useEffect(() => { void appStore.getState().loadOrganizer(trip.id); }, [trip.id]);
  const o = slot?.organizer;

  if (!o) {
    return slot?.failed ? (
      <div className="org-trouble"><p>{t.failed}</p><button type="button" className="btn btn-quiet btn-small" onClick={() => appStore.getState().loadOrganizer(trip.id)}>{t.retry}</button></div>
    ) : (
      <div className="org-wait" aria-busy="true" aria-label={t.loading}><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>
    );
  }
  const blank = o.budgetPlanned === null && !o.bookings.length && !o.expenses.length && !o.todos.length && !o.notePrivate.trim();
  return (
    <div className="org">
      <p className="org-private"><Lock />{o.shared && trip.companions.length > 0 ? t.partly : t.private}</p>
      {trip.companions.length > 0 && (
        <label className="org-share">
          <input type="checkbox" checked={o.shared} onChange={(e) => void appStore.getState().updateOrganizer(trip.id, { shared: e.target.checked })} />
          <span className="org-share-text"><b>{t.share}</b><small>{t.shareHint}</small></span>
        </label>
      )}
      {blank && <p className="org-intro">{t.intro}</p>}
      <BudgetHeader tripId={trip.id} o={o} />
      <BookingList trip={trip} o={o} />
      <ExpenseList tripId={trip.id} o={o} />
      <TodoList tripId={trip.id} o={o} />
      <NoteField className="note-field org-note" label={t.note} hint={<><Lock size={11} /> {t.onlyYou}</>} placeholder={t.notePh} value={o.notePrivate}
        onSave={(notePrivate) => appStore.getState().updateOrganizer(trip.id, { notePrivate })} />
      {(trip.startDate || trip.endDate || trip.steps.some((s) => s.arriveDate || s.leaveDate) || o.bookings.some((b) => b.startDate || b.endDate)) && (
        <p className="org-calendar">
          <a className="btn btn-quiet btn-small" href={`/api/trips/${trip.id}/calendar.ics`} download>
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="3.5" width="12" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M2 7h12M5.5 2v3M10.5 2v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            {t.calendar}
          </a>
          <span className="muted">{t.calendarHint}</span>
        </p>
      )}
    </div>
  );
}
