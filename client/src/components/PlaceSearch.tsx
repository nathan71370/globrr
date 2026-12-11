import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { msgs, useT } from '../i18n.ts';
import type { Place } from '../types.ts';

const M = msgs(
  {
    label: 'Ajouter une étape', placeholder: 'Chercher un lieu', searching: 'Recherche…',
    none: (q: string) => `Rien trouvé pour « ${q} ».`, results: (n: number) => (n > 1 ? `${n} lieux trouvés` : `${n} lieu trouvé`),
    down: 'La recherche de lieux ne répond pas.', busy: 'Trop de recherches d’un coup : attends une minute.',
    fallback: 'Tu peux toujours placer l’étape sur la carte.',
  },
  {
    label: 'Add a step', placeholder: 'Search a place', searching: 'Searching…',
    none: (q) => `Nothing found for “${q}”.`, results: (n) => (n === 1 ? '1 place found' : `${n} places found`),
    down: 'The place search is not answering.', busy: 'Too many searches at once: wait a minute.',
    fallback: 'You can still place the step on the map.',
  },
);

const DEBOUNCE_MS = 300;
const MIN = 2;
const MAX = 100;

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; q: string; places: Place[] }
  | { status: 'error'; busy: boolean };

/**
 * `Add a step`: a place search (debounced, the latest query wins). Choosing a result calls `onChoose`
 * and empties the field for the next one. When the search fails, it says so and points to placing on the map
 * (when `onFallback` is given). `label` and `placeholder` name what is searched for (a step by default).
 */
export function PlaceSearch({ onChoose, onFallback, label, placeholder, disabled }: { onChoose(place: Place): void; onFallback?(): void; label?: string; placeholder?: string; disabled?: boolean }) {
  const t = useT(M);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [state, setState] = useState<State>({ status: 'idle' });
  const [active, setActive] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    const mine = ++seq.current;
    if (query.length < MIN) { setState({ status: 'idle' }); return; }
    setState((s) => (s.status === 'done' ? s : { status: 'loading' })); // keep the last results while typing on
    const timer = setTimeout(() => {
      setState((s) => (s.status === 'done' ? s : { status: 'loading' }));
      api.geocode(query.slice(0, MAX)).then(
        (places) => { if (seq.current === mine) { setState({ status: 'done', q: query, places }); setActive(0); } },
        (err) => { if (seq.current === mine) setState({ status: 'error', busy: err instanceof ApiError && err.status === 429 }); },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q]);

  const places = state.status === 'done' ? state.places : [];
  const open = places.length > 0;
  // results of an older query, shown while the new one is on its way: not to be chosen by mistake
  const stale = state.status === 'done' && state.q !== q.trim();
  const choose = (p: Place) => {
    if (stale) return;
    onChoose(p);
    setQ('');
    input.current?.focus();
  };

  return (
    <div className="place-search" data-status={state.status}>
      <div className="search-box">
        <svg className="search-icon" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        <input
          ref={input} className="field search-input" type="search" value={q} placeholder={placeholder ?? t.placeholder} aria-label={label ?? t.label} disabled={disabled}
          role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-activedescendant={open ? `${id}-${active}` : undefined} autoComplete="off" enterKeyHint="search"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && open) { e.preventDefault(); setActive((a) => (a + 1) % places.length); }
            else if (e.key === 'ArrowUp' && open) { e.preventDefault(); setActive((a) => (a - 1 + places.length) % places.length); }
            else if (e.key === 'Enter' && open) { e.preventDefault(); if (!stale) choose(places[active]); }
            else if (e.key === 'Escape' && q) { e.preventDefault(); setQ(''); }
          }}
        />
        {(state.status === 'loading' || stale) && <span className="search-spin" aria-hidden="true" />}
      </div>
      <ul id={`${id}-list`} className="search-results" role="listbox" aria-label={label ?? t.label} hidden={!open} aria-busy={stale || undefined}>
        {places.map((p, i) => (
          <li key={`${p.lat},${p.lng},${i}`} id={`${id}-${i}`} role="option" aria-selected={i === active} style={{ '--i': i } as React.CSSProperties}
            onPointerEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 14.5s5-4.6 5-8.3a5 5 0 0 0-10 0c0 3.7 5 8.3 5 8.3Z" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="8" cy="6.2" r="1.7" fill="currentColor" /></svg>
            <span className="result-name">{p.name}</span>
            {p.label && <span className="result-label">{p.label}</span>}
          </li>
        ))}
      </ul>
      <p className="search-status" role="status" aria-live="polite">
        {state.status === 'loading' ? <span className="sr">{t.searching}</span>
          : state.status === 'done' ? (places.length ? <span className="sr">{t.results(places.length)}</span> : <span className="muted">{t.none(state.q)}</span>)
          : state.status === 'error' ? (
            <span className="search-error">
              {state.busy ? t.busy : t.down} {onFallback && <button type="button" className="link" onClick={onFallback}>{t.fallback}</button>}
            </span>
          ) : null}
      </p>
    </div>
  );
}
