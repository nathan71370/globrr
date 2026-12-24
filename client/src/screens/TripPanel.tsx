import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { count, dateRange } from '../format.ts';
import { msgs, useT } from '../i18n.ts';
import { haversineKm } from '../../../server/src/geo.ts';
import type { SharedOrganizer as Shared, Step, Trip, TripState } from '../types.ts';
import { api } from '../api.ts';
import { albumBadge, showsPhotos } from '../photos.ts';
import { appStore, useMe } from '../store.ts';
import { Lock } from '../components/organizer/bits.tsx';
import { CompanionsLine, companionTexts, usePeople } from '../components/Companions.tsx';
import { Comments } from '../components/Comments.tsx';
import { LegLine } from '../components/Leg.tsx';
import { Heart } from '../favorites.tsx';
import { AlbumLink, StepPhotos, TripPhotos, useAlbumCount } from './Photos.tsx';
import { editorFocus } from './TripEditor.tsx';

const M = msgs(
  {
    back: 'Tous les voyages', edit: 'Modifier', noDates: 'Dates à venir', noSteps: 'Pas encore d’étape.',
    steps: (n: number) => (n > 1 ? `${n} étapes` : `${n} étape`), km: (n: string) => `${n} km`,
    done: 'Fait', ongoing: 'En cours', planned: 'Prévu', route: 'Parcours',
    copy: 'Copier l’itinéraire', copying: 'Copie…', replay: 'Rejouer', stop: 'Arrêter', replayLabel: 'Rejouer le voyage étape par étape sur le globe', stopLabel: 'Arrêter l’animation',
    fav: (name: string) => `Coup de cœur : ${name}`, isFav: 'Coup de cœur',
    views: 'Vues du voyage', stepsTab: 'Étapes', photosTab: 'Photos', organizerTab: 'Organisation', organizerPrivate: 'Organisation, privée',
  },
  {
    back: 'All trips', edit: 'Edit', noDates: 'Dates to come', noSteps: 'No steps yet.',
    steps: (n) => (n === 1 ? '1 step' : `${n} steps`), km: (n) => `${n} km`,
    done: 'Done', ongoing: 'Under way', planned: 'Planned', route: 'Route',
    copy: 'Copy the itinerary', copying: 'Copying…', replay: 'Replay', stop: 'Stop', replayLabel: 'Replay the trip step by step on the globe', stopLabel: 'Stop the replay',
    fav: (name) => `Favourite: ${name}`, isFav: 'Favourite',
    views: 'Views of the trip', stepsTab: 'Steps', photosTab: 'Photos', organizerTab: 'Organisation', organizerPrivate: 'Organisation, private',
  },
);

const routeKm = (steps: Step[]) => steps.reduce((km, s, i) => (i ? km + haversineKm(steps[i - 1], s) : km), 0);

type View = 'steps' | 'photos' | 'organizer';

// The Organisation tab is its owner's alone: its code is fetched apart, when one's own trip opens.
const loadOrganizerTab = () => import('./Organizer.tsx');
const Organizer = lazy(() => loadOrganizerTab().then((m) => ({ default: m.Organizer })));
const SharedOrganizer = lazy(() => import('./SharedOrganizer.tsx').then((m) => ({ default: m.SharedOrganizer })));
const Waiting = () => <div className="org-wait" aria-busy="true"><span className="skeleton" /><span className="skeleton" /><span className="skeleton" /></div>;

/**
 * One trip: its header, public note and ordered steps, its album's photos when it has one (a second tab), and, for
 * its owner only (`own`), the private Organisation tab. Read-only otherwise; `onEdit` only for one's own trips.
 * `onRaise`: a tab wants room (the phone's sheet rises). `onCopy`: on a member's trip, its itinerary can be copied
 * into one's own trips to prepare the next one (resolves once done). `globeOf`: whose globe the trip is seen on;
 * `onLeave`: the trip is someone else's, shown on one's own globe because one was on it, and can be taken off it.
 */
export function TripPanel({ trip, stepId, onStep, onEdit, onCopy, onLeave, onRaise, onReplay, replaying = false, globeOf, own = false, backHref = '#/' }: { trip: Trip; onReplay?(): void; replaying?: boolean; stepId: number | null; onStep(step: Step): void; onEdit?(): void; onCopy?(): Promise<void>; onLeave?(): void; onRaise?(): void; globeOf: number; own?: boolean; backHref?: string }) {
  const t = useT(M);
  const me = useMe();
  const tc = useT(companionTexts);
  const provider = trip.albumUrl ? albumBadge(trip.albumUrl) : null;
  const album = trip.albumUrl && showsPhotos(provider === 'invalid' ? null : provider) ? trip.albumUrl : null;
  // Without an album link, the owner's own Immich library shows the photos taken during the trip's days.
  const fromLibrary = !trip.albumUrl && trip.library && !!(trip.startDate || trip.endDate || trip.steps.some((s) => s.arriveDate || s.leaveDate));
  const photoCount = useAlbumCount('trips', trip.id, album, !!album || fromLibrary);
  // An album always has its tab (it may fail, and says why); the library only when it holds photos of these days.
  const gallery = !!album || (fromLibrary && !!photoCount);
  // Someone else's trip on one's own globe (one was marked on it): its organizer, if its owner opened it.
  const [shared, setShared] = useState<Shared | null>(null);
  const people = usePeople();
  const mayBeShared = !own && !!onLeave;
  useEffect(() => {
    setShared(null);
    if (!mayBeShared) return;
    let on = true;
    api.sharedOrganizer(trip.id).then((o) => { if (on) setShared(o); }).catch(() => {});
    return () => { on = false; };
  }, [trip.id, mayBeShared]);
  const views: View[] = ['steps', ...(gallery ? ['photos' as const] : []), ...(own || shared ? ['organizer' as const] : [])];
  const [view, setView] = useState<View>('steps');
  const shown: View = views.includes(view) ? view : 'steps';
  const tabs = useRef<HTMLDivElement>(null);
  const [copying, setCopying] = useState(false);
  const copy = async () => {
    if (copying || !onCopy) return;
    setCopying(true);
    try { await onCopy(); } finally { setCopying(false); }
  };
  // Another trip opens on its steps; its album is read at once, so the tab can say how many photos there are.
  useEffect(() => { setView('steps'); }, [trip.id]);
  useEffect(() => { if (album || fromLibrary) void appStore.getState().loadAlbum({ kind: 'trips', id: trip.id, url: album, tripId: trip.id }); }, [trip.id, album, fromLibrary]);
  // One's own trip: its organizer is read now, so the tab opens on it at once. Never for someone else's.
  useEffect(() => { if (own) { void appStore.getState().loadOrganizer(trip.id); void loadOrganizerTab(); } }, [trip.id, own]);
  const choose = (v: View, focus = false) => {
    setView(v);
    if (v !== 'steps') onRaise?.();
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
    // not during a replay: the panel stays put, its Stop button in reach
    if (stepId !== null && !replaying) list.current?.querySelector(`[data-step="${stepId}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [stepId, shown]);

  return (
    <article className="trip" aria-labelledby="trip-title">
      <div className="trip-bar">
        <a className="back" href={backHref}><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
        <span className="trip-bar-tools">
        {onReplay && trip.steps.length > 1 && (
          <button type="button" className="btn btn-quiet btn-small trip-replay" aria-pressed={replaying} aria-label={replaying ? t.stopLabel : t.replayLabel} onClick={onReplay}>
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">{replaying ? <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" /> : <path d="M3 1.6v8.8L10.4 6 3 1.6Z" fill="currentColor" />}</svg>
            {replaying ? t.stop : t.replay}
          </button>
        )}
        {onEdit && <button ref={edit} type="button" className="btn btn-quiet btn-small" onClick={onEdit}>{t.edit}</button>}
        {onLeave && <button type="button" className="btn btn-quiet btn-small" onClick={onLeave}>{tc.leave}</button>}
        {onCopy && trip.steps.length > 0 && <button type="button" className="btn btn-quiet btn-small" disabled={copying} onClick={() => void copy()}>{copying ? t.copying : t.copy}</button>}
        </span>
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
      <CompanionsLine trip={trip} globeOf={globeOf} />
      {trip.notePublic.trim() && <p className="trip-note">{trip.notePublic}</p>}
      {trip.albumUrl && !album && provider && provider !== 'invalid' && <AlbumLink url={trip.albumUrl} provider={provider} />}
      {views.length > 1 && (
        <div ref={tabs} className="trip-tabs" role="tablist" aria-label={t.views} data-view={shown}
          style={{ '--tabs': views.length, '--at': views.indexOf(shown) } as React.CSSProperties}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            choose(views[(views.indexOf(shown) + step + views.length) % views.length], true);
          }}>
          {views.map((v) => (
            <button key={v} type="button" role="tab" id={`tab-${v}`} data-view={v} aria-selected={shown === v} aria-controls="trip-view" tabIndex={shown === v ? 0 : -1} onClick={() => choose(v)}
              aria-label={v === 'organizer' && own ? t.organizerPrivate : undefined}>
              {v === 'steps' ? t.stepsTab : v === 'photos' ? t.photosTab : <>{own && <Lock size={12} />}{t.organizerTab}</>}
              {v === 'steps' ? trip.steps.length > 0 && <span className="count">{trip.steps.length}</span> : v === 'photos' && photoCount !== null && <span className="count">{count(photoCount)}</span>}
            </button>
          ))}
        </div>
      )}
      {shown === 'organizer' && own ? (
        <div id="trip-view" role="tabpanel" aria-labelledby="tab-organizer" className="trip-view">
          <Suspense fallback={<Waiting />}><Organizer key={trip.id} trip={trip} /></Suspense>
        </div>
      ) : shown === 'organizer' && shared ? (
        <div id="trip-view" role="tabpanel" aria-labelledby="tab-organizer" className="trip-view">
          <Suspense fallback={<Waiting />}><SharedOrganizer trip={trip} o={shared} owner={people?.find((p) => p.userId === trip.userId)} /></Suspense>
        </div>
      ) : shown === 'photos' && gallery ? (
        <div id="trip-view" role="tabpanel" aria-labelledby="tab-photos" className="trip-view">
          <TripPhotos kind="trips" id={trip.id} url={album} title={trip.title} tripId={trip.id} />
        </div>
      ) : (
        <section className="trip-route" aria-label={t.route} {...(views.length > 1 ? { id: 'trip-view', role: 'tabpanel', 'aria-labelledby': 'tab-steps' } : {})}>
          {trip.steps.length === 0 ? <p className="muted empty-steps">{t.noSteps}</p> : (
            <ol ref={list} className="route">
              {trip.steps.map((s, i) => {
                const when = dateRange(s.arriveDate, s.leaveDate);
                return (
                  <li key={s.id} data-step={s.id} data-fav={own || s.favorite || undefined} aria-current={s.id === stepId ? 'true' : undefined}>
                    <button type="button" className="route-step" onClick={() => onStep(s)}>
                      <span className="route-n">{i + 1}</span>
                      <span className="route-name">{s.name}</span>
                      {when && <span className="route-when">{when}</span>}
                    </button>
                    {/* the owner's heart on a step: theirs to set, the others see it */}
                    {own
                      ? <button type="button" className="route-fav" aria-pressed={s.favorite} aria-label={t.fav(s.name)} title={t.isFav} onClick={() => void appStore.getState().updateStep(trip.id, s.id, { favorite: !s.favorite })}><Heart on={s.favorite} /></button>
                      : s.favorite && <span className="route-fav" role="img" aria-label={t.isFav} title={t.isFav}><Heart on /></span>}
                    {s.note.trim() && <p className="route-note">{s.note}</p>}
                    {(s.albumUrl || (trip.library && (s.arriveDate || s.leaveDate))) && <StepPhotos stepId={s.id} tripId={trip.id} name={s.name} url={s.albumUrl} />}
                    {/* how one goes on to the next step: under this one, so every number sits at the top of its row, clear of the line joining them */}
                    {i < trip.steps.length - 1 && <LegLine step={trip.steps[i + 1]} />}
                  </li>
                );
              })}
            </ol>
          )}
          <Comments trip={trip} own={trip.userId === me.userId} />
        </section>
      )}
    </article>
  );
}
