// Import from Immich: the member gives their Immich address, an API key and where they live; the server reads
// the time and place of their photos and proposes trips; the member keeps, renames and merges them, then imports.
// The proposals are drawn on the session's one globe (through <GlobeView>), the one being looked at in colour.
//
// The API key lives in this screen's state only, from typing to sending: it is cleared as soon as the scan
// request is sent, and never goes to the store, the address, the device's storage or a message.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { PlaceSearch } from '../components/PlaceSearch.tsx';
import { Sheet, usePhone } from '../components/Sheet.tsx';
import { count, dateRange } from '../format.ts';
import {
  acceptPayload, firstToShow, globeTrips, homeTrips, immichOrigin, mergeWithNext, pollDelay, reconcile, rename, routeLine, scanShare, split,
  tickAll, toggle, viewOf, type Entry,
} from '../import.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { GlobeView, type Focus } from '../map/globeView.ts';
import { go } from '../nav.ts';
import { appStore, useMe } from '../store.ts';
import type { ImportProposal, ImportState, Place } from '../types.ts';

const M = msgs(
  {
    back: 'Réglages', kicker: 'Import depuis Immich', panel: 'Import depuis Immich',
    title: 'Tes voyages sont déjà dans tes photos.',
    lede: 'Globrr lit la date et le lieu de tes photos Immich et te propose les voyages qu’il y trouve. Rien n’est créé sans ton accord.',
    url: 'Adresse de ton Immich', urlBad: 'Une adresse en https://, par exemple https://immich.example.com.',
    key: 'Clé d’API', keyMissing: 'Colle ici une clé d’API créée dans Immich.', where: 'Où la créer ?', hideHelp: 'Masquer l’aide',
    help1: 'Dans Immich, ouvre Paramètres du compte, puis Clés d’API.', help2: 'Crée une nouvelle clé et coche une seule permission :', help3: 'Copie la clé et colle-la ici.',
    notKept: 'La clé ne sert que le temps de la lecture : Globrr ne l’enregistre nulle part.',
    homes: 'Chez toi', addHome: 'Ajouter un domicile', homePlaceholder: 'Ta ville', anotherHome: 'Un autre domicile (jusqu’à 5)',
    removeHome: (name: string) => `Retirer ${name}`, homesMissing: 'Ajoute au moins un domicile : les voyages sont ce qui s’en éloigne.',
    homesAlso: 'Ajoute aussi les lieux où tu séjournes souvent (famille, résidence secondaire) : ils ne compteront pas comme des voyages.',
    away: (km: string) => `Une photo prise à plus de ${km} km de chez toi compte comme un voyage.`,
    adjust: 'Ajuster', awayLabel: 'Loin de chez toi à partir de', awayHint: 'Plus court : les escapades proches comptent aussi.',
    search: 'Chercher mes voyages', sending: 'Envoi…',
    reading: 'Lecture de ta photothèque', starting: 'Connexion à Immich…',
    read: (n: number) => (n > 1 ? 'photos lues' : 'photo lue'), of: (n: string) => `sur ${n}`,
    readingNote: 'Tu peux quitter cet écran : la lecture continue, et tes voyages t’attendront ici pendant une heure.',
    stop: 'Arrêter', progress: 'Photos lues',
    found: (n: number) => (n === 0 ? 'Aucun voyage trouvé' : n > 1 ? `${n} voyages trouvés` : '1 voyage trouvé'),
    inPhotos: (n: string) => `dans ${n} photos`, pick: 'Coche ceux à garder.',
    noneHint: 'Aucune série de photos loin de chez toi. Essaie une distance plus courte, ou vérifie que tes photos ont un lieu.',
    again: 'Nouvelle recherche', selected: (n: number, of: number) => `${n} sur ${of} cochés`,
    importN: (n: number) => (n > 1 ? `Importer ${n} voyages` : n === 1 ? 'Importer 1 voyage' : 'Importer'), importing: 'Import…',
    all: 'Tout cocher', none: 'Tout décocher',
    keep: (title: string) => `Garder « ${title} »`, rename: 'Titre du voyage',
    days: (n: number) => (n > 1 ? `${n} jours` : '1 jour'), photos: (n: number) => (n > 1 ? `${count(n)} photos` : '1 photo'),
    minor: 'Courte sortie', overlaps: 'Déjà sur ton globe',
    merge: 'Fusionner', mergeLabel: (a: string, b: string) => `Fusionner « ${a} » avec « ${b} »`,
    merged: (n: number) => `${n} voyages réunis`, split: 'Séparer',
    added: (n: number) => (n > 1 ? `${n} voyages ajoutés à ton globe.` : '1 voyage ajouté à ton globe.'),
    loading: 'Chargement', down: 'Globrr ne répond pas pour le moment.', retry: 'Réessayer',
    previewing: (title: string) => `Sur le globe : ${title}`,
    lost: 'Connexion perdue, nouvelle tentative…', expired: 'Ces propositions ont expiré : relance une recherche.',
    backToList: 'Revenir aux voyages trouvés',
    skipped: (n: number) => (n > 1 ? `${n} mois étaient trop volumineux pour être lus : leurs photos ne sont pas dans ces voyages.` : '1 mois était trop volumineux pour être lu : ses photos ne sont pas dans ces voyages.'),
    tickYear: (y: string) => `Tout cocher en ${y}`, untickYear: (y: string) => `Tout décocher en ${y}`, tick: 'Cocher', untick: 'Décocher',
  },
  {
    back: 'Settings', kicker: 'Import from Immich', panel: 'Import from Immich',
    title: 'Your trips are already in your photos.',
    lede: 'Globrr reads the date and place of your Immich photos and suggests the trips it finds there. Nothing is created until you say so.',
    url: 'Your Immich address', urlBad: 'An https:// address, for example https://immich.example.com.',
    key: 'API key', keyMissing: 'Paste an API key created in Immich here.', where: 'Where do I get one?', hideHelp: 'Hide the help',
    help1: 'In Immich, open Account Settings, then API Keys.', help2: 'Create a new key and tick a single permission:', help3: 'Copy the key and paste it here.',
    notKept: 'The key is only used while your library is read: Globrr never saves it.',
    homes: 'Where you live', addHome: 'Add a home', homePlaceholder: 'Your town', anotherHome: 'Another home (up to 5)',
    removeHome: (name) => `Remove ${name}`, homesMissing: 'Add at least one home: trips are what takes you away from it.',
    homesAlso: 'Also add places where you often stay (family, second home): they won’t count as trips.',
    away: (km) => `A photo taken more than ${km} km from home counts as a trip.`,
    adjust: 'Adjust', awayLabel: 'Away from home from', awayHint: 'Shorter: nearby getaways count too.',
    search: 'Find my trips', sending: 'Sending…',
    reading: 'Reading your library', starting: 'Connecting to Immich…',
    read: (n) => (n === 1 ? 'photo read' : 'photos read'), of: (n) => `of ${n}`,
    readingNote: 'You can leave this screen: reading goes on, and your trips will wait for you here for an hour.',
    stop: 'Stop', progress: 'Photos read',
    found: (n) => (n === 0 ? 'No trips found' : n === 1 ? '1 trip found' : `${n} trips found`),
    inPhotos: (n) => `in ${n} photos`, pick: 'Tick the ones to keep.',
    noneHint: 'No run of photos away from home. Try a shorter distance, or check that your photos have a place.',
    again: 'New search', selected: (n, of) => `${n} of ${of} ticked`,
    importN: (n) => (n === 1 ? 'Import 1 trip' : n > 1 ? `Import ${n} trips` : 'Import'), importing: 'Importing…',
    all: 'Tick all', none: 'Untick all',
    keep: (title) => `Keep “${title}”`, rename: 'Trip title',
    days: (n) => (n === 1 ? '1 day' : `${n} days`), photos: (n) => (n === 1 ? '1 photo' : `${count(n)} photos`),
    minor: 'Short outing', overlaps: 'Already on your globe',
    merge: 'Merge', mergeLabel: (a, b) => `Merge “${a}” with “${b}”`,
    merged: (n) => `${n} trips merged`, split: 'Split',
    added: (n) => (n === 1 ? '1 trip added to your globe.' : `${n} trips added to your globe.`),
    loading: 'Loading', down: 'Globrr is not responding right now.', retry: 'Try again',
    previewing: (title) => `On the globe: ${title}`,
    lost: 'Connection lost, trying again…', expired: 'These proposals have expired: search again.',
    backToList: 'Back to the trips found',
    skipped: (n) => (n === 1 ? '1 month was too large to read: its photos are not in these trips.' : `${n} months were too large to read: their photos are not in these trips.`),
    tickYear: (y) => `Tick all of ${y}`, untickYear: (y) => `Untick all of ${y}`, tick: 'Tick', untick: 'Untick',
  },
);
type T = typeof M.fr;

/** The globe's slot for this screen: not a member's id, so the camera of one's own globe is kept for the way back. */
const IMPORT_OWNER = -1;
/** Keyboard focus moving through the rows: the globe follows once it settles. */
const FOCUS_LOOK_MS = 200;
/**
 * Chromium and Safari mask a text field with `-webkit-text-security`: the key is then not a password field, which
 * keeps password managers from offering to save it. Elsewhere, a password field (masked, `autocomplete=off`).
 */
const MASK_TEXT = typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');
const MAX_HOMES = 5;
const AWAY_CHOICES = [50, 100, 200, 500];
const DEFAULT_AWAY = 100;
const HOME_ZOOM = 4.5;

type Home = Pick<Place, 'name' | 'lat' | 'lng'>;
/**
 * What the screen keeps while the app is open, so leaving and coming back finds it as it was (never the key).
 * The proposals themselves are the server's (kept an hour); the choices made on them are kept here.
 */
const kept: { url: string; homes: Home[]; awayKm: number; state: ImportState | null; entries: Entry[] } = {
  url: '', homes: [], awayKm: DEFAULT_AWAY, state: null, entries: [],
};

type Problem = { url?: boolean; key?: boolean; homes?: boolean };

const Icon = {
  home: <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2.5 7.2 8 2.8l5.5 4.4V13a.5.5 0 0 1-.5.5H9.6V10H6.4v3.5H3a.5.5 0 0 1-.5-.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>,
  close: <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  lock: <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M5.3 7V5.2a2.7 2.7 0 0 1 5.4 0V7" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>,
  check: <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.4 2.9 2.8 6.1-6.4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  merge: <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 2.5v3.2c0 1.6 4 2.4 4 4.3v3.5M12 2.5v3.2c0 1.6-4 2.4-4 4.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="m5.6 11.6 2.4 2.4 2.4-2.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  alert: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 4.6v4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /><circle cx="8" cy="11.2" r="1" fill="currentColor" /></svg>,
  back: <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  chevron: <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>,
};
const Back = ({ t }: { t: T }) => (
  <a className="back" href="#/settings"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
);

/** Keeps `el` in view inside the panel only (scrollIntoView would also move the clipped globe screen). */
function revealInPanel(el: HTMLElement | null) {
  const body = el?.closest('.panel-body');
  if (!el || !body) return;
  const r = el.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  const top = b.top + 72; // the sticky bar
  if (r.top < top) body.scrollTop -= top - r.top + 8;
  else if (r.bottom > b.bottom - 16) body.scrollTop += r.bottom - b.bottom + 16;
}

export function Import() {
  const t = useT(M);
  const lang = useLang();
  const me = useMe();
  const phone = usePhone();
  const [state, setState] = useState<ImportState | null>(kept.state);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [down, setDown] = useState(false);
  /** reads are failing while a state is shown: it stays, and reading goes on */
  const [lost, setLost] = useState(false);
  /** the proposals seen here are gone from the server (an hour passed, or another device imported them) */
  const [expired, setExpired] = useState(false);
  /** a scan sent from this screen failed (not one found failed on arrival): the form may move the focus */
  const [freshFailure, setFreshFailure] = useState(false);
  /** "New search": the form over proposals that are still kept on the server (a new scan replaces them) */
  const [newSearch, setNewSearch] = useState(false);
  /** bumped to read the state again (a scan just started, a retry) */
  const [reads, setReads] = useState(0);
  const [entries, setEntries] = useState<Entry[]>(() => (kept.state ? reconcile(kept.entries, kept.state.proposals) : []));
  const [focus, setFocus] = useState<Focus>(null);
  const [lowered, setLowered] = useState(0);

  // Read the state, then again every 1.5 s while the scan runs: one request at a time, stopped when leaving,
  // paused while the page is hidden. A failed read with a state on screen keeps it and tries again (3 s, then 6 s).
  // Read again when the language changes, so the titles and messages written by the server follow it.
  useEffect(() => {
    let alive = true;
    let timer = 0;
    let failures = 0;
    let busy = false;
    /** a read is due but waits for the page to be shown again */
    let due = false;
    const later = (ms: number) => { clearTimeout(timer); timer = window.setTimeout(read, ms); };
    async function read() {
      if (!alive || busy) return;
      if (document.hidden) { due = true; return; }
      due = false;
      busy = true;
      try {
        const s = await api.importState();
        if (!alive) return;
        failures = 0;
        const before = stateRef.current;
        if (before?.status === 'done' && s.status === 'none') setExpired(true);
        if (before?.status === 'running' && s.status === 'failed') setFreshFailure(true);
        kept.state = s;
        setState(s);
        setDown(false);
        setLost(false);
        setEntries((e) => (kept.entries = reconcile(e, s.proposals)));
        if (s.status === 'running') later(pollDelay(0));
      } catch {
        if (!alive) return;
        failures++;
        if (stateRef.current) { setLost(true); later(pollDelay(failures)); } else setDown(true);
      } finally {
        busy = false;
      }
    }
    const onShown = () => { if (!document.hidden && due) void read(); };
    document.addEventListener('visibilitychange', onShown);
    void read();
    return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onShown); };
  }, [reads, lang]);

  const update = useCallback((fn: (e: Entry[]) => Entry[]) => setEntries((e) => (kept.entries = fn(e))), []);
  const phase = !state ? (down ? 'down' : 'loading') : state.status === 'running' ? 'running' : state.status === 'done' && !newSearch ? 'done' : 'form';

  // the homes as typed on the form (kept for a new search)
  const [homes, setHomesState] = useState<Home[]>(kept.homes);
  const setHomes = (h: Home[]) => { kept.homes = h; setHomesState(h); };

  const byId = useMemo(() => new Map((state?.proposals ?? []).map((p) => [p.id, p])), [state]);
  const [preview, setPreview] = useState<string | null>(null);
  const index = (key: string | null) => (key === null ? -1 : entries.findIndex((e) => e.key === key));
  const trips = useMemo(
    () => (phase === 'done' ? globeTrips(entries, byId, lang, me.userId, preview) : homeTrips(homes, me.userId)),
    [phase, entries, byId, lang, me.userId, homes, preview],
  );

  const look = (key: string, fly = true) => {
    setPreview(key);
    const i = index(key);
    if (fly && i >= 0) setFocus({ tripId: i + 1 });
  };
  // Keyboard focus walking down the list: fly once it rests on a row.
  const focusTimer = useRef(0);
  useEffect(() => () => clearTimeout(focusTimer.current), []);
  const lookSoon = (key: string) => { clearTimeout(focusTimer.current); focusTimer.current = window.setTimeout(() => look(key), FOCUS_LOOK_MS); };
  const lookNow = (key: string) => { clearTimeout(focusTimer.current); look(key); };
  // Results arrived (or found again): the newest trip kept is shown first.
  // Back on the list from a new search: the globe goes back to the trip looked at. Leaving the list for the form:
  // to the home, which is all the globe then shows.
  const shownFirst = useRef(false);
  useEffect(() => {
    if (phase !== 'done') {
      const home = homes.at(-1);
      if (shownFirst.current && phase === 'form' && home) setFocus({ lat: home.lat, lng: home.lng, zoom: HOME_ZOOM });
      shownFirst.current = false;
      return;
    }
    if (shownFirst.current || !entries.length) return;
    shownFirst.current = true;
    const first = firstToShow(entries);
    if (preview !== null && index(preview) >= 0) look(preview);
    else if (first) look(first);
  }, [phase, entries]);
  // A previewed row merged or split away: keep looking at what replaced it.
  useEffect(() => {
    if (preview !== null && index(preview) < 0) setPreview(entries.find((e) => e.ids.some((id) => preview.split('+').includes(id)))?.key ?? null);
  }, [entries]);

  const selectedIndex = index(preview);
  const fromGlobe = (tripId: number) => {
    const e = entries[tripId - 1];
    if (phase !== 'done' || !e) return;
    look(e.key);
    requestAnimationFrame(() => revealInPanel(document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(e.key)}"]`)));
  };

  let body;
  if (phase === 'loading') body = <p className="muted panel-loading" aria-busy="true">{t.loading}</p>;
  else if (phase === 'down') {
    body = (
      <div className="imp">
        <div className="trip-bar"><Back t={t} /></div>
        <div className="panel-empty"><p>{t.down}</p><button type="button" className="btn btn-quiet" onClick={() => setReads((n) => n + 1)}>{t.retry}</button></div>
      </div>
    );
  } else if (phase === 'running') {
    body = <Running t={t} state={state!} lost={lost} onStop={async () => {
      await api.dropImport().catch(() => {});
      setReads((n) => n + 1);
    }} />;
  } else if (phase === 'done') {
    body = (
      <Proposals
        t={t} state={state!} entries={entries} update={update} byId={byId} preview={preview} lost={lost}
        onLook={(key, how) => {
          if (how === 'focus') { if (key !== preview) lookSoon(key); return; }
          lookNow(key);
          if (how === 'tap' && phone) setLowered((n) => n + 1);
        }}
        // the job stays on the server until a new scan replaces it: Back returns to this list
        onAgain={() => setNewSearch(true)}
        onImport={async () => {
          const { items } = acceptPayload(entries, byId, lang);
          if (!items.length) return false;
          const created = await appStore.getState().importTrips(items, me.userId);
          if (created === null) { setReads((n) => n + 1); return false; }
          appStore.getState().notify(t.added(created));
          go('#/');
          return true;
        }}
      />
    );
  } else {
    body = (
      <ScanForm
        t={t} failed={state?.status === 'failed' ? state.message : null} errorCode={state?.error ?? null} focusError={freshFailure}
        expired={expired && state?.status === 'none'} lost={lost}
        onBack={newSearch && state?.status === 'done' ? () => setNewSearch(false) : undefined}
        homes={homes} setHomes={(h, added) => { setHomes(h); if (added) setFocus({ lat: added.lat, lng: added.lng, zoom: HOME_ZOOM }); }}
        onStarted={(s) => { kept.state = s; setState(s); setNewSearch(false); setExpired(false); setFreshFailure(false); setReads((n) => n + 1); }}
      />
    );
  }

  return (
    <div className="home import">
      <Sheet phone={phone} lowerKey={`${phase}:${lowered}`} raiseKey={phase === 'form' || phase === 'done' ? phase : null} label={t.panel} keepScroll={phase === 'done'}>{body}</Sheet>
      <GlobeView
        owner={IMPORT_OWNER} trips={trips} focus={focus}
        // proposals: the one looked at; before them, the last home added (named on the globe)
        selectedId={phase === 'done' ? (selectedIndex >= 0 ? selectedIndex + 1 : null) : homes.length ? homes.length : null}
        onSelectTrip={fromGlobe} onSelectStep={(tripId) => fromGlobe(tripId)}
      />
      <div className="globe-slot" />
    </div>
  );
}

/** The address, the key, the homes, and the distance under "Adjust". */
function ScanForm({ t, failed, errorCode, focusError, expired, lost, onBack, homes, setHomes, onStarted }: {
  t: T; failed: string | null; errorCode: ImportState['error']; focusError: boolean; expired: boolean; lost: boolean; onBack?(): void;
  homes: Home[]; setHomes(h: Home[], added?: Home): void; onStarted(s: ImportState): void;
}) {
  const id = useId();
  const [url, setUrlState] = useState(kept.url);
  const setUrl = (v: string) => { kept.url = v; setUrlState(v); };
  // The key: in this state only, and only until it is sent.
  const [apiKey, setApiKey] = useState('');
  const [awayKm, setAwayState] = useState(kept.awayKm);
  const setAway = (km: number) => { kept.awayKm = km; setAwayState(km); };
  const [help, setHelp] = useState(errorCode === 'unauthorized' || errorCode === 'forbidden');
  const [adjust, setAdjust] = useState(kept.awayKm !== DEFAULT_AWAY);
  const [problem, setProblem] = useState<Problem>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyField = useRef<HTMLInputElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const error = refused ?? failed;

  // The server refused the key: the help is open and the key field is where to go. The focus only moves right
  // after a scan sent from here failed, not for a failure found on arrival.
  useEffect(() => {
    if (errorCode === 'unauthorized' || errorCode === 'forbidden') setHelp(true);
    if (!focusError) return;
    if (errorCode === 'unauthorized' || errorCode === 'forbidden') keyField.current?.focus({ preventScroll: true });
    else if (errorCode === 'not_immich' || errorCode === 'unreachable' || errorCode === 'blocked' || errorCode === 'proxy') urlField.current?.focus({ preventScroll: true });
  }, [errorCode, focusError]);

  // No <form> element: password managers watch form submissions, and the key must not be offered for saving.
  const submit = async () => {
    if (busy) return;
    const origin = immichOrigin(url);
    const p: Problem = { url: !origin, key: !apiKey.trim(), homes: !homes.length };
    setProblem(p);
    if (p.url) { urlField.current?.focus(); return; }
    if (p.key) { keyField.current?.focus(); return; }
    if (p.homes) return;
    setRefused(null);
    setBusy(true);
    const sending = api.startImport({ url: origin!, apiKey: apiKey.trim(), homes: homes.map(({ lat, lng }) => ({ lat, lng })), awayKm });
    // Sent: the key leaves this screen's memory at once, whatever the answer.
    setApiKey('');
    try {
      await sending;
      onStarted({ status: 'running', done: 0, total: null, error: null, message: null, skippedMonths: 0, proposals: [] });
    } catch (err) {
      setRefused(err instanceof ApiError ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div
      className="imp imp-form" role="group" aria-labelledby={`${id}-title`}
      onKeyDown={(e) => {
        // Enter in a text field sends, as a form would (the place search keeps its own Enter)
        const el = e.target as HTMLElement;
        if (e.key === 'Enter' && el instanceof HTMLInputElement && el.type !== 'search' && !e.defaultPrevented) { e.preventDefault(); void submit(); }
      }}
    >
      <div className="trip-bar">
        {onBack ? <button type="button" className="back back-btn" onClick={onBack}>{Icon.back}{t.backToList}</button> : <Back t={t} />}
      </div>
      <p className="kicker">{t.kicker}</p>
      <h1 className="imp-title" id={`${id}-title`}>{t.title}</h1>
      <p className="imp-lede">{t.lede}</p>

      {expired && !error && <p className="imp-note" role="status">{t.expired}</p>}
      {lost && <p className="imp-lost" role="status">{t.lost}</p>}
      {error && <p className="imp-error" role="alert">{Icon.alert}<span>{error}</span></p>}

      <label className="imp-field">
        <span className="field-label">{t.url}</span>
        <input
          ref={urlField} className="field" type="url" inputMode="url" autoCapitalize="off" spellCheck={false}
          placeholder="https://immich.example.com" value={url} aria-invalid={problem.url || undefined} aria-describedby={problem.url ? `${id}-url` : undefined}
          onChange={(e) => { setUrl(e.target.value); if (problem.url) setProblem({ ...problem, url: false }); }}
        />
        {problem.url && <span id={`${id}-url`} className="imp-problem">{t.urlBad}</span>}
      </label>

      <div className="imp-field">
        <div className="imp-label-row">
          <label className="field-label" htmlFor={`${id}-key`}>{t.key}</label>
          <button type="button" className="imp-help-toggle" aria-expanded={help} aria-controls={`${id}-help`} onClick={() => setHelp(!help)}>
            {help ? t.hideHelp : t.where}{Icon.chevron}
          </button>
        </div>
        <div id={`${id}-help`} className="imp-help" hidden={!help}>
          <ol>
            <li>{t.help1}</li>
            <li><span>{t.help2} <code className="imp-perm" data-wanted={errorCode === 'forbidden' || undefined}>asset.read</code></span></li>
            <li>{t.help3}</li>
          </ol>
        </div>
        <input
          ref={keyField} id={`${id}-key`} className="field imp-key" type={MASK_TEXT ? 'text' : 'password'} data-masked={MASK_TEXT || undefined}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" data-1p-ignore="" data-lpignore="true" data-bwignore="" data-form-type="other"
          value={apiKey} aria-invalid={problem.key || undefined} aria-describedby={`${id}-kept${problem.key ? ` ${id}-keyp` : ''}`}
          onChange={(e) => { setApiKey(e.target.value); if (problem.key) setProblem({ ...problem, key: false }); }}
        />
        {problem.key && <span id={`${id}-keyp`} className="imp-problem">{t.keyMissing}</span>}
        <p id={`${id}-kept`} className="imp-hint">{Icon.lock}<span>{t.notKept}</span></p>
      </div>

      <fieldset className="imp-field imp-homes" aria-describedby={`${id}-away`}>
        <legend className="field-label">{t.homes}</legend>
        {homes.length > 0 && (
          <ul className="imp-chips">
            {homes.map((h, i) => (
              <li key={`${h.lat},${h.lng}`} className="home-chip">
                {Icon.home}<span>{h.name}</span>
                <button type="button" aria-label={t.removeHome(h.name)} onClick={() => setHomes(homes.filter((_, j) => j !== i))}>{Icon.close}</button>
              </li>
            ))}
          </ul>
        )}
        {homes.length < MAX_HOMES && (
          <div className="imp-search">
            <PlaceSearch
              label={t.addHome} placeholder={homes.length ? t.anotherHome : t.homePlaceholder}
              onChoose={(p) => {
                const h = { name: p.name, lat: p.lat, lng: p.lng };
                if (!homes.some((x) => x.lat === h.lat && x.lng === h.lng)) setHomes([...homes, h], h);
                if (problem.homes) setProblem({ ...problem, homes: false });
              }}
            />
          </div>
        )}
        {problem.homes && !homes.length && <span className="imp-problem" role="alert">{t.homesMissing}</span>}
        <p className="imp-hint">{t.homesAlso}</p>
        <p id={`${id}-away`} className="imp-hint imp-away">{t.away(count(awayKm))}</p>
      </fieldset>

      <div className="imp-adjust">
        <button type="button" className="imp-help-toggle" aria-expanded={adjust} aria-controls={`${id}-adjust`} onClick={() => setAdjust(!adjust)}>{t.adjust}{Icon.chevron}</button>
        <div id={`${id}-adjust`} className="imp-adjust-body" hidden={!adjust}>
          <div className="imp-away-row" role="group" aria-label={t.awayLabel}>
            <span className="field-label">{t.awayLabel}</span>
            <div className="imp-away-chips">
              {AWAY_CHOICES.map((km) => (
                <button key={km} type="button" className="chip" aria-pressed={awayKm === km} onClick={() => setAway(km)}>{count(km)} km</button>
              ))}
            </div>
          </div>
          <p className="imp-hint">{t.awayHint}</p>
        </div>
      </div>

      <button type="button" className="btn imp-go" disabled={busy} onClick={() => void submit()}>{busy ? t.sending : t.search}</button>
    </div>
  );
}

/** The library being read: how far, and a way to stop. */
function Running({ t, state, lost, onStop }: { t: T; state: ImportState; lost: boolean; onStop(): Promise<void> }) {
  const share = scanShare(state.done, state.total);
  const [stopping, setStopping] = useState(false);
  return (
    <div className="imp imp-running">
      <div className="trip-bar"><Back t={t} /></div>
      <p className="kicker">{t.kicker}</p>
      <h1 className="imp-title" aria-live="polite">{state.total === null ? t.starting : t.reading}</h1>
      <p className="imp-count">
        <b>{count(state.done)}</b> <span>{t.read(state.done)}</span>
        {state.total !== null && <span className="muted"> {t.of(count(state.total))}</span>}
      </p>
      <div
        className="imp-progress" role="progressbar" aria-label={t.progress} aria-valuemin={0} aria-valuemax={state.total ?? undefined}
        aria-valuenow={state.total === null ? undefined : state.done} data-unknown={share === null || undefined}
      >
        <span style={{ transform: `scaleX(${share ?? 0.3})` }} />
      </div>
      {lost ? <p className="imp-lost" role="status">{t.lost}</p> : <p className="imp-hint">{t.readingNote}</p>}
      <button
        type="button" className="btn btn-quiet btn-small" disabled={stopping}
        onClick={async () => { setStopping(true); try { await onStop(); } finally { setStopping(false); } }}
      >{t.stop}</button>
    </div>
  );
}

/** The trips found, newest first, by year: keep, rename, merge with the one below, then import. */
function Proposals({ t, state, entries, update, byId, preview, lost, onLook, onAgain, onImport }: {
  t: T; state: ImportState; entries: Entry[]; update(fn: (e: Entry[]) => Entry[]): void; byId: Map<string, ImportProposal>;
  preview: string | null; lost: boolean; onLook(key: string, how: 'click' | 'tap' | 'focus'): void; onAgain(): void; onImport(): Promise<boolean>;
}) {
  const lang = useLang();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const checked = entries.filter((e) => e.checked).length;
  const views = useMemo(() => entries.map((e) => viewOf(e, byId, lang)), [entries, byId, lang]);
  // "Tick all" leaves rows overlapping a trip already on the globe alone; "Untick all" once nothing else is left to tick
  const canTick = (rows: number[]) => rows.some((i) => !entries[i].checked && !views[i].overlaps);
  const all = entries.map((_, i) => i);
  const lookedIndex = entries.findIndex((e) => e.key === preview);
  const lookedAt = lookedIndex >= 0 ? views[lookedIndex].title : null;

  // by year of the start, newest first (the order of the list)
  const years: { year: string; rows: number[] }[] = [];
  views.forEach((v, i) => {
    const y = v.start.slice(0, 4);
    if (years.at(-1)?.year !== y) years.push({ year: y, rows: [] });
    years.at(-1)!.rows.push(i);
  });

  const moveTo = (i: number) => list.current?.querySelector<HTMLElement>(`[data-row="${i}"] .imp-check`)?.focus();

  return (
    <div className="imp imp-done">
      <div className="trip-bar">
        <Back t={t} />
        <button type="button" className="link imp-again" onClick={onAgain}>{t.again}</button>
      </div>
      <p className="kicker">{t.kicker}</p>
      <h1 className="imp-title" aria-live="polite">{t.found(entries.length)}</h1>
      <p className="imp-lede">{t.inPhotos(count(state.done))}{entries.length ? ` · ${t.pick}` : ''}</p>
      {lost && <p className="imp-lost" role="status">{t.lost}</p>}
      {state.skippedMonths > 0 && <p className="imp-hint imp-skipped">{t.skipped(state.skippedMonths)}</p>}
      {/* phone, sheet lowered: the line that says which trip the globe shows */}
      {lookedAt !== null && <p className="imp-onglobe" aria-hidden="true"><span className="imp-onglobe-mark" /><span>{t.previewing(lookedAt)}</span></p>}

      {entries.length === 0 ? (
        <div className="imp-none">
          <p>{t.noneHint}</p>
          <button type="button" className="btn btn-quiet" onClick={onAgain}>{t.again}</button>
        </div>
      ) : (
        <>
          <div className="imp-actions">
            <div className="imp-actions-count">
              <span aria-live="polite">{t.selected(checked, entries.length)}</span>
              <button type="button" className="link" onClick={() => update((es) => tickAll(es, byId, canTick(all)))}>{canTick(all) ? t.all : t.none}</button>
            </div>
            <button
              type="button" className="btn imp-import" disabled={busy || checked === 0}
              onClick={async () => { setBusy(true); const done = await onImport(); if (!done) setBusy(false); }}
            >{busy ? t.importing : t.importN(checked)}</button>
          </div>

          <div ref={list} className="imp-list">
            {years.map(({ year, rows }) => (
              <section key={year} className="imp-year" aria-labelledby={`${id}-y${year}`}>
                <div className="imp-year-head">
                  <h2 className="imp-year-label" id={`${id}-y${year}`}>{year}</h2>
                  <button
                    type="button" className="imp-year-tick" aria-label={canTick(rows) ? t.tickYear(year) : t.untickYear(year)}
                    onClick={() => update((es) => tickAll(es, byId, canTick(rows), rows.map((i) => es[i].key)))}
                  >{canTick(rows) ? t.tick : t.untick}</button>
                </div>
                <ul>
                  {rows.map((i) => {
                    const e = entries[i];
                    const v = views[i];
                    const next = entries[i + 1];
                    const nextTitle = next ? views[i + 1].title : '';
                    return (
                      <li
                        key={e.key} data-row={i} data-entry={e.key} className="imp-row" data-checked={e.checked} aria-current={preview === e.key ? 'true' : undefined}
                        style={{ '--i': Math.min(i, 12) } as React.CSSProperties}
                        onFocus={() => onLook(e.key, 'focus')}
                        onClick={(ev) => {
                          const target = ev.target as HTMLElement;
                          if (target.closest('button, input, textarea, label')) { if (preview !== e.key) onLook(e.key, 'click'); return; }
                          onLook(e.key, 'tap');
                        }}
                      >
                        <label className="imp-check-wrap">
                          <input
                            type="checkbox" className="imp-check sr" checked={e.checked} aria-label={t.keep(v.title)}
                            onChange={() => update((es) => toggle(es, e.key))}
                            onKeyDown={(ev) => {
                              if (ev.key === 'ArrowDown' && i + 1 < entries.length) { ev.preventDefault(); moveTo(i + 1); }
                              else if (ev.key === 'ArrowUp' && i > 0) { ev.preventDefault(); moveTo(i - 1); }
                            }}
                          />
                          <span className="imp-box" aria-hidden="true">{Icon.check}</span>
                        </label>
                        <div className="imp-row-main">
                          <TitleInput value={v.title} typed={e.title !== null} label={t.rename} onSave={(title) => update((es) => rename(es, e.key, title))} />
                          <p className="imp-when">
                            <span>{dateRange(v.start, v.end)}</span>
                            <span>{t.days(v.days)}</span>
                            <span>{t.photos(v.photos)}</span>
                          </p>
                          <p className="imp-route">{routeLine(v.steps.map((s) => s.name))}</p>
                          {(v.minor || v.overlaps || e.parts) && (
                            <p className="imp-tags">
                              {v.overlaps && <span className="imp-tag">{t.overlaps}</span>}
                              {v.minor && <span className="imp-tag">{t.minor}</span>}
                              {e.parts && (
                                <span className="imp-tag imp-tag-merged">
                                  {t.merged(e.ids.length)}
                                  <button type="button" className="link" onClick={() => update((es) => split(es, i))}>{t.split}</button>
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        {next && (
                          <button type="button" className="imp-join" aria-label={t.mergeLabel(v.title, nextTitle)} onClick={() => update((es) => mergeWithNext(es, i))}>
                            {Icon.merge}<span>{t.merge}</span>
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** A row's title, edited in place, on as many lines as it needs; emptied, it goes back to the built one. */
function TitleInput({ value, typed, label, onSave }: { value: string; typed: boolean; label: string; onSave(v: string): void }) {
  const [draft, setDraft] = useState(value);
  const editing = useRef(false);
  const el = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);
  // grows with the text (also when the panel's width changes)
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    const fit = () => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(t);
    return () => ro.disconnect();
  }, [draft]);
  const commit = () => {
    editing.current = false;
    const v = draft.replace(/\s+/g, ' ').trim();
    if (!v) { setDraft(value); if (typed) onSave(''); return; }
    if (v !== value) onSave(v);
  };
  return (
    <textarea
      ref={el} className="imp-title-input" rows={1} value={draft} maxLength={120} aria-label={label} enterKeyHint="done" spellCheck={false}
      onFocus={() => { editing.current = true; }}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, ' '))} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        else if (e.key === 'Escape') { const t = e.currentTarget; setDraft(value); requestAnimationFrame(() => t.blur()); }
      }}
    />
  );
}
