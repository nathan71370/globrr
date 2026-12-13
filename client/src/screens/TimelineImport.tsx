import { useEffect, useMemo, useRef, useState } from 'react';
import { addFileSteps } from '../components/FileImport.tsx';
import { PlaceSearch } from '../components/PlaceSearch.tsx';
import { AWAY_KM, countryOf, hasTimes, MAX_FILE_BYTES, parseFile, tripsFrom, type ParsedFile } from '../fileImport.ts';
import { dateRange } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { mergedTitle } from '../import.ts';
import { replace } from '../nav.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { Place } from '../types.ts';

const M = msgs(
  {
    back: 'Réglages', title: 'Importer ta Timeline Google Maps',
    intro: 'Globrr retrouve tous tes voyages dans l’historique de tes trajets et te les propose : tu coches ceux à créer. Le fichier est lu ici, dans ton navigateur, et n’est envoyé nulle part.',
    how: 'Où trouver le fichier', howAndroid: 'Android : Paramètres → Localisation → Services de localisation → Vos trajets → Exporter les données Vos trajets.',
    howIos: 'iPhone : Google Maps → ta photo → Vos trajets → ⋯ → Paramètres de localisation et de confidentialité → Exporter les données Vos trajets.',
    choose: 'Choisir le fichier', reading: 'Lecture du fichier…', other: 'Autre fichier', tooBig: 'Ce fichier est trop gros (80 Mo au plus).',
    unknown: 'Ce fichier n’a pas pu être lu : il faut l’export JSON de la Timeline Google Maps, avec des dates.',
    homes: 'Chez toi', addHome: 'Ajouter un domicile', homePlaceholder: 'Ta ville', anotherHome: 'Un autre domicile (jusqu’à 5)', removeHome: (name: string) => `Retirer ${name}`,
    homesHint: `Un voyage, c’est ce qui t’éloigne de plus de ${AWAY_KM} km de chez toi. Ajoute aussi les lieux où tu séjournes souvent : ils ne compteront pas. Ton domicile sert au tri et n’est pas enregistré.`,
    trips: (n: number) => `${n} voyage${n > 1 ? 's' : ''} trouvé${n > 1 ? 's' : ''}`, noTrips: 'Aucun voyage trouvé loin de chez toi dans cet historique.',
    keep: (title: string) => `Garder ${title}`, days: (n: number) => `${n} jour${n > 1 ? 's' : ''}`, steps: (n: number) => `${n} étape${n > 1 ? 's' : ''}`,
    minor: 'Sortie d’un jour', overlaps: 'Déjà un voyage à ces dates',
    names: 'À la création, chaque étape prend le nom de sa ville : sa position, arrondie à un kilomètre près, est envoyée au service de recherche de lieux.',
    createAll: (n: number) => (n > 1 ? `Créer ${n} voyages` : 'Créer le voyage'), creatingAll: (i: number, n: number) => `Création ${i} / ${n}…`,
    created: (n: number) => `${n} voyage${n > 1 ? 's' : ''} créé${n > 1 ? 's' : ''}`, someFailed: 'Certains voyages n’ont pas pu être créés en entier.',
  },
  {
    back: 'Settings', title: 'Import your Google Maps Timeline',
    intro: 'Globrr finds every trip in your location history and suggests them: you tick the ones to create. The file is read here, in your browser, and is sent nowhere.',
    how: 'Where to find the file', howAndroid: 'Android: Settings → Location → Location services → Timeline → Export Timeline data.',
    howIos: 'iPhone: Google Maps → your picture → Your Timeline → ⋯ → Location and privacy settings → Export Timeline data.',
    choose: 'Choose the file', reading: 'Reading the file…', other: 'Another file', tooBig: 'This file is too big (80 MB at most).',
    unknown: 'This file could not be read: it takes the JSON export of the Google Maps Timeline, with dates in it.',
    homes: 'Where you live', addHome: 'Add a home', homePlaceholder: 'Your town', anotherHome: 'Another home (up to 5)', removeHome: (name) => `Remove ${name}`,
    homesHint: `A trip is what takes you more than ${AWAY_KM} km away from home. Also add places where you often stay: they won’t count. Your home is used to sort and is not saved.`,
    trips: (n) => `${n} trip${n === 1 ? '' : 's'} found`, noTrips: 'No trip found away from home in this history.',
    keep: (title) => `Keep ${title}`, days: (n) => `${n} day${n === 1 ? '' : 's'}`, steps: (n) => `${n} step${n === 1 ? '' : 's'}`,
    minor: 'Day out', overlaps: 'Already a trip on these dates',
    names: 'On creation, each step takes the name of its town: its position, rounded to about a kilometre, is sent to the place search service.',
    createAll: (n) => (n > 1 ? `Create ${n} trips` : 'Create the trip'), creatingAll: (i, n) => `Creating ${i} / ${n}…`,
    created: (n) => `${n} trip${n === 1 ? '' : 's'} created`, someFailed: 'Some trips could not be created in full.',
  },
);

const MAX_HOMES = 5;
type Home = Pick<Place, 'name' | 'lat' | 'lng'>;
/** The homes given, kept while the app stays open (another file, back on the screen); never stored. */
const kept: { homes: Home[] } = { homes: [] };
const HomeIcon = <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2.5 7.2 8 2.8l5.5 4.4V13a.5.5 0 0 1-.5.5H9.6V10H6.4v3.5H3a.5.5 0 0 1-.5-.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
const CloseIcon = <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const CheckIcon = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.4 2.9 2.8 6.1-6.4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Settings → the Google Maps Timeline: every trip its export holds, found from one's home, to tick and create. */
export function TimelineImport() {
  const t = useT(M);
  const lang = useLang();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [status, setStatus] = useState<'idle' | 'reading' | 'creating'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [homes, setHomesState] = useState<Home[]>(kept.homes);
  const setHomes = (h: Home[]) => { kept.homes = h; setHomesState(h); };
  /** the rows ticked or unticked by hand, by trip key */
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const countries = useApp((s) => s.countries);
  const mine = useApp(selectTrips(null));
  useEffect(() => { void appStore.getState().loadCountries(); void appStore.getState().loadTrips(); }, []);

  // newest first, like the Immich import; a day out or dates already on the globe start unticked
  const found = useMemo(() => (file ? tripsFrom(file, homes).reverse().map((trip) => {
    const overlaps = !!mine?.some((m) => { const a = m.startDate ?? m.endDate, b = m.endDate ?? m.startDate; return !!a && !!b && a <= trip.end && b >= trip.start; });
    const title = mergedTitle(trip.steps.map((s) => ({ name: '', country: countryOf(countries, s.lat, s.lng), lat: s.lat, lng: s.lng, arrive: trip.start, leave: trip.end, photos: 0 })), trip.start, lang);
    return { ...trip, key: `${trip.start}/${trip.end}`, overlaps, title };
  }) : []), [file, homes, countries, mine, lang]);
  const isKept = (f: { key: string; minor: boolean; overlaps: boolean }) => picked[f.key] ?? (!f.minor && !f.overlaps);
  const chosen = found.filter(isKept);

  const read = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setFile(null);
    if (f.size > MAX_FILE_BYTES) { setError(t.tooBig); return; }
    setStatus('reading');
    try {
      const parsed = parseFile(await f.text(), f.name);
      if (!parsed || parsed.format !== 'google' || !hasTimes(parsed)) { setError(t.unknown); return; }
      setFile(parsed);
      setPicked({});
    } catch { setError(t.unknown); } finally { setStatus('idle'); if (input.current) input.current.value = ''; }
  };
  /** The ticked trips, oldest first; then back to the globe, where they are. */
  const createAll = async () => {
    if (!chosen.length || status !== 'idle') return;
    setStatus('creating');
    const store = appStore.getState();
    const list = [...chosen].reverse();
    let done = 0, whole = true;
    for (const [i, f] of list.entries()) {
      setProgress([i + 1, list.length]);
      const trip = await store.createTrip({ title: f.title, startDate: f.start, endDate: f.end });
      if (!trip) { whole = false; continue; }
      done++;
      if ((await addFileSteps(trip.id, f.steps, lang)) < f.steps.length) whole = false;
    }
    setProgress(null);
    setStatus('idle');
    if (!whole) store.notify(t.someFailed);
    if (!done) return;
    store.notify(t.created(done));
    replace('#/');
  };

  return (
    <div className="settings">
      <a className="back" href="#/settings"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
      <section className="surface-block account timeline-import" aria-labelledby="timeline-import-title">
        <h3 id="timeline-import-title">{t.title}</h3>
        <p className="muted">{t.intro}</p>
        {!file && (
          <details className="timeline-how">
            <summary>{t.how}</summary>
            <p className="muted">{t.howAndroid}</p>
            <p className="muted">{t.howIos}</p>
          </details>
        )}
        <input ref={input} type="file" className="sr" tabIndex={-1} accept=".json,application/json" aria-hidden="true" onChange={(e) => void read(e.target.files?.[0])} />
        {!file && <button type="button" className="btn btn-small" disabled={status === 'reading'} onClick={() => input.current?.click()}>{status === 'reading' ? t.reading : t.choose}</button>}
        {error && <p className="ai-trip-error" role="alert">{error}</p>}
        {file && (
          <>
            <fieldset className="imp-field">
              <legend className="field-label">{t.homes}</legend>
              {homes.length > 0 && (
                <ul className="imp-chips">
                  {homes.map((h, i) => (
                    <li key={`${h.lat},${h.lng}`} className="home-chip">
                      {HomeIcon}<span>{h.name}</span>
                      <button type="button" aria-label={t.removeHome(h.name)} onClick={() => setHomes(homes.filter((_, j) => j !== i))}>{CloseIcon}</button>
                    </li>
                  ))}
                </ul>
              )}
              {homes.length < MAX_HOMES && (
                <div className="imp-search">
                  <PlaceSearch
                    label={t.addHome} placeholder={homes.length ? t.anotherHome : t.homePlaceholder}
                    onChoose={(p) => { if (!homes.some((x) => x.lat === p.lat && x.lng === p.lng)) setHomes([...homes, { name: p.name, lat: p.lat, lng: p.lng }]); }}
                  />
                </div>
              )}
              <p className="imp-hint">{t.homesHint}</p>
            </fieldset>
            {homes.length > 0 && <p className="file-import-found" role="status">{found.length ? t.trips(found.length) : t.noTrips}</p>}
            {found.length > 0 && (
              <ul className="file-trips">
                {found.map((f, i) => (
                  <li key={f.key}>
                    <label className="imp-row" data-checked={isKept(f)} style={{ '--i': Math.min(i, 12) } as React.CSSProperties}>
                      <span className="imp-check-wrap">
                        <input type="checkbox" className="imp-check sr" checked={isKept(f)} disabled={status !== 'idle'} aria-label={t.keep(f.title)} onChange={(e) => setPicked({ ...picked, [f.key]: e.target.checked })} />
                        <span className="imp-box" aria-hidden="true">{CheckIcon}</span>
                      </span>
                      <span className="imp-row-main">
                        <strong className="file-trip-title">{f.title}</strong>
                        <span className="imp-when"><span>{dateRange(f.start, f.end)}</span><span>{t.days(f.days)}</span><span>{t.steps(f.steps.length)}</span></span>
                        {(f.minor || f.overlaps) && (
                          <span className="imp-tags">
                            {f.overlaps && <span className="imp-tag">{t.overlaps}</span>}
                            {f.minor && <span className="imp-tag">{t.minor}</span>}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {found.length > 0 && <p className="imp-hint">{t.names}</p>}
            <div className="file-import-actions">
              <button type="button" className="btn btn-small" disabled={!chosen.length || status !== 'idle'} onClick={() => void createAll()}>{progress ? t.creatingAll(...progress) : t.createAll(chosen.length)}</button>
              <button type="button" className="btn btn-small btn-quiet" disabled={status !== 'idle'} onClick={() => input.current?.click()}>{t.other}</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
