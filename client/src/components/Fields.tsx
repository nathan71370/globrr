// Fields of the trip editor. Each one keeps its own draft and saves on its own when left (blur, Enter),
// or when it goes away while still focused (Back, the tab bar, Done: no blur comes then). When the saved
// value changes (a newer edit, or a failed save taken back by the store), the draft follows it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DateField as InkDateField } from '@azrodorza/inkrr/react';
import { leaveText } from '../editing.ts';
import { useLang } from '../i18n.ts';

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

/** A day, shown day first with the Inkrr calendar; emptied, the date is cleared. Saved as soon as it is a whole day within the bounds. */
export function DateField({ value, onSave, label, min, max }: DateProps) {
  const lang = useLang();
  return (
    <label className="date-label">
      <span className="field-label">{label}</span>
      <InkDateField value={value ?? ''} min={min} max={max} lang={lang} onChange={(iso) => { if ((iso || null) !== value) onSave(iso || null); }} />
    </label>
  );
}
