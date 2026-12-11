import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { Sheet, PEEK_PX, usePhone } from '../components/Sheet.tsx';
import { count, yearOf } from '../format.ts';
import { stepName } from '../editing.ts';
import { getLang, msgs, tr } from '../i18n.ts';
import { Globe, type Focus } from '../map/Globe.tsx';
import { go, useRoute } from '../nav.ts';
import { appStore, useApp, useMe } from '../store.ts';
import { useTheme } from '../theme.ts';
import type { MemberSummary, Step, Trip } from '../types.ts';
import { statsOf } from '../../../server/src/stats.ts';
import { NewTrip } from './NewTrip.tsx';
import { TripEditor, type Placing } from './TripEditor.tsx';
import { TripPanel } from './TripPanel.tsx';
import { Avatar } from '../components/Avatar.tsx';

const M = msgs(
  {
    title: 'Mon globe', panel: 'Voyages', loading: 'Chargement des voyages', failed: 'Les voyages n’ont pas pu être chargés.', retry: 'Réessayer',
    empty: 'Ton globe est vide pour l’instant.', hint: 'Ajoute un voyage : il sera tracé sur le globe.',
    countries: (_n: number) => 'pays', trips: (n: number) => (n > 1 ? 'voyages' : 'voyage'),
    planned: 'prévu', newTrip: 'Voyage', notFound: 'Ce voyage n’existe pas ou plus.',
    pickNew: (n: number, touch: boolean) => `${touch ? 'Touche' : 'Clique sur'} le globe là où va l’étape ${n}.`,
    pickMove: (name: string, touch: boolean) => `${touch ? 'Touche' : 'Clique sur'} le globe là où va « ${name} ».`,
    cancel: 'Annuler',
    members: 'Membres', globeOf: (pseudo: string) => `Globe de ${pseudo}`, emptyOf: (pseudo: string) => `${pseudo} n’a pas encore de voyage.`,
  },
  {
    title: 'My globe', panel: 'Trips', loading: 'Loading trips', failed: 'The trips could not be loaded.', retry: 'Try again',
    empty: 'Your globe is empty for now.', hint: 'Add a trip: it will be drawn on the globe.',
    countries: (n) => (n === 1 ? 'country' : 'countries'), trips: (n) => (n === 1 ? 'trip' : 'trips'),
    planned: 'planned', newTrip: 'Trip', notFound: 'This trip does not exist (any more).',
    pickNew: (n, touch) => `${touch ? 'Tap' : 'Click on'} the globe where step ${n} goes.`,
    pickMove: (name, touch) => `${touch ? 'Tap' : 'Click on'} the globe where “${name}” goes.`,
    cancel: 'Cancel',
    members: 'Members', globeOf: (pseudo) => `${pseudo}’s globe`, emptyOf: (pseudo) => `${pseudo} has no trips yet.`,
  },
);
type T = typeof M.fr;

const STEP_ZOOM = 8;

// The tile server, from /api/config. If that fails the globe still comes up, with countries and trips only
// (`null`), and the next visit to the screen asks again.
type MapAddresses = { tilesUrl: string; glyphsUrl: string };
let mapAddresses: Promise<MapAddresses | null> | null = null;
const loadMapAddresses = () => (mapAddresses ??= api.config().then((c) => ({ tilesUrl: c.tilesUrl, glyphsUrl: c.glyphsUrl })).catch(() => { mapAddresses = null; return null; }));

/** A short route sample: solid for trips made or under way, dashed for planned ones. */
const Marker = ({ planned }: { planned: boolean }) => (
  <svg className="trip-marker" viewBox="0 0 24 10" width="24" height="10" aria-hidden="true">
    <path d="M2 7 Q12 -1 22 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={planned ? '2.5 3.5' : undefined} />
    <circle cx="2.5" cy="7" r="1.8" /><circle cx="21.5" cy="7" r="1.8" />
  </svg>
);

function Stats({ trips, t }: { trips: Trip[]; t: T }) {
  const s = statsOf(trips);
  return (
    <p className="stats">
      <span><b>{count(s.countries.length)}</b> {t.countries(s.countries.length)}</span>
      <span><b>{count(s.trips)}</b> {t.trips(s.trips)}</span>
      <span><b>{count(s.km)}</b> km</span>
    </p>
  );
}

function TripList({ trips, t, base, activeId, onHover }: { trips: Trip[]; t: T; base: string; activeId: number | null; onHover(id: number | null): void }) {
  return (
    <ul className="trips" onMouseLeave={() => onHover(null)}>
      {trips.map((trip) => {
        const planned = trip.state === 'planned';
        return (
          <li key={trip.id}>
            <a className="trip-row" href={`${base}/trip/${trip.id}`} data-planned={planned} aria-current={trip.id === activeId ? 'true' : undefined} onMouseEnter={() => onHover(trip.id)} onFocus={() => onHover(trip.id)} onBlur={() => onHover(null)}>
              <Marker planned={planned} />
              <span className="trip-name">{trip.title}</span>
              <span className="trip-year">{planned || !trip.startDate ? t.planned : yearOf(trip.startDate)}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Over the globe while placing a step: what to do, and a way out (Escape works too). */
function PlaceHint({ text, onCancel }: { text: string; onCancel(): void }) {
  const t = tr(M);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCancel]);
  return (
    <div className="place-hint" role="status">
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="3" fill="currentColor" /><path d="M10 1.5v4M10 14.5v4M1.5 10h4M14.5 10h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      <span>{text}</span>
      <button type="button" className="btn btn-small" onClick={onCancel}>{t.cancel}</button>
    </div>
  );
}

/**
 * The Globe tab: one's trips drawn on the globe, the list (or the chosen trip, or its editor) in the panel beside it.
 * With `owner`, another member's globe instead: the same layout, read-only (no editor, no `+ Trip`, no `Edit`).
 */
export function Home({ owner }: { owner?: MemberSummary }) {
  const t = tr(M);
  const me = useMe();
  const route = useRoute();
  const theme = useTheme();
  const phone = usePhone();
  const ownerId = owner?.userId ?? null;
  const base = owner ? `#/u/${owner.userId}` : '#';
  // Never another person's trips (still in the store from the previous screen) under this name.
  const trips = useApp((s) => (s.tripsOf === ownerId ? s.trips : null));
  const failed = useApp((s) => s.tripsOf === ownerId && s.tripsFailed);
  const [tiles, setTiles] = useState<MapAddresses | null | undefined>(undefined); // undefined: still asking
  const [hovered, setHovered] = useState<number | null>(null);
  const [step, setStep] = useState<{ tripId: number; id: number } | null>(null);
  const [focus, setFocus] = useState<Focus>(null);
  // the editor's state that the globe also needs
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [renameId, setRenameId] = useState<number | null>(null);

  const selectedId = route.name === 'trip' || route.name === 'edit' || route.name === 'memberTrip' ? route.id : null;
  const selected = trips?.find((x) => x.id === selectedId) ?? null;
  const editing = !owner && route.name === 'edit' && selected !== null && selected.userId === me.userId ? selected : null;
  const creating = !owner && route.name === 'new';

  useEffect(() => { appStore.getState().loadTrips(owner?.userId); }, [owner?.userId]);
  useEffect(() => { loadMapAddresses().then(setTiles); }, []);
  // The route says which trip is open; the globe flies to it whenever it changes.
  useEffect(() => {
    setHovered(null);
    setOpenId(null);
    if (selectedId !== null) setFocus({ tripId: selectedId });
  }, [selectedId]);
  // Leaving the editor (or switching trips) ends placing.
  useEffect(() => { setPlacing(null); }, [selectedId, route.name]);

  const inset = useMemo(() => (phone ? { bottom: PEEK_PX } : undefined), [phone]);
  const fly = (at: { lat: number; lng: number }) => setFocus({ lat: at.lat, lng: at.lng, zoom: STEP_ZOOM });
  const showStep = (tripId: number, s: Step) => { setStep({ tripId, id: s.id }); fly(s); };
  const openStep = (s: Step | null) => { setOpenId(s?.id ?? null); if (s) fly(s); };
  const cancelPlacing = useCallback(() => setPlacing(null), []);

  const pick = async (lat: number, lng: number) => {
    const p = placing;
    if (!editing || !p) return;
    setPlacing(null);
    const store = appStore.getState();
    if (p.kind === 'move') { store.updateStep(editing.id, p.stepId, { lat, lng }); return; }
    const updated = await store.addStep(editing.id, { name: stepName(editing.steps.length + store.pendingSteps(editing.id), getLang()), lat, lng });
    const added = updated?.steps.at(-1);
    if (added) { setOpenId(added.id); setRenameId(added.id); }
  };
  const movingName = placing?.kind === 'move' ? editing?.steps.find((s) => s.id === placing.stepId)?.name : undefined;

  let body;
  if (creating) {
    body = <NewTrip />;
  } else if (selectedId !== null && trips) {
    body = editing
      ? <TripEditor trip={editing} placing={placing} onPlacing={setPlacing} onShowTrip={() => setFocus({ tripId: editing.id })} openId={openId} onOpen={openStep} renameId={renameId} onRenamed={() => setRenameId(null)} />
      : selected
        ? <TripPanel trip={selected} stepId={step?.tripId === selected.id ? step.id : null} onStep={(s) => showStep(selected.id, s)} backHref={owner ? base : '#/'} onEdit={!owner && selected.userId === me.userId ? () => go(`#/trip/${selected.id}/edit`) : undefined} />
        : <div className="panel-empty"><p>{t.notFound}</p><a className="link" href={owner ? base : '#/'}>{owner ? t.globeOf(owner.pseudo) : t.title}</a></div>;
  } else {
    body = (
      <>
        {owner ? (
          <header className="panel-head panel-head-member">
            <a className="back" href="#/members"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.members}</a>
            <div className="member-title"><Avatar m={owner} /><h1>{owner.pseudo}</h1></div>
          </header>
        ) : (
          <header className="panel-head">
            <h1>{t.title}</h1>
            <a className="btn btn-small" href="#/new"><span aria-hidden="true">+</span> {t.newTrip}</a>
          </header>
        )}
        {failed && !trips ? (
          <div className="panel-empty"><p>{t.failed}</p><button type="button" className="btn btn-quiet" onClick={() => appStore.getState().loadTrips(owner?.userId)}>{t.retry}</button></div>
        ) : !trips ? (
          <p className="muted panel-loading" aria-busy="true">{t.loading}</p>
        ) : trips.length === 0 ? (
          <div className="panel-empty">{owner ? <p>{t.emptyOf(owner.pseudo)}</p> : <><p>{t.empty}</p><p className="muted">{t.hint}</p></>}</div>
        ) : (
          <>
            <Stats trips={trips} t={t} />
            <TripList trips={trips} t={t} base={base} activeId={selectedId} onHover={phone ? () => {} : setHovered} />
          </>
        )}
      </>
    );
  }

  // On a phone the editor needs room: the sheet rises for it, and lowers while a step is being placed on the globe.
  const lowerKey = `${selectedId}:${placing ? 'placing' : ''}`;
  const raiseKey = (editing || creating) && !placing ? `${route.name}:${selectedId}` : null;

  return (
    <div className="home" data-placing={placing ? 'true' : undefined}>
      <Sheet phone={phone} lowerKey={lowerKey} raiseKey={raiseKey} label={selected?.title ?? (owner ? t.globeOf(owner.pseudo) : t.panel)}>{body}</Sheet>
      {tiles !== undefined ? (
        <Globe
          trips={trips ?? []} selectedId={selectedId ?? hovered} theme={theme} tilesUrl={tiles?.tilesUrl ?? null} glyphsUrl={tiles?.glyphsUrl} focus={focus} inset={inset}
          onPick={placing && editing ? pick : undefined}
          onSelectTrip={(id) => go(`${base}/trip/${id}`)}
          onSelectStep={(tripId, id) => {
            const s = trips?.find((x) => x.id === tripId)?.steps.find((x) => x.id === id);
            if (tripId !== selectedId) { setStep({ tripId, id }); go(`${base}/trip/${tripId}`); } // the route change flies to the whole trip
            else if (s && editing) openStep(s);
            else if (s) showStep(tripId, s);
          }}
        >
          {placing && editing && (
            <PlaceHint onCancel={cancelPlacing} text={placing.kind === 'new' ? t.pickNew(editing.steps.length + appStore.getState().pendingSteps(editing.id) + 1, phone) : t.pickMove(movingName ?? '', phone)} />
          )}
        </Globe>
      ) : <div className="globe" />}
    </div>
  );
}
