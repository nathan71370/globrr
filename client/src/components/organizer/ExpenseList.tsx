import { useRef, useState } from 'react';
import { EXPENSE_CATEGORIES } from '../../../../server/src/budget.ts';
import { msgs, useLang, useT } from '../../i18n.ts';
import { money, quickAdd } from '../../organizer.ts';
import { appStore } from '../../store.ts';
import type { Expense, ExpenseCategory, Organizer } from '../../types.ts';
import { TextField } from '../Fields.tsx';
import { MoneyField, MoneyInput, useAmountProblem } from './MoneyField.tsx';
import { Cross, PaidToggle, refocusAfterDelete } from './bits.tsx';

const M = msgs(
  {
    title: 'Dépenses', lodging: 'Hébergement', transport: 'Transport', food: 'Repas', activity: 'Activité', other: 'Autre',
    label: 'Libellé', category: 'Catégorie', amount: 'Montant', newLabel: 'Nouvelle dépense', newPh: 'Une dépense… « Taxi 18 »', newAmount: 'Montant de la nouvelle dépense',
    newCategory: 'Catégorie de la nouvelle dépense', add: 'Ajouter', needAmount: 'Il manque le montant.', needLabel: 'Il manque le libellé.',
    paid: 'Payée', toPay: 'À payer', paidOf: (label: string) => `Payée : ${label}`, remove: (label: string) => `Supprimer « ${label} »`,
    removed: (label: string) => `« ${label} » supprimée.`, added: (label: string, amount: string) => `${label}, ${amount} : ajoutée.`,
    hint: 'Entrée ajoute la ligne et garde la main pour la suivante.', willAdd: 'Entrée ajoutera :',
  },
  {
    title: 'Expenses', lodging: 'Lodging', transport: 'Transport', food: 'Food', activity: 'Activity', other: 'Other',
    label: 'Label', category: 'Category', amount: 'Amount', newLabel: 'New expense', newPh: 'An expense… “Taxi 18”', newAmount: 'Amount of the new expense',
    newCategory: 'Category of the new expense', add: 'Add', needAmount: 'The amount is missing.', needLabel: 'The label is missing.',
    paid: 'Paid', toPay: 'To pay', paidOf: (label) => `Paid: ${label}`, remove: (label) => `Delete “${label}”`,
    removed: (label) => `“${label}” deleted.`, added: (label, amount) => `${label}, ${amount}: added.`,
    hint: 'Enter adds the line and keeps the cursor here for the next one.', willAdd: 'Enter will add:',
  },
);
type T = typeof M.fr;

function CategorySelect({ value, onChange, label, t, className = '' }: { value: ExpenseCategory; onChange(c: ExpenseCategory): void; label: string; t: T; className?: string }) {
  return (
    <span className={`cat ${className}`}>
      <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as ExpenseCategory)}>
        {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{t[c]}</option>)}
      </select>
      <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </span>
  );
}

/** What was spent or will be, line by line: every field edits in place; the last line adds the next one. */
export function ExpenseList({ tripId, o }: { tripId: number; o: Organizer }) {
  const t = useT(M);
  const lang = useLang();
  const { updateExpense, deleteOrganizerItem, organizerKey: keyOf } = appStore.getState();
  const list = useRef<HTMLUListElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const sum = o.expenses.reduce((n, e) => n + e.amount, 0);
  const remove = (e: Expense, i: number) => {
    deleteOrganizerItem(tripId, 'expenses', e.id, t.removed(e.label));
    refocusAfterDelete(list.current, i, '.row-del', first.current);
  };

  return (
    <section className="org-sec" aria-labelledby="org-expenses">
      <h3 id="org-expenses" className="org-h">
        {t.title}{o.expenses.length > 0 && <span className="count">{o.expenses.length}</span>}
        {sum > 0 && <span className="org-h-sum">{money(sum, o.currency, lang)}</span>}
      </h3>
      <ul ref={list} className="ex-list">
        {o.expenses.map((e, i) => {
          const key = keyOf(e.id);
          return (
            <li key={key} className="ex" data-new={key < 0 || undefined}>
              <div className="ex-main">
                <TextField value={e.label} label={t.label} className="inline ex-label" onSave={(label) => updateExpense(tripId, e.id, { label })} />
                <CategorySelect value={e.category} label={t.category} t={t} onChange={(category) => updateExpense(tripId, e.id, { category })} />
              </div>
              <MoneyField value={e.amount} currency={o.currency} label={t.amount} required className="inline inline-money" onSave={(amount) => updateExpense(tripId, e.id, { amount: amount ?? 0 })} />
              <PaidToggle paid={e.paid} label={t.paidOf(e.label)} title={e.paid ? t.paid : t.toPay} onToggle={() => updateExpense(tripId, e.id, { paid: !e.paid })} />
              <button type="button" className="row-del" aria-label={t.remove(e.label)} title={t.remove(e.label)} onClick={() => remove(e, i)}><Cross /></button>
            </li>
          );
        })}
      </ul>
      <QuickAdd tripId={tripId} currency={o.currency} t={t} inputRef={first} />
    </section>
  );
}

/**
 * The next line: a label, a category, an amount. "Taxi 18" alone is read as both, and a quiet line under it shows
 * what Enter will add as soon as the last word is taken as the price; an amount typed in its own field leaves the
 * label whole. Enter adds it and keeps the cursor in the label for the one after; what is missing is said under it.
 */
function QuickAdd({ tripId, currency, t, inputRef }: { tripId: number; currency: string; t: T; inputRef: React.RefObject<HTMLInputElement | null> }) {
  const lang = useLang();
  const problem = useAmountProblem(currency);
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('other');
  const [said, setSaid] = useState('');
  const [trouble, setTrouble] = useState('');
  const amountEl = useRef<HTMLInputElement>(null);
  const read = quickAdd(label, currency, amount);
  const preview = read.label && read.amount !== null ? `${read.label} · ${money(read.amount, currency, lang)}` : '';
  const submit = () => {
    if (amount.trim() && read.amount === null) { setTrouble(problem(amount)); amountEl.current?.focus(); return; }
    if (!read.label) { if (read.amount !== null) setTrouble(t.needLabel); inputRef.current?.focus(); return; }
    if (read.amount === null) { setTrouble(t.needAmount); amountEl.current?.focus(); return; }
    appStore.getState().addExpense(tripId, { label: read.label.slice(0, 120), amount: read.amount, category });
    setSaid(t.added(read.label, money(read.amount, currency, lang)));
    setTrouble('');
    setLabel('');
    setAmount('');
    inputRef.current?.focus();
  };
  return (
    <form className="ex-add" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <input ref={inputRef} className="field ex-add-label" maxLength={140} value={label} placeholder={t.newPh} aria-label={t.newLabel} aria-describedby="ex-add-hint ex-add-next"
        enterKeyHint="enter" autoComplete="off" onChange={(e) => { setLabel(e.target.value); setTrouble(''); }} />
      <CategorySelect value={category} onChange={setCategory} label={t.newCategory} t={t} className="field" />
      <MoneyInput inputRef={amountEl} currency={currency} className="field ex-add-amount" value={amount} aria-label={t.newAmount} placeholder="0"
        aria-invalid={trouble !== '' && amount.trim() !== '' && read.amount === null ? true : undefined} aria-describedby="ex-add-next"
        onChange={(e) => { setAmount(e.target.value); setTrouble(''); }} />
      <button type="submit" className="btn btn-small ex-add-btn">{t.add}</button>
      <p id="ex-add-next" className="ex-add-next">
        {trouble ? <span className="field-problem" role="alert">{trouble}</span> : preview && <><span className="sr">{t.willAdd} </span>{preview}</>}
      </p>
      <p id="ex-add-hint" className="sr">{t.hint}</p>
      <p className="sr" role="status" aria-live="polite">{said}</p>
    </form>
  );
}
