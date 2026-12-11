// Fields of the trip editor. Each one keeps its own draft and saves on its own when left (blur, Enter);
// `onSave` answers whether the save worked. When the saved value changes (a newer edit, or a failed save
// taken back by the store), the draft follows it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dateInput } from '../editing.ts';
import { msgs, tr } from '../i18n.ts';
import { useApp } from '../store.ts';
import { dateRange } from '../format.ts';

const M = msgs(
  { outside: (range: string) => `Choisis un jour entre ${range}.`, after: (day: string) => `Choisis un jour à partir du ${day}.`, before: (day: string) => `Choisis un jour jusqu’au ${day}.` },
  { outside: (range) => `Pick a day between ${range}.`, after: (day) => `Pick a day from ${day} on.`, before: (day) => `Pick a day up to ${day}.` },
);

function useDraft<T>(value: T): [T, (v: T) => void] {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return [draft, setDraft];
}

type TextProps = {
  value: string; onSave(v: string): unknown; label: string; className?: string; placeholder?: string;
  /** focus the field and select its text once, when it appears (a step just placed on the map) */
  selectOnMount?: boolean; onSelected?(): void;
};

/** One line of text that may not be empty (a title, a name): emptied, it goes back to what it was. */
export function TextField({ value, onSave, label, className = 'field', placeholder, selectOnMount, onSelected }: TextProps) {
  const [draft, setDraft] = useDraft(value);
  const el = useRef<HTMLInputElement>(null);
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
    if (v !== value) onSave(v);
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
export function NoteField({ value, onSave, label, hint, placeholder }: { value: string; onSave(v: string): unknown; label: string; hint?: string; placeholder?: string }) {
  const [draft, setDraft] = useDraft(value);
  const el = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
  }, [draft]);
  return (
    <label className="note-field">
      <span className="field-label">{label}{hint && <small> · {hint}</small>}</span>
      <textarea ref={el} className="textarea" rows={2} maxLength={5000} value={draft} placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onSave(draft); }} />
    </label>
  );
}

type DateProps = { value: string | null; onSave(v: string | null): unknown; label: string; min?: string; max?: string };

/** A day; emptied, the date is cleared. Saved when a whole date is in (picked or typed) and when left. */
export function DateField({ value, onSave, label, min, max }: DateProps) {
  const t = tr(M);
  const notify = useApp((s) => s.notify);
  const [draft, setDraft] = useDraft(value ?? '');
  const commit = (raw: string) => {
    const v = dateInput(raw);
    if (v === value) return;
    if (v && ((min && v < min) || (max && v > max))) {
      notify(min && max ? t.outside(dateRange(min, max)!) : min ? t.after(dateRange(min, null)!) : t.before(dateRange(max!, null)!));
      setDraft(value ?? '');
      return;
    }
    onSave(v);
  };
  return (
    <label className="date-field">
      <span className="field-label">{label}</span>
      <input type="date" className="field" value={draft} min={min} max={max}
        onChange={(e) => {
          setDraft(e.target.value);
          // A year being typed digit by digit ("0002") is not a date yet: wait for four real digits or for the blur.
          if (e.target.value === '' || /^[1-9]\d{3}-/.test(e.target.value)) commit(e.target.value);
        }}
        onBlur={(e) => commit(e.target.value)} />
    </label>
  );
}
