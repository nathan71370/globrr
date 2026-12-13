import { totalsOf } from '../../../server/src/budget.ts';
import { OpenOut } from '../components/organizer/bits.tsx';
import { dateRange } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { barOf, budgetSentence, groupBookings, money } from '../organizer.ts';
import type { MemberSummary, SharedOrganizer as Shared, Trip } from '../types.ts';

const M = msgs(
  {
    by: (pseudo: string) => `Organisation tenue par ${pseudo} : tu peux la lire, pas la modifier.`, byOwner: 'Organisation tenue par le propriétaire du voyage : tu peux la lire, pas la modifier.',
    cost: 'Coût du voyage', of: 'sur un budget de', paid: 'Payé', toPay: 'Reste à payer', paidOne: 'payé', toPayOne: 'à payer',
    bookings: 'Réservations', expenses: 'Dépenses', noDates: 'Sans dates', open: (title: string) => `Ouvrir le site de « ${title} »`,
    lodging: 'Hébergement', transport: 'Transport', activity: 'Activités', food: 'Repas', other: 'Autre',
    empty: 'Rien de noté pour l’instant.',
  },
  {
    by: (pseudo) => `Organised by ${pseudo}: you can read it, not change it.`, byOwner: 'Organised by the trip’s owner: you can read it, not change it.',
    cost: 'Trip cost', of: 'out of a budget of', paid: 'Paid', toPay: 'Left to pay', paidOne: 'paid', toPayOne: 'to pay',
    bookings: 'Bookings', expenses: 'Expenses', noDates: 'No dates', open: (title) => `Open the site of “${title}”`,
    lodging: 'Lodging', transport: 'Transport', activity: 'Activities', food: 'Food', other: 'Other',
    empty: 'Nothing written down yet.',
  },
);

/**
 * What the owner of a trip one is marked on opened of its organizer: the budget, the bookings and the expenses,
 * read-only. The todos and the private note stay the owner's.
 */
export function SharedOrganizer({ trip, o, owner }: { trip: Trip; o: Shared; owner?: MemberSummary }) {
  const t = useT(M);
  const lang = useLang();
  const totals = totalsOf(o);
  const bar = barOf({ total: totals.total, paid: totals.paid, budget: o.budgetPlanned });
  const sentence = budgetSentence(totals.remaining, o.currency, lang);
  const fmt = (v: number, whole = false) => money(v, o.currency, lang, whole);
  const groups = groupBookings(o.bookings);
  const nothing = o.budgetPlanned === null && !o.bookings.length && !o.expenses.length;
  return (
    <div className="org org-shared">
      <p className="org-private">{owner ? t.by(owner.pseudo) : t.byOwner}</p>
      {nothing ? <p className="org-intro">{t.empty}</p> : (
        <section className="budget" aria-label={t.cost}>
          <div className="budget-top"><span className="budget-kicker">{t.cost}</span><span className="currency"><span className="currency-code">{o.currency}</span></span></div>
          <p className="budget-total"><span className="budget-big">{fmt(totals.total, totals.total === 0)}</span></p>
          {o.budgetPlanned !== null && <p className="budget-of"><span>{t.of} </span><b>{fmt(o.budgetPlanned, true)}</b></p>}
          <div className="bar" data-over={bar.over || undefined} aria-hidden="true">
            <span className="bar-track">
              <span className="bar-paid" style={{ width: `${bar.paid}%` }} />
              <span className="bar-unpaid" style={{ left: `${bar.paid}%`, width: `${bar.unpaid}%` }} />
            </span>
            {bar.mark !== null && <span className="bar-mark" style={{ left: `${bar.mark}%` }} />}
          </div>
          <dl className="budget-figures">
            <div><dt><span className="key key-paid" aria-hidden="true" />{t.paid}</dt><dd>{fmt(totals.paid)}</dd></div>
            <div><dt><span className="key key-unpaid" aria-hidden="true" />{t.toPay}</dt><dd>{fmt(totals.toPay)}</dd></div>
          </dl>
          {sentence && <p className="budget-sentence" data-over={bar.over || undefined}>{sentence}</p>}
        </section>
      )}
      {groups.length > 0 && (
        <section className="org-sec">
          <h3 className="org-h">{t.bookings}<span className="count">{o.bookings.length}</span></h3>
          <div className="bk-groups">
            {groups.map((g) => (
              <div key={g.type}>
                <p className="bk-type">{t[g.type]}</p>
                <ul className="shared-list">
                  {g.items.map((b) => {
                    const step = trip.steps.find((s) => s.id === b.stepId)?.name;
                    return (
                      <li key={b.id} className="shared-row">
                        <span className="shared-main">
                          <span className="bk-title">{b.title}</span>
                          <span className="bk-meta"><span>{dateRange(b.startDate, b.endDate) ?? t.noDates}</span>{step && <span>{step}</span>}<span>{b.paid ? t.paidOne : t.toPayOne}</span></span>
                          {b.note.trim() && <span className="shared-note">{b.note}</span>}
                        </span>
                        {b.url && <a className="icon-btn" href={b.url} target="_blank" rel="noopener noreferrer" aria-label={t.open(b.title)} title={t.open(b.title)}><OpenOut /></a>}
                        <span className="amount" data-none={b.price === null || undefined}>{b.price === null ? '—' : fmt(b.price)}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {o.expenses.length > 0 && (
        <section className="org-sec">
          <h3 className="org-h">{t.expenses}<span className="count">{o.expenses.length}</span></h3>
          <ul className="shared-list">
            {o.expenses.map((e) => (
              <li key={e.id} className="shared-row">
                <span className="shared-main">
                  <span className="bk-title">{e.label}</span>
                  <span className="bk-meta"><span>{t[e.category]}</span><span>{e.paid ? t.paidOne : t.toPayOne}</span></span>
                </span>
                <span className="amount">{fmt(e.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
