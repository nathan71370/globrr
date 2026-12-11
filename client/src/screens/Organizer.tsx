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
    note: 'Note privée', notePh: 'Codes, numéros utiles, idées en vrac…', onlyYou: 'toi seul la vois',
  },
  {
    private: 'Private: only you see this tab', loading: 'Loading the organiser', failed: 'The organiser could not be loaded.', retry: 'Try again',
    intro: 'Budget, bookings, expenses, things to do: plan this trip here, at your own pace.',
    note: 'Private note', notePh: 'Codes, useful numbers, loose ideas…', onlyYou: 'only you see it',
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
      <p className="org-private"><Lock />{t.private}</p>
      {blank && <p className="org-intro">{t.intro}</p>}
      <BudgetHeader tripId={trip.id} o={o} />
      <BookingList trip={trip} o={o} />
      <ExpenseList tripId={trip.id} o={o} />
      <TodoList tripId={trip.id} o={o} />
      <NoteField className="note-field org-note" label={t.note} hint={<><Lock size={11} /> {t.onlyYou}</>} placeholder={t.notePh} value={o.notePrivate}
        onSave={(notePrivate) => appStore.getState().updateOrganizer(trip.id, { notePrivate })} />
    </div>
  );
}
