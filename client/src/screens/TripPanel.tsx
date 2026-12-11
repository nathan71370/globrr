import { useEffect, useRef } from 'react';
import { count, dateRange } from '../format.ts';
import { msgs, useT } from '../i18n.ts';
import { haversineKm } from '../../../server/src/geo.ts';
import type { Step, Trip, TripState } from '../types.ts';
import { editorFocus } from './TripEditor.tsx';

const M = msgs(
  {
    back: 'Tous les voyages', edit: 'Modifier', noDates: 'Dates à venir', noSteps: 'Pas encore d’étape.',
    steps: (n: number) => (n > 1 ? `${n} étapes` : `${n} étape`), km: (n: string) => `${n} km`,
    done: 'Fait', ongoing: 'En cours', planned: 'Prévu', route: 'Parcours',
  },
  {
    back: 'All trips', edit: 'Edit', noDates: 'Dates to come', noSteps: 'No steps yet.',
    steps: (n) => (n === 1 ? '1 step' : `${n} steps`), km: (n) => `${n} km`,
    done: 'Done', ongoing: 'Under way', planned: 'Planned', route: 'Route',
  },
);

const routeKm = (steps: Step[]) => steps.reduce((km, s, i) => (i ? km + haversineKm(steps[i - 1], s) : km), 0);

/** One trip: its header, public note and ordered steps. Read-only; `onEdit` only for one's own trips. */
export function TripPanel({ trip, stepId, onStep, onEdit, backHref = '#/' }: { trip: Trip; stepId: number | null; onStep(step: Step): void; onEdit?(): void; backHref?: string }) {
  const t = useT(M);
  const list = useRef<HTMLOListElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const dates = dateRange(trip.startDate, trip.endDate);
  const state: Record<TripState, string> = { done: t.done, ongoing: t.ongoing, planned: t.planned };

  // Back from the editor: focus returns to the button that opened it.
  useEffect(() => {
    if (editorFocus.editOf !== trip.id) return;
    editorFocus.editOf = null;
    edit.current?.focus({ preventScroll: true });
  }, [trip.id]);

  // A step chosen on the globe is brought into view.
  useEffect(() => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (stepId !== null) list.current?.querySelector(`[data-step="${stepId}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [stepId]);

  return (
    <article className="trip" aria-labelledby="trip-title">
      <div className="trip-bar">
        <a className="back" href={backHref}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
        {onEdit && <button ref={edit} type="button" className="btn btn-quiet btn-small" onClick={onEdit}>{t.edit}</button>}
      </div>
      <header className="trip-head">
        <span className="sticker" data-state={trip.state}>{state[trip.state]}</span>
        <h2 id="trip-title">{trip.title}</h2>
        <p className="trip-when">{dates ?? <span className="muted">{t.noDates}</span>}</p>
        {trip.steps.length > 0 && (
          <p className="trip-figures muted">
            {t.steps(trip.steps.length)}
            {trip.steps.length > 1 && <> · {t.km(count(routeKm(trip.steps)))}</>}
          </p>
        )}
      </header>
      {trip.notePublic.trim() && <p className="trip-note">{trip.notePublic}</p>}
      <section className="trip-route" aria-label={t.route}>
        {trip.steps.length === 0 ? <p className="muted empty-steps">{t.noSteps}</p> : (
          <ol ref={list} className="route">
            {trip.steps.map((s, i) => {
              const when = dateRange(s.arriveDate, s.leaveDate);
              return (
                <li key={s.id} data-step={s.id} aria-current={s.id === stepId ? 'true' : undefined}>
                  <button type="button" className="route-step" onClick={() => onStep(s)}>
                    <span className="route-n">{i + 1}</span>
                    <span className="route-name">{s.name}</span>
                    {when && <span className="route-when">{when}</span>}
                  </button>
                  {s.note.trim() && <p className="route-note">{s.note}</p>}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </article>
  );
}
