// Amounts typed in the trip's currency, as the language writes them ("12,50", "1 234,56", "12.5"…), stored in
// minor units. The currency's sign sits on its side of the number, as the language puts it.
import { useId, useRef, useState } from 'react';
import { parseAmount } from '../../../../server/src/budget.ts';
import { msgs, useLang, useT } from '../../i18n.ts';
import { amountDraft, amountExamples, moneyAffix } from '../../organizer.ts';
import { useDraft, useFlushOnLeave } from '../Fields.tsx';

const M = msgs(
  { bad: (typed: string, examples: string[]) => `« ${typed} » n’est pas un montant. Écris par exemple ${examples.join(' ou ')}.` },
  { bad: (typed, examples) => `“${typed}” is not an amount. Type for example ${examples.join(' or ')}.` },
);

/** Browsers that size a field to its text: the sign then sits right against the number. */
const FITS = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'className'> & { currency: string; className?: string; inputRef?: React.Ref<HTMLInputElement> };

/** A plain amount input with the currency's sign beside the number (the caller keeps its text). */
export function MoneyInput({ currency, className = '', inputRef, ...input }: InputProps) {
  const lang = useLang();
  const { symbol, before } = moneyAffix(currency, lang);
  const own = useRef<HTMLInputElement | null>(null);
  // The input is as wide as what it holds, so the sign stays beside the number; a click beside it still focuses it.
  const chars = Math.max(String(input.value ?? '').length, String(input.placeholder ?? '').length, 1);
  return (
    <span className={`money ${className}`} data-before={before || undefined}
      onMouseDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('money-sign')) { e.preventDefault(); own.current?.focus(); } }}>
      <input ref={(el) => { own.current = el; if (typeof inputRef === 'function') inputRef(el); else if (inputRef) (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = el; }}
        type="text" inputMode="decimal" autoComplete="off" spellCheck={false} enterKeyHint="done" style={FITS ? undefined : { width: `${chars + 0.6}ch` }} {...input} />
      <span className="money-sign" aria-hidden="true">{symbol}</span>
    </span>
  );
}

/** The sentence for an amount that does not read, with an example in this currency. */
export function useAmountProblem(currency: string): (typed: string) => string {
  const t = useT(M);
  const lang = useLang();
  // "1500 ou 1500,50" in euros, "1500" in yen
  return (typed) => t.bad(typed.trim(), amountExamples(currency, lang));
}

type FieldProps = {
  value: number | null; currency: string; onSave(v: number | null): unknown; label: string;
  /** an amount is needed: emptied, the field goes back to what it was (else emptied clears it) */
  required?: boolean;
  className?: string; placeholder?: string; autoFocus?: boolean;
  /** left (Enter, Escape or blur): the caller may close it */
  onDone?(): void;
};

/**
 * An amount saved on its own when left (blur, Enter) or when it goes away still focused, like the editor's fields.
 * What does not read as an amount stays as typed, marked, with the sentence under it (Enter keeps the cursor there);
 * Escape goes back to the saved amount.
 */
export function MoneyField({ value, currency, onSave, label, required = false, className, placeholder, autoFocus, onDone }: FieldProps) {
  const lang = useLang();
  const problem = useAmountProblem(currency);
  const id = useId();
  const saved = amountDraft(value, currency, lang);
  const [draft, setDraft] = useDraft(saved);
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  // read: grouped ("14 170"); edited: plain ("14170")
  const shown = !focused && draft === saved ? amountDraft(value, currency, lang, true) : draft;
  const el = useRef<HTMLInputElement>(null);
  const sent = useRef<number | null | undefined>(undefined);
  /** what the draft would save: `undefined` for nothing (unchanged, or not an amount) */
  const read = (text: string): number | null | undefined => {
    if (!text.trim()) return required ? undefined : null;
    return parseAmount(text, currency) ?? undefined;
  };
  useFlushOnLeave(() => { const v = read(draft); if (v !== undefined && v !== value && v !== sent.current) onSave(v); });
  /** false when the draft is not an amount: it stays, marked */
  const commit = (): boolean => {
    const v = read(draft);
    if (v === undefined) {
      if (draft.trim()) { setBad(true); return false; }
      setDraft(saved);
    } else {
      setDraft(amountDraft(v, currency, lang));
      if (v !== value) { sent.current = v; onSave(v); }
    }
    setBad(false);
    onDone?.();
    return true;
  };
  return (
    <>
      <MoneyInput
        inputRef={el} currency={currency} className={className} value={shown} aria-label={label} placeholder={placeholder} autoFocus={autoFocus}
        aria-invalid={bad || undefined} aria-describedby={bad ? id : undefined}
        onChange={(e) => { setDraft(e.target.value); if (bad && read(e.target.value) !== undefined) setBad(false); }}
        onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); commit(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (read(draft) === undefined && draft.trim()) setBad(true); else e.currentTarget.blur(); }
          else if (e.key === 'Escape') { e.stopPropagation(); setBad(false); setDraft(saved); requestAnimationFrame(() => el.current?.blur()); }
        }}
      />
      {bad && <span id={id} className="field-problem money-problem" role="alert">{problem(draft)}</span>}
    </>
  );
}
