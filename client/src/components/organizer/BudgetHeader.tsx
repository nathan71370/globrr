import { useEffect, useMemo, useRef, useState } from 'react';
import { Select } from '@azrodorza/inkrr/react';
import { totalsOf } from '../../../../server/src/budget.ts';
import { msgs, useLang, useT } from '../../i18n.ts';
import { barOf, budgetSentence, currencyChoices, fewerDecimals, money } from '../../organizer.ts';
import { appStore } from '../../store.ts';
import type { Organizer } from '../../types.ts';
import { MoneyField } from './MoneyField.tsx';

const M = msgs(
  {
    cost: 'Coût du voyage', of: 'sur un budget de', setBudget: 'Fixer un budget', budget: 'Budget prévu', editBudget: (b: string) => `Budget prévu : ${b}. Modifier`,
    paid: 'Payé', toPay: 'Reste à payer', currency: 'Devise du voyage', common: 'Les plus courantes', all: 'Toutes les devises',
    noConversion: 'Aucune conversion : les montants gardent leurs chiffres.', rounded: 'Aucune conversion : les montants gardent leurs chiffres, arrondis car cette devise a moins de décimales.', bar: (spent: string, budget: string) => `${spent} sur ${budget}`,
    nothing: 'Les prix des réservations et les dépenses s’additionnent ici.',
  },
  {
    cost: 'Trip cost', of: 'out of a budget of', setBudget: 'Set a budget', budget: 'Planned budget', editBudget: (b) => `Planned budget: ${b}. Edit`,
    paid: 'Paid', toPay: 'Left to pay', currency: 'Trip currency', common: 'Most used', all: 'All currencies',
    noConversion: 'No conversion: amounts keep their numbers.', rounded: 'No conversion: amounts keep their numbers, rounded as this currency has fewer decimals.', bar: (spent, budget) => `${spent} of ${budget}`,
    nothing: 'Booking prices and expenses add up here.',
  },
);

/** The money at a glance: what the trip costs, against its budget, and what is paid; the budget and currency are set here. */
export function BudgetHeader({ tripId, o }: { tripId: number; o: Organizer }) {
  const t = useT(M);
  const lang = useLang();
  const { updateOrganizer } = appStore.getState();
  const totals = totalsOf(o);
  const bar = barOf({ total: totals.total, paid: totals.paid, budget: o.budgetPlanned });
  const sentence = budgetSentence(totals.remaining, o.currency, lang);
  const [editing, setEditing] = useState(false);
  const [converted, setConverted] = useState<'kept' | 'rounded' | null>(null);
  const budgetBtn = useRef<HTMLButtonElement>(null);
  const reopen = useRef(false);
  // Back from the field: focus returns to the figure it replaced.
  useEffect(() => { if (!editing && reopen.current) { reopen.current = false; budgetBtn.current?.focus(); } }, [editing]);
  const fmt = (v: number, whole = false) => money(v, o.currency, lang, whole);
  const hasAmounts = totals.total > 0 || o.budgetPlanned !== null;
  const empty = totals.total === 0 && o.bookings.every((b) => b.price === null) && o.expenses.length === 0;

  const budget = editing ? (
    <MoneyField value={o.budgetPlanned} currency={o.currency} label={t.budget} className="field budget-input" autoFocus placeholder="0"
      onSave={(budgetPlanned) => updateOrganizer(tripId, { budgetPlanned })} onDone={() => { reopen.current = true; setEditing(false); }} />
  ) : o.budgetPlanned === null ? (
    <button ref={budgetBtn} type="button" className="budget-set" onClick={() => setEditing(true)}>{t.setBudget}</button>
  ) : (
    <button ref={budgetBtn} type="button" className="budget-figure" aria-label={t.editBudget(fmt(o.budgetPlanned, true))} onClick={() => setEditing(true)}>{fmt(o.budgetPlanned, true)}</button>
  );

  return (
    <section className="budget" aria-label={t.cost}>
      <div className="budget-top">
        <span className="budget-kicker">{t.cost}</span>
        <CurrencyPicker value={o.currency} label={t.currency} common={t.common} all={t.all} describedBy={hasAmounts ? 'no-conversion' : undefined}
          onChange={(currency) => { if (hasAmounts) setConverted(fewerDecimals(o.currency, currency) ? 'rounded' : 'kept'); updateOrganizer(tripId, { currency }); }} />
      </div>
      <p className="budget-total"><span className="budget-big">{fmt(totals.total, totals.total === 0)}</span></p>
      <p className="budget-of">{(o.budgetPlanned !== null || editing) && <span>{t.of} </span>}{budget}</p>
      {empty && o.budgetPlanned === null ? <p className="budget-nothing">{t.nothing}</p> : (
        <>
          <div className="bar" data-over={bar.over || undefined} role="img"
            aria-label={o.budgetPlanned === null ? fmt(totals.total) : t.bar(fmt(totals.total), fmt(o.budgetPlanned))}>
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
        </>
      )}
      <p id="no-conversion" className="budget-hint" hidden={!converted}>{converted === 'rounded' ? t.rounded : t.noConversion}</p>
    </section>
  );
}

/** The currency as a quiet pill (its code); the list's own button lies over it, unseen. The common ones come first. */
function CurrencyPicker({ value, onChange, label, common, all, describedBy }: { value: string; onChange(c: string): void; label: string; common: string; all: string; describedBy?: string }) {
  const lang = useLang();
  // The list has no groups: each group's name is a line that cannot be picked.
  const options = useMemo(() => {
    const { common: first, others } = currencyChoices(lang);
    const line = (c: { code: string; name: string }) => ({ value: c.code, label: `${c.code} · ${c.name}` });
    return [{ value: '', label: common, disabled: true }, ...first.map(line), { value: ' ', label: all, disabled: true }, ...others.map(line)];
  }, [lang, common, all]);
  // Select takes no aria-describedby: it is set on its button by hand.
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const button = host.current?.querySelector('.select-open');
    if (describedBy) button?.setAttribute('aria-describedby', describedBy); else button?.removeAttribute('aria-describedby');
  }, [describedBy]);
  return (
    <span className="currency" ref={host}>
      <Select value={value} aria-label={label} onChange={onChange} options={options} />
      <span className="currency-code" aria-hidden="true">{value}</span>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </span>
  );
}
