import { useEffect, useRef, useState } from 'react';
import { count, dateRange } from '../format.ts';
import { msgs, useT } from '../i18n.ts';
import { haversineKm } from '../../../server/src/geo.ts';
import type { Step, Trip, TripState } from '../types.ts';
import { albumBadge, showsPhotos } from '../photos.ts';
import { appStore } from '../store.ts';
import { AlbumLink, StepPhotos, TripPhotos, useAlbumCount } from './Photos.tsx';
import { editorFocus } from './TripEditor.tsx';

const M = msgs(
  {
    back: 'Tous les voyages', edit: 'Modifier', noDates: 'Dates à venir', noSteps: 'Pas encore d’étape.',
    steps: (n: number) => (n > 1 ? `${n} étapes` : `${n} étape`), km: (n: string) => `${n} km`,
    done: 'Fait', ongoing: 'En cours', planned: 'Prévu', route: 'Parcours',
    views: 'Étapes ou photos', stepsTab: 'Étapes', photosTab: 'Photos',
  },
  {
    back: 'All trips', edit: 'Edit', noDates: 'Dates to come', noSteps: 'No steps yet.',
    steps: (n) => (n === 1 ? '1 step' : `${n} steps`), km: (n) => `${n} km`,
    done: 'Done', ongoing: 'Under way', planned: 'Planned', route: 'Route',
    views: 'Steps or photos', stepsTab: 'Steps', photosTab: 'Photos',
  },
);

const routeKm = (steps: Step[]) => steps.reduce((km, s, i) => (i ? km + haversineKm(steps[i - 1], s) : km), 0);

type View = 'steps' | 'photos';

/**
 * One trip: its header, public note and ordered steps, and its album's photos when it has one (a second tab).
 * Read-only; `onEdit` only for one's own trips. `onRaise`: the photos want room (the phone's sheet rises).
 */
export function TripPanel({ trip, stepId, onStep, onEdit, onRaise, backHref = '#/' }: { trip: Trip; stepId: number | null; onStep(step: Step): void; onEdit?(): void; onRaise?(): void; backHref?: string }) {
  const t = useT(M);
  const provider = trip.albumUrl ? albumBadge(trip.albumUrl) : null;
  const gallery = trip.albumUrl && showsPhotos(provider === 'invalid' ? null : provider) ? trip.albumUrl : null;
  const [view, setView] = useState<View>('steps');
  const shown: View = gallery ? view : 'steps';
  const photoCount = useAlbumCount('trips', trip.id, gallery);
  const tabs = useRef<HTMLDivElement>(null);
  // Another trip opens on its steps; its album is read at once, so the tab can say how many photos there are.
  useEffect(() => { setView('steps'); }, [trip.id]);
  useEffect(() => { if (gallery) void appStore.getState().loadAlbum({ kind: 'trips', id: trip.id, url: gallery, tripId: trip.id }); }, [trip.id, gallery]);
  const choose = (v: View, focus = false) => {
    setView(v);
    if (v === 'photos') onRaise?.();
    if (focus) tabs.current?.querySelector<HTMLElement>(`[data-view="${v}"]`)?.focus();
  };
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

  // A step chosen on the globe is brought into view (on the steps tab).
  useEffect(() => { if (stepId !== null) setView('steps'); }, [stepId]);
  useEffect(() => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (stepId !== null) list.current?.querySelector(`[data-step="${stepId}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [stepId, shown]);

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
      {trip.albumUrl && !gallery && provider && provider !== 'invalid' && <AlbumLink url={trip.albumUrl} provider={provider} />}
      {gallery && (
        <div ref={tabs} className="trip-tabs" role="tablist" aria-label={t.views} data-view={shown}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); choose(shown === 'steps' ? 'photos' : 'steps', true); } }}>
          {(['steps', 'photos'] as const).map((v) => (
            <button key={v} type="button" role="tab" id={`tab-${v}`} data-view={v} aria-selected={shown === v} aria-controls="trip-view" tabIndex={shown === v ? 0 : -1} onClick={() => choose(v)}>
              {v === 'steps' ? t.stepsTab : t.photosTab}
              {v === 'steps' ? trip.steps.length > 0 && <span className="count">{trip.steps.length}</span> : photoCount !== null && <span className="count">{count(photoCount)}</span>}
            </button>
          ))}
        </div>
      )}
      {shown === 'photos' && gallery ? (
        <div id="trip-view" role="tabpanel" aria-labelledby="tab-photos" className="trip-view">
          <TripPhotos kind="trips" id={trip.id} url={gallery} title={trip.title} tripId={trip.id} />
        </div>
      ) : (
        <section className="trip-route" aria-label={t.route} {...(gallery ? { id: 'trip-view', role: 'tabpanel', 'aria-labelledby': 'tab-steps' } : {})}>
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
                    {s.albumUrl && <StepPhotos stepId={s.id} tripId={trip.id} name={s.name} url={s.albumUrl} />}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}
    </article>
  );
}
