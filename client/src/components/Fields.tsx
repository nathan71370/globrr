// Fields of the trip editor. Each one keeps its own draft and saves on its own when left (blur, Enter),
// or when it goes away while still focused (Back, the tab bar, Done: no blur comes then). When the saved
// value changes (a newer edit, or a failed save taken back by the store), the draft follows it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { checkDay, dateInput, leaveDate, leaveText } from '../editing.ts';
import { msgs, useT } from '../i18n.ts';
import { useApp } from '../store.ts';
import { dateRange } from '../format.ts';

const M = msgs(
  { outside: (range: string) => `Choisis un jour entre ${range}.`, after: (day: string) => `Choisis un jour à partir du ${day}.`, before: (day: string) => `Choisis un jour jusqu’au ${day}.` },
  { outside: (range) => `Pick a day between ${range}.`, after: (day) => `Pick a day from ${day} on.`, before: (day) => `Pick a day up to ${day}.` },
);

export function useDraft<T>(value: T): [T, (v: T) => void] {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return [draft, setDraft];
}

/** Runs `save` with the latest state when the field goes away (not on every render). */
export function useFlushOnLeave(save: () => void) {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
}

type TextProps = {
  value: string; onSave(v: string): unknown; label: string; className?: string; placeholder?: string;
  /** focus the field and select its text once, when it appears (a step just placed on the map) */
  selectOnMount?: boolean; onSelected?(): void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
};

/** One line of text that may not be empty (a title, a name): emptied, it goes back to what it was. */
export function TextField({ value, onSave, label, className = 'field', placeholder, selectOnMount, onSelected, inputRef }: TextProps) {
  const [draft, setDraft] = useDraft(value);
  const own = useRef<HTMLInputElement>(null);
  const el = inputRef ?? own;
  const sent = useRef<string | null>(null);
  useFlushOnLeave(() => { const v = leaveText(draft, value, sent.current, true); if (v !== null) onSave(v); });
  useLayoutEffect(() => {
    if (!selectOnMount || !el.current) return;
    el.current.focus({ preventScroll: true });
    el.current.select();
    // Bring it into view inside the panel only: scrollIntoView would also scroll the clipped globe screen.
    const body = el.current.closest('.panel-body');
    if (body) {
      const r = el.current.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      if (r.bottom > b.bottom - 24) body.scrollTop += r.bottom - b.bottom + 120;
      else if (r.top < b.top + 24) body.scrollTop -= b.top - r.top + 24;
    }
    onSelected?.();
    // only when it appears: `onSelected` clears the request in the parent
  }, [selectOnMount]);
  const commit = () => {
    const v = draft.trim();
    if (!v) { setDraft(value); return; }
    if (v !== draft) setDraft(v);
    if (v !== value) { sent.current = v; onSave(v); }
  };
  return (
    <input
      ref={el} className={className} value={draft} maxLength={120} aria-label={label} placeholder={placeholder} enterKeyHint="done"
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') { setDraft(value); requestAnimationFrame(() => el.current?.blur()); }
      }}
    />
  );
}

/** A longer text that may be empty; it grows with what is written. */
export function NoteField({ value, onSave, label, hint, placeholder, maxLength = 5000, className = 'note-field' }: { value: string; onSave(v: string): unknown; label: string; hint?: React.ReactNode; placeholder?: string; maxLength?: number; className?: string }) {
  const [draft, setDraft] = useDraft(value);
  const el = useRef<HTMLTextAreaElement>(null);
  const sent = useRef<string | null>(null);
  useFlushOnLeave(() => { const v = leaveText(draft, value, sent.current, false); if (v !== null) onSave(v); });
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
  }, [draft]);
  return (
    <label className={className}>
      <span className="field-label">{label}{hint && <small> · {hint}</small>}</span>
      <textarea ref={el} className="textarea" rows={2} maxLength={maxLength} value={draft} placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) { sent.current = draft; onSave(draft); } }} />
    </label>
  );
}

type DateProps = { value: string | null; onSave(v: string | null): unknown; label: string; min?: string; max?: string };

/**
 * A day; emptied, the date is cleared. Saved when picked from the calendar, and when left after typing:
 * while the day is being typed segment by segment, a half-typed or out-of-range value is only marked invalid.
 */
export function DateField({ value, onSave, label, min, max }: DateProps) {
  const t = useT(M);
  const notify = useApp((s) => s.notify);
  const [draft, setDraft] = useDraft(value ?? '');
  const typing = useRef(false);
  // a half-typed day reads as '' (with `validity.badInput`): it must not clear the date
  const partial = useRef(false);
  const sent = useRef<string | null>(null);
  useFlushOnLeave(() => {
    if (partial.current) return;
    const v = leaveDate(draft, value, sent.current, min, max);
    if (v) onSave(v.value);
  });
  const commit = (input: HTMLInputElement) => {
    typing.current = false;
    if (input.validity.badInput) { partial.current = false; input.value = value ?? ''; setDraft(value ?? ''); return; }
    const v = dateInput(input.value);
    if (v === value) return;
    const where = checkDay(v, min, max);
    if (where !== 'ok') {
      notify(min && max ? t.outside(dateRange(min, max)!) : min ? t.after(dateRange(min, null)!) : t.before(dateRange(max!, null)!));
      setDraft(value ?? '');
      return;
    }
    sent.current = v;
    onSave(v);
  };
  const invalid = checkDay(dateInput(draft), min, max) !== 'ok';
  return (
    <label className="date-field">
      <span className="field-label">{label}</span>
      <input type="date" className="field" value={draft} min={min} max={max} aria-invalid={invalid || undefined}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(e.currentTarget); else if (e.key !== 'Tab') typing.current = true; }}
        onPointerDown={() => { typing.current = false; }}
        onChange={(e) => {
          setDraft(e.target.value);
          partial.current = e.target.validity.badInput;
          // A day picked from the calendar (or cleared there) is saved at once; a typed one when the field is left.
          if (!typing.current) commit(e.target);
        }}
        onBlur={(e) => commit(e.target)} />
    </label>
  );
}
