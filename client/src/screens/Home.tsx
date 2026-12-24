import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sheet, usePhone } from '../components/Sheet.tsx';
import { count, dateRange, yearOf } from '../format.ts';
import { localToday, nextTrip } from '../countdown.ts';
import { onThisDay } from '../onThisDay.ts';
import { favoriteSteps, favoriteTrips, Heart, type Favorite } from '../favorites.tsx';
import { nameOf, useCountryList } from '../countries.ts';
import { stepName } from '../editing.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { GlobeView, type Focus } from '../map/globeView.ts';
import { go, replace, useRoute } from '../nav.ts';
import { appStore, selectTrips, selectTripsFailed, useApp, useMe } from '../store.ts';
import type { MemberSummary, Step, Trip } from '../types.ts';
import { statsOf } from '../../../server/src/stats.ts';
import { recapYears } from '../recap.ts';
import { REPLAY_END_MS, REPLAY_STEP_MS, replayTrips, replayZoom } from '../replay.ts';
import { NewTrip } from './NewTrip.tsx';
import { TripEditor, type Placing } from './TripEditor.tsx';
import { TripPanel } from './TripPanel.tsx';
import { Avatar } from '../components/Avatar.tsx';
import { MemberWishes } from '../components/MemberWishes.tsx';
import { Compare } from '../components/Compare.tsx';
import { Badges } from '../components/Badges.tsx';
import { DieIcon } from '../components/DieIcon.tsx';
import { useWishes, wishedCodes, wishStore } from '../wishes.ts';

const M = msgs(
  {
    title: 'Mon globe', panel: 'Voyages', loading: 'Chargement des voyages', failed: 'Les voyages n’ont pas pu être chargés.', retry: 'Réessayer',
    empty: 'Ton globe est vide pour l’instant.', hint: 'Ajoute un voyage : il sera tracé sur le globe.', fromImmich: 'Ou retrouve tes voyages dans tes photos Immich',
    countries: (_n: number) => 'pays', trips: (n: number) => (n > 1 ? 'voyages' : 'voyage'),
    planned: 'prévu', newTrip: 'Voyage', draw: 'Au hasard', drawLabel: 'Tirer une destination au sort', notFound: 'Ce voyage n’existe pas ou plus.',
    pickNew: (n: number, touch: boolean) => `${touch ? 'Touche' : 'Clique sur'} le globe là où va l’étape ${n}.`,
    pickMove: (name: string, touch: boolean) => `${touch ? 'Touche' : 'Clique sur'} le globe là où va « ${name} ».`,
    cancel: 'Annuler',
    next: 'Prochain voyage', daysLeft: (n: number) => (n === 1 ? 'Demain' : `J-${n}`), daysLeftLabel: (n: number) => (n === 1 ? 'demain' : `dans ${n} jours`),
    thisDay: (years: number) => (years === 1 ? 'Ce jour-là, il y a 1 an' : `Ce jour-là, il y a ${years} ans`),
    thisDayLabel: (years: number, place: string) => `Il y a ${years} ${years === 1 ? 'an' : 'ans'}, tu étais ici : ${place}`,
    favs: 'Coups de cœur', favsOn: 'Le globe ne montre que les coups de cœur', favsLabel: (n: number) => `Coups de cœur : ne montrer que ces ${n > 1 ? `${n} étapes` : 'étape'} sur le globe`,
    recap: (year: number) => `Rétrospective ${year}`, members: 'Membres', globeOf: (pseudo: string) => `Globe de ${pseudo}`, emptyOf: (pseudo: string) => `${pseudo} n’a pas encore de voyage.`,
  },
  {
    title: 'My globe', panel: 'Trips', loading: 'Loading trips', failed: 'The trips could not be loaded.', retry: 'Try again',
    empty: 'Your globe is empty for now.', hint: 'Add a trip: it will be drawn on the globe.', fromImmich: 'Or find your trips in your Immich photos',
    countries: (n) => (n === 1 ? 'country' : 'countries'), trips: (n) => (n === 1 ? 'trip' : 'trips'),
    planned: 'planned', newTrip: 'Trip', draw: 'Pick for me', drawLabel: 'Draw a destination at random', notFound: 'This trip does not exist (any more).',
    pickNew: (n, touch) => `${touch ? 'Tap' : 'Click on'} the globe where step ${n} goes.`,
    pickMove: (name, touch) => `${touch ? 'Tap' : 'Click on'} the globe where “${name}” goes.`,
    cancel: 'Cancel',
    next: 'Next trip', daysLeft: (n) => (n === 1 ? 'Tomorrow' : `D-${n}`), daysLeftLabel: (n) => (n === 1 ? 'tomorrow' : `in ${n} days`),
    thisDay: (years) => (years === 1 ? 'On this day, 1 year ago' : `On this day, ${years} years ago`),
    thisDayLabel: (years, place) => `${years} ${years === 1 ? 'year' : 'years'} ago, you were here: ${place}`,
    favs: 'Favourites', favsOn: 'The globe shows the favourites only', favsLabel: (n) => `Favourites: show only ${n === 1 ? 'this step' : `these ${n} steps`} on the globe`,
    recap: (year) => `${year} in review`, members: 'Members', globeOf: (pseudo) => `${pseudo}’s globe`, emptyOf: (pseudo) => `${pseudo} has no trips yet.`,
  },
);
type T = typeof M.fr;

const STEP_ZOOM = 8;
/** How many of one's coming trips have their organizer read ahead, for offline use. */
const OFFLINE_ORGANIZERS = 8;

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

/** The home's countdown: one's next dated trip and the days left before it starts. */
function Countdown({ trips, t, onHover }: { trips: Trip[]; t: T; onHover(id: number | null): void }) {
  const next = nextTrip(trips, localToday());
  if (!next) return null;
  const { trip, days } = next;
  return (
    <a className="countdown" href={`#/trip/${trip.id}`} aria-label={`${t.next} : ${trip.title}, ${t.daysLeftLabel(days)}`} onMouseEnter={() => onHover(trip.id)} onMouseLeave={() => onHover(null)}>
      <span className="countdown-days" aria-hidden="true">{t.daysLeft(days)}</span>
      <span className="countdown-text">
        <span className="countdown-label">{t.next}</span>
        <span className="countdown-title">{trip.title}</span>
        <span className="countdown-when">{dateRange(trip.startDate, trip.endDate)}</span>
      </span>
    </a>
  );
}

/** "On this day": the steps of past trips one was at on today's date; each card opens its trip on that step. */
function ThisDay({ trips, t, onHover }: { trips: Trip[]; t: T; onHover(id: number | null): void }) {
  const today = localToday();
  const memories = useMemo(() => onThisDay(trips, today), [trips, today]);
  return (
    <>
      {memories.map(({ trip, step, years }) => (
        <a key={step.id} className="countdown this-day" href={`#/trip/${trip.id}?step=${step.id}`} aria-label={`${t.thisDayLabel(years, step.name)} (${trip.title})`} onMouseEnter={() => onHover(trip.id)} onMouseLeave={() => onHover(null)}>
          <span className="countdown-days" aria-hidden="true">{Number(yearOf(today)) - years}</span>
          <span className="countdown-text">
            <span className="countdown-label">{t.thisDay(years)}</span>
            <span className="countdown-title">{step.name}</span>
            <span className="countdown-when">{trip.title}</span>
          </span>
        </a>
      ))}
    </>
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

/** The favourite steps, one row each (the place, then its country and trip): a row opens its trip on that step. */
function FavList({ favs, t, base, onHover }: { favs: Favorite[]; t: T; base: string; onHover(id: number | null): void }) {
  const lang = useLang();
  const { byCode } = useCountryList();
  return (
    <ul className="trips favs" aria-label={t.favs} onMouseLeave={() => onHover(null)}>
      {favs.map(({ trip, step }) => {
        const country = step.countryCode ? byCode.get(step.countryCode) : undefined;
        const year = trip.startDate ? yearOf(trip.startDate) : null;
        return (
          <li key={step.id}>
            <a className="trip-row fav-row" href={`${base}/trip/${trip.id}?step=${step.id}`} onMouseEnter={() => onHover(trip.id)} onFocus={() => onHover(trip.id)} onBlur={() => onHover(null)}>
              <Heart on />
              <span className="fav-text">
                <span className="trip-name">{step.name}</span>
                <span className="fav-sub">{country && <>{nameOf(country, lang)} · </>}{trip.title}</span>
              </span>
              {year && <span className="trip-year">{year}</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Over the globe while placing a step: what to do, and a way out (Escape works too). */
function PlaceHint({ text, onCancel }: { text: string; onCancel(): void }) {
  const t = useT(M);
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
 * The globe itself is the session's one map (map/Stage.tsx): this screen says what it shows, through <GlobeView>.
 */
export function Home({ owner }: { owner?: MemberSummary }) {
  const t = useT(M);
  const me = useMe();
  const lang = useLang();
  const route = useRoute();
  const phone = usePhone();
  const ownerId = owner?.userId ?? null;
  const base = owner ? `#/u/${owner.userId}` : '#';
  // Each owner's trips have their own slot in the store: never another person's trips under this name.
  // Loaded before, they show at once and a fresh copy is asked behind them.
  const trips = useApp(selectTrips(ownerId));
  const failed = useApp(selectTripsFailed(ownerId));
  const [hovered, setHovered] = useState<number | null>(null);
  const [step, setStep] = useState<{ tripId: number; id: number } | null>(null);
  // the editor's state that the globe also needs
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [renameId, setRenameId] = useState<number | null>(null);
  // bumped when a trip's photos are opened: on a phone the sheet rises for them
  const [raisePhotos, setRaisePhotos] = useState(0);

  const selectedId = route.name === 'trip' || route.name === 'edit' || route.name === 'memberTrip' ? route.id : null;
  // The route says which trip is open; the globe flies to it on arrival and whenever it changes.
  const [focus, setFocus] = useState<Focus>(() => (selectedId === null ? null : { tripId: selectedId }));
  const selected = trips?.find((x) => x.id === selectedId) ?? null;
  const editing = !owner && route.name === 'edit' && selected !== null && selected.userId === me.userId ? selected : null;
  const creating = !owner && route.name === 'new';

  useEffect(() => { void appStore.getState().loadTrips(owner?.userId); }, [owner?.userId]);
  // My trips to come or under way: their organizers are read now, so the device has a copy to show without a network.
  useEffect(() => {
    if (owner || !trips || !navigator.onLine) return;
    for (const t of trips.filter((x) => x.userId === me.userId && x.state !== 'done').slice(0, OFFLINE_ORGANIZERS)) void appStore.getState().loadOrganizer(t.id);
  }, [owner, trips, me.userId]);
  // Wished countries, stippled on the globe: mine, or the member's.
  const wishes = useWishes((s) => (owner ? s.of[owner.userId] : s.mine));
  const wished = useMemo(() => wishedCodes(wishes), [wishes]);
  useEffect(() => { if (!owner) void wishStore.getState().loadMine(); }, [owner]);
  const shownId = useRef(selectedId);
  useEffect(() => {
    if (shownId.current === selectedId) return; // on arrival: already in `focus`
    shownId.current = selectedId;
    setHovered(null);
    setOpenId(null);
    setRaisePhotos(0);
    if (selectedId !== null) setFocus({ tripId: selectedId });
  }, [selectedId]);
  // Replaying the open trip: how many of its steps the globe has drawn so far (null: not replaying).
  const [replay, setReplay] = useState<number | null>(null);
  useEffect(() => { setReplay(null); }, [selectedId, route.name]);
  useEffect(() => {
    if (replay === null || !selected) return;
    const s = selected.steps[replay - 1];
    if (!s) { setReplay(null); return; }
    setStep({ tripId: selected.id, id: s.id });
    setFocus({ lat: s.lat, lng: s.lng, zoom: replayZoom(selected.steps[replay - 2], s) });
    const last = replay >= selected.steps.length;
    // after the last step, the whole trip again
    const timer = setTimeout(() => { if (last) { setReplay(null); setFocus({ tripId: selected.id }); } else setReplay(replay + 1); }, last ? REPLAY_END_MS : REPLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [replay, selected?.id]);
  const shownTrips = useMemo(() => (trips && replay !== null && selectedId !== null ? replayTrips(trips, selectedId, replay) : trips), [trips, replay, selectedId]);
  // Favourites: the steps marked with a heart; the filter leaves only them on the globe (and in the list) while no trip is open.
  const favs = useMemo(() => favoriteSteps(trips ?? []), [trips]);
  const [favOnly, setFavOnly] = useState(false);
  const filtering = favOnly && favs.length > 0;
  const onlyFavs = filtering && selectedId === null && !creating;
  const globeTrips = useMemo(() => (onlyFavs && shownTrips ? favoriteTrips(shownTrips) : shownTrips), [onlyFavs, shownTrips]);
  // Leaving the editor (or switching trips) ends placing.
  useEffect(() => { setPlacing(null); }, [selectedId, route.name]);

  const fly = (at: { lat: number; lng: number }) => setFocus({ lat: at.lat, lng: at.lng, zoom: STEP_ZOOM });
  const showStep = (tripId: number, s: Step) => { setStep({ tripId, id: s.id }); fly(s); };
  const openStep = (s: Step | null) => { setOpenId(s?.id ?? null); if (s) fly(s); };
  // A link to a trip may name one of its steps (`?step=`, the "on this day" card, a favourite): the trip opens on it.
  const wantStep = route.name === 'trip' || route.name === 'memberTrip' ? route.step ?? null : null;
  useEffect(() => {
    const s = wantStep === null ? undefined : selected?.steps.find((x) => x.id === wantStep);
    if (selected && s) showStep(selected.id, s);
  }, [wantStep, selected?.id]);
  const cancelPlacing = useCallback(() => setPlacing(null), []);

  const pick = async (lat: number, lng: number) => {
    const p = placing;
    if (!editing || !p) return;
    setPlacing(null);
    const store = appStore.getState();
    if (p.kind === 'move') { store.updateStep(editing.id, p.stepId, { lat, lng }); return; }
    const updated = await store.addStep(editing.id, { name: stepName(editing.steps.length + store.pendingSteps(editing.id), lang), lat, lng });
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
        ? <TripPanel trip={selected} stepId={step?.tripId === selected.id ? step.id : null} onStep={(s) => showStep(selected.id, s)} onRaise={() => setRaisePhotos((n) => n + 1)}
            replaying={replay !== null} onReplay={() => { if (replay !== null) { setReplay(null); setFocus({ tripId: selected.id }); } else setReplay(1); }} backHref={owner ? base : '#/'} globeOf={owner?.userId ?? me.userId}
            onLeave={!owner && selected.userId !== me.userId ? () => { replace('#/'); void appStore.getState().leaveTrip(selected.id); } : undefined}
            own={!owner && selected.userId === me.userId}
            onCopy={owner ? async () => { const made = await appStore.getState().copyTrip(selected.id); if (made) go(`#/trip/${made.id}/edit`); } : undefined}
            onEdit={!owner && selected.userId === me.userId ? () => go(`#/trip/${selected.id}/edit`) : undefined} />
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
          <div className="panel-empty">{owner ? <p>{t.emptyOf(owner.pseudo)}</p> : <><p>{t.empty}</p><p className="muted">{t.hint}</p><a className="link" href="#/import">{t.fromImmich}</a></>}</div>
        ) : (
          <>
            <Stats trips={trips} t={t} />
            {!owner && recapYears(trips).length > 0 && <a className="link recap-link" href="#/recap">{t.recap(recapYears(trips)[0])}</a>}
            {favs.length > 0 && (
              <p className="fav-filter">
                <button type="button" className="chip fav-chip" aria-pressed={filtering} aria-label={t.favsLabel(favs.length)} onClick={() => { setHovered(null); setFavOnly(!filtering); if (!filtering) setFocus({ fit: favs.map((f) => f.step) }); }}>
                  <Heart on={filtering} />{t.favs}<span className="count">{favs.length}</span>
                </button>
                {filtering && <span className="sr" role="status">{t.favsOn}</span>}
              </p>
            )}
            {filtering ? <FavList favs={favs} t={t} base={base} onHover={phone ? () => {} : setHovered} /> : (
              <>
                {!owner && <Countdown trips={trips} t={t} onHover={phone ? () => {} : setHovered} />}
                {!owner && <ThisDay trips={trips} t={t} onHover={phone ? () => {} : setHovered} />}
                <TripList trips={trips} t={t} base={base} activeId={selectedId} onHover={phone ? () => {} : setHovered} />
              </>
            )}
          </>
        )}
        {trips && trips.length > 0 && <Badges trips={trips} />}
        {owner && trips && <Compare pseudo={owner.pseudo} trips={trips} />}
        {owner && <MemberWishes userId={owner.userId} pseudo={owner.pseudo} />}
      </>
    );
  }

  // On a phone the editor needs room: the sheet rises for it, and lowers while a step is being placed on the globe.
  const lowerKey = `${selectedId}:${placing ? 'placing' : ''}:${replay !== null ? 'replay' : ''}`;
  const raiseKey = (editing || creating) && !placing ? `${route.name}:${selectedId}` : raisePhotos ? `photos:${raisePhotos}` : null;

  return (
    <div className="home" data-placing={placing ? 'true' : undefined}>
      {!owner && route.name === 'home' && <a className="btn draw-fab" href="#/draw" title={t.drawLabel}><DieIcon />{t.draw}</a>}
      <Sheet phone={phone} lowerKey={lowerKey} raiseKey={raiseKey} label={selected?.title ?? (owner ? t.globeOf(owner.pseudo) : t.panel)}>{body}</Sheet>
      <GlobeView
        owner={ownerId} trips={globeTrips} stepsOnly={onlyFavs} selectedId={selectedId ?? hovered} focus={focus} wished={wished}
        onPick={placing && editing ? pick : undefined}
        onSelectTrip={(id) => go(`${base}/trip/${id}`)}
        onSelectStep={(tripId, id) => {
          const s = trips?.find((x) => x.id === tripId)?.steps.find((x) => x.id === id);
          if (tripId !== selectedId) { setStep({ tripId, id }); go(`${base}/trip/${tripId}`); } // the route change flies to the whole trip
          else if (s && editing) openStep(s);
          else if (s) showStep(tripId, s);
        }}
      />
      {/* the globe's column: the map is drawn behind it by the stage, what goes over it is drawn here */}
      <div className="globe-slot">
        {placing && editing && (
          <PlaceHint onCancel={cancelPlacing} text={placing.kind === 'new' ? t.pickNew(editing.steps.length + appStore.getState().pendingSteps(editing.id) + 1, phone) : t.pickMove(movingName ?? '', phone)} />
        )}
      </div>
    </div>
  );
}
