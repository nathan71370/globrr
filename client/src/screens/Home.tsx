import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { Sheet, PEEK_PX, usePhone } from '../components/Sheet.tsx';
import { count, yearOf } from '../format.ts';
import { msgs, tr } from '../i18n.ts';
import { Globe, type Focus } from '../map/Globe.tsx';
import { go, useRoute } from '../nav.ts';
import { appStore, useApp, useMe } from '../store.ts';
import { useTheme } from '../theme.ts';
import type { Step, Trip } from '../types.ts';
import { statsOf } from '../../../server/src/stats.ts';
import { TripPanel } from './TripPanel.tsx';

const M = msgs(
  {
    title: 'Mon globe', panel: 'Voyages', loading: 'Chargement des voyages', failed: 'Les voyages n’ont pas pu être chargés.', retry: 'Réessayer',
    empty: 'Ton globe est vide pour l’instant.', hint: 'Ajoute un voyage : il sera tracé sur le globe.',
    countries: (_n: number) => 'pays', trips: (n: number) => (n > 1 ? 'voyages' : 'voyage'),
    planned: 'prévu', newTrip: 'Voyage', soon: 'La création et la modification des voyages arrivent bientôt.', notFound: 'Ce voyage n’existe pas ou plus.',
  },
  {
    title: 'My globe', panel: 'Trips', loading: 'Loading trips', failed: 'The trips could not be loaded.', retry: 'Try again',
    empty: 'Your globe is empty for now.', hint: 'Add a trip: it will be drawn on the globe.',
    countries: (n) => (n === 1 ? 'country' : 'countries'), trips: (n) => (n === 1 ? 'trip' : 'trips'),
    planned: 'planned', newTrip: 'Trip', soon: 'Creating and editing trips is coming soon.', notFound: 'This trip does not exist (any more).',
  },
);
type T = typeof M.fr;

const STEP_ZOOM = 8;

// The tile server, from /api/config. If that fails the globe still comes up, with countries and trips only
// (`null`), and the next visit to the screen asks again.
let tilesUrl: Promise<string | null> | null = null;
const loadTilesUrl = () => (tilesUrl ??= api.config().then((c) => c.tilesUrl).catch(() => { tilesUrl = null; return null; }));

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

function TripList({ trips, t, activeId, onHover }: { trips: Trip[]; t: T; activeId: number | null; onHover(id: number | null): void }) {
  return (
    <ul className="trips" onMouseLeave={() => onHover(null)}>
      {trips.map((trip) => {
        const planned = trip.state === 'planned';
        return (
          <li key={trip.id}>
            <a className="trip-row" href={`#/trip/${trip.id}`} data-planned={planned} aria-current={trip.id === activeId ? 'true' : undefined} onMouseEnter={() => onHover(trip.id)} onFocus={() => onHover(trip.id)} onBlur={() => onHover(null)}>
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

/** The Globe tab: one's trips drawn on the globe, the list (or the chosen trip) in the panel beside it. */
export function Home() {
  const t = tr(M);
  const me = useMe();
  const route = useRoute();
  const theme = useTheme();
  const phone = usePhone();
  const trips = useApp((s) => s.trips);
  const failed = useApp((s) => s.tripsFailed);
  const notify = useApp((s) => s.notify);
  const [tiles, setTiles] = useState<string | null | undefined>(undefined); // undefined: still asking
  const [hovered, setHovered] = useState<number | null>(null);
  const [step, setStep] = useState<{ tripId: number; id: number } | null>(null);
  const [focus, setFocus] = useState<Focus>(null);

  const selectedId = route.name === 'trip' ? route.id : null;
  const selected = trips?.find((x) => x.id === selectedId) ?? null;

  useEffect(() => { appStore.getState().loadTrips(); }, []);
  useEffect(() => { loadTilesUrl().then(setTiles); }, []);
  // The route says which trip is open; the globe flies to it whenever it changes.
  useEffect(() => {
    setHovered(null);
    if (selectedId !== null) setFocus({ tripId: selectedId });
  }, [selectedId]);

  const inset = useMemo(() => (phone ? { bottom: PEEK_PX } : undefined), [phone]);
  const showStep = (tripId: number, s: Step) => { setStep({ tripId, id: s.id }); setFocus({ lat: s.lat, lng: s.lng, zoom: STEP_ZOOM }); };
  const soon = () => notify(t.soon);

  let body;
  if (selectedId !== null && trips) {
    body = selected
      ? <TripPanel trip={selected} stepId={step?.tripId === selected.id ? step.id : null} onStep={(s) => showStep(selected.id, s)} onEdit={selected.userId === me.userId ? soon : undefined} />
      : <div className="panel-empty"><p>{t.notFound}</p><a className="link" href="#/">{t.title}</a></div>;
  } else {
    body = (
      <>
        <header className="panel-head">
          <h1>{t.title}</h1>
          <button type="button" className="btn btn-small" onClick={soon}><span aria-hidden="true">+</span> {t.newTrip}</button>
        </header>
        {failed && !trips ? (
          <div className="panel-empty"><p>{t.failed}</p><button type="button" className="btn btn-quiet" onClick={() => appStore.getState().loadTrips()}>{t.retry}</button></div>
        ) : !trips ? (
          <p className="muted panel-loading" aria-busy="true">{t.loading}</p>
        ) : trips.length === 0 ? (
          <div className="panel-empty"><p>{t.empty}</p><p className="muted">{t.hint}</p></div>
        ) : (
          <>
            <Stats trips={trips} t={t} />
            <TripList trips={trips} t={t} activeId={selectedId} onHover={phone ? () => {} : setHovered} />
          </>
        )}
      </>
    );
  }

  return (
    <div className="home">
      <Sheet phone={phone} lowerKey={selectedId} label={selected?.title ?? t.panel}>{body}</Sheet>
      {tiles !== undefined ? (
        <Globe
          trips={trips ?? []} selectedId={selectedId ?? hovered} theme={theme} tilesUrl={tiles} focus={focus} inset={inset}
          onSelectTrip={(id) => go(`#/trip/${id}`)}
          onSelectStep={(tripId, id) => {
            const s = trips?.find((x) => x.id === tripId)?.steps.find((x) => x.id === id);
            if (tripId !== selectedId) { setStep({ tripId, id }); go(`#/trip/${tripId}`); } // the route change flies to the whole trip
            else if (s) showStep(tripId, s);
          }}
        />
      ) : <div className="globe" />}
    </div>
  );
}
