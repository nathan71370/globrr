import { useEffect, useMemo, useRef, useState } from 'react';
import { stepName } from '../editing.ts';
import { AWAY_KM, countryOf, daysOfFile, hasTimes, MAX_FILE_BYTES, parseFile, stepsFrom, tripsFrom, type FileStep, type FileTrip, type ParsedFile } from '../fileImport.ts';
import { dateRange } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { mergedTitle } from '../import.ts';
import { replace } from '../nav.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { Place } from '../types.ts';
import { PlaceSearch } from './PlaceSearch.tsx';

const M = msgs(
  {
    title: 'Importer un fichier', intro: 'Un fichier GPX ou KML, ou l’export de ta Timeline Google Maps (JSON). Il est lu ici, dans ton navigateur : seules les étapes gardées rejoignent Globrr.',
    choose: 'Choisir un fichier', reading: 'Lecture du fichier…', tooBig: 'Ce fichier est trop gros (80 Mo au plus).',
    unknown: 'Ce fichier n’a pas pu être lu : il faut un GPX, un KML (pas un KMZ) ou un export JSON de la Timeline Google Maps, avec des positions.',
    tripTitle: 'Titre du voyage', fallback: 'Voyage importé', from: 'Du', to: 'Au', rangeHint: 'Garde seulement ces dates (un historique couvre souvent des années).',
    found: (n: number) => `${n} étape${n > 1 ? 's' : ''} trouvée${n > 1 ? 's' : ''}`, none: 'Aucune étape sur ces dates.', more: (n: number) => `… et ${n} autre${n > 1 ? 's' : ''}`,
    create: 'Créer le voyage', creating: 'Création…', partial: 'Certaines étapes n’ont pas pu être ajoutées.', other: 'Autre fichier',
    modes: 'Ce que tu importes', all: 'Tous les voyages', one: 'Un seul voyage',
    homes: 'Chez toi', addHome: 'Ajouter un domicile', homePlaceholder: 'Ta ville', anotherHome: 'Un autre domicile (jusqu’à 5)', removeHome: (name: string) => `Retirer ${name}`,
    homesHint: `Un voyage, c’est ce qui t’éloigne de plus de ${AWAY_KM} km de chez toi. Ajoute aussi les lieux où tu séjournes souvent : ils ne compteront pas. Ton domicile sert au tri et n’est pas enregistré.`,
    trips: (n: number) => `${n} voyage${n > 1 ? 's' : ''} trouvé${n > 1 ? 's' : ''}`, noTrips: 'Aucun voyage trouvé loin de chez toi dans cet historique.',
    keep: (title: string) => `Garder ${title}`, days: (n: number) => `${n} jour${n > 1 ? 's' : ''}`, steps: (n: number) => `${n} étape${n > 1 ? 's' : ''}`,
    minor: 'Sortie d’un jour', overlaps: 'Déjà un voyage à ces dates',
    createAll: (n: number) => (n > 1 ? `Créer ${n} voyages` : 'Créer le voyage'), creatingAll: (i: number, n: number) => `Création ${i} / ${n}…`,
    created: (n: number) => `${n} voyage${n > 1 ? 's' : ''} créé${n > 1 ? 's' : ''}`, someFailed: 'Certains voyages n’ont pas pu être créés en entier.',
  },
  {
    title: 'Import a file', intro: 'A GPX or KML file, or the export of your Google Maps Timeline (JSON). It is read here, in your browser: only the steps you keep reach Globrr.',
    choose: 'Choose a file', reading: 'Reading the file…', tooBig: 'This file is too big (80 MB at most).',
    unknown: 'This file could not be read: it takes a GPX, a KML (not a KMZ) or a JSON export of the Google Maps Timeline, with positions in it.',
    tripTitle: 'Trip title', fallback: 'Imported trip', from: 'From', to: 'To', rangeHint: 'Keep these dates only (a history often spans years).',
    found: (n) => `${n} step${n === 1 ? '' : 's'} found`, none: 'No step on these dates.', more: (n) => `… and ${n} more`,
    create: 'Create the trip', creating: 'Creating…', partial: 'Some steps could not be added.', other: 'Another file',
    modes: 'What you import', all: 'Every trip', one: 'One trip',
    homes: 'Where you live', addHome: 'Add a home', homePlaceholder: 'Your town', anotherHome: 'Another home (up to 5)', removeHome: (name) => `Remove ${name}`,
    homesHint: `A trip is what takes you more than ${AWAY_KM} km away from home. Also add places where you often stay: they won’t count. Your home is used to sort and is not saved.`,
    trips: (n) => `${n} trip${n === 1 ? '' : 's'} found`, noTrips: 'No trip found away from home in this history.',
    keep: (title) => `Keep ${title}`, days: (n) => `${n} day${n === 1 ? '' : 's'}`, steps: (n) => `${n} step${n === 1 ? '' : 's'}`,
    minor: 'Day out', overlaps: 'Already a trip on these dates',
    createAll: (n) => (n > 1 ? `Create ${n} trips` : 'Create the trip'), creatingAll: (i, n) => `Creating ${i} / ${n}…`,
    created: (n) => `${n} trip${n === 1 ? '' : 's'} created`, someFailed: 'Some trips could not be created in full.',
  },
);

const SHOWN = 8;
const MAX_HOMES = 5;
type Home = Pick<Place, 'name' | 'lat' | 'lng'>;
/** The homes given, kept while the app stays open (another file, back on the screen); never stored. */
const kept: { homes: Home[] } = { homes: [] };
const HomeIcon = <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2.5 7.2 8 2.8l5.5 4.4V13a.5.5 0 0 1-.5.5H9.6V10H6.4v3.5H3a.5.5 0 0 1-.5-.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
const CloseIcon = <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const CheckIcon = <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.4 2.9 2.8 6.1-6.4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** On the new trip screen: a GPX, KML or Google Maps Timeline file becomes a trip with its steps; a Timeline, every trip it holds. */
export function FileImport() {
  const t = useT(M);
  const lang = useLang();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [status, setStatus] = useState<'idle' | 'reading' | 'creating'>('idle');
  // a Timeline holds years of trips: all of them by default, or one picked by its dates
  const [mode, setMode] = useState<'all' | 'one'>('all');
  const [homes, setHomesState] = useState<Home[]>(kept.homes);
  const setHomes = (h: Home[]) => { kept.homes = h; setHomesState(h); };
  /** the rows ticked or unticked by hand, by trip key */
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const countries = useApp((s) => s.countries);
  const mine = useApp(selectTrips(null));
  useEffect(() => { void appStore.getState().loadCountries(); void appStore.getState().loadTrips(); }, []);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const steps = useMemo(() => (file ? stepsFrom(file, { from: from || undefined, to: to || undefined }) : []), [file, from, to]);
  const timed = file ? hasTimes(file) : false;
  const history = !!file && file.format === 'google' && timed;
  const all = history && mode === 'all';
  // newest first, like the Immich import; a day out or dates already on the globe start unticked
  const found = useMemo(() => (all && file ? tripsFrom(file, homes).reverse().map((trip) => {
    const steps = trip.steps.map((s) => ({ ...s, country: countryOf(countries, s.lat, s.lng) }));
    const overlaps = !!mine?.some((m) => { const a = m.startDate ?? m.endDate, b = m.endDate ?? m.startDate; return !!a && !!b && a <= trip.end && b >= trip.start; });
    return { ...trip, key: `${trip.start}/${trip.end}`, overlaps, title: mergedTitle(steps.map((s) => ({ name: '', country: s.country, lat: s.lat, lng: s.lng, arrive: trip.start, leave: trip.end, photos: 0 })), trip.start, lang) };
  }) : []), [all, file, homes, countries, mine, lang]);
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
      if (!parsed) { setError(t.unknown); return; }
      const days = parsed.format === 'google' ? daysOfFile(parsed) : null;
      setFile(parsed);
      setTitle(parsed.title ?? '');
      // a Timeline spans years: start from its last month, to be widened
      setFrom(days ? `${days.to.slice(0, 7)}-01` : '');
      setTo(days ? days.to : '');
      setPicked({});
    } catch { setError(t.unknown); } finally { setStatus('idle'); if (input.current) input.current.value = ''; }
  };
  const create = async () => {
    if (!steps.length || status !== 'idle') return;
    setStatus('creating');
    const store = appStore.getState();
    const dated = steps.filter((s) => s.arriveDate);
    const trip = await store.createTrip({ title: title.trim() || t.fallback, ...(dated.length ? { startDate: dated[0].arriveDate!, endDate: dated.at(-1)!.leaveDate ?? dated.at(-1)!.arriveDate! } : {}) });
    if (!trip) { setStatus('idle'); return; }
    if ((await addSteps(trip.id, steps)) < steps.length) store.notify(t.partial);
    replace(`#/trip/${trip.id}/edit`);
  };
  const addSteps = async (tripId: number, list: FileStep[]): Promise<number> => {
    let added = 0;
    for (const [i, s] of list.entries()) {
      if (await appStore.getState().addStep(tripId, { name: s.name ?? stepName(i, lang), lat: s.lat, lng: s.lng, ...(s.arriveDate ? { arriveDate: s.arriveDate, leaveDate: s.leaveDate ?? s.arriveDate } : {}) })) added++;
    }
    return added;
  };
  /** The ticked trips, oldest first; then back to the globe, where they are. */
  const createAll = async () => {
    if (!chosen.length || status !== 'idle') return;
    setStatus('creating');
    const store = appStore.getState();
    const list: (FileTrip & { title: string })[] = [...chosen].reverse();
    let done = 0, whole = true;
    for (const [i, f] of list.entries()) {
      setProgress([i + 1, list.length]);
      const trip = await store.createTrip({ title: f.title, startDate: f.start, endDate: f.end });
      if (!trip) { whole = false; continue; }
      done++;
      if ((await addSteps(trip.id, f.steps)) < f.steps.length) whole = false;
    }
    setProgress(null);
    setStatus('idle');
    if (!whole) store.notify(t.someFailed);
    if (!done) return;
    store.notify(t.created(done));
    replace('#/');
  };

  return (
    <section className="ai-trip file-import" aria-labelledby="file-import-title">
      <h3 id="file-import-title">{t.title}</h3>
      <p className="muted">{t.intro}</p>
      <input ref={input} type="file" className="sr" tabIndex={-1} accept=".gpx,.kml,.json,application/gpx+xml,application/vnd.google-earth.kml+xml,application/json" aria-hidden="true" onChange={(e) => void read(e.target.files?.[0])} />
      {!file && <button type="button" className="btn btn-quiet" disabled={status === 'reading'} onClick={() => input.current?.click()}>{status === 'reading' ? t.reading : t.choose}</button>}
      {error && <p className="ai-trip-error" role="alert">{error}</p>}
      {file && (
        <>
          {history && (
            <div className="file-import-modes" role="group" aria-label={t.modes}>
              <button type="button" className="chip" aria-pressed={mode === 'all'} disabled={status !== 'idle'} onClick={() => setMode('all')}>{t.all}</button>
              <button type="button" className="chip" aria-pressed={mode === 'one'} disabled={status !== 'idle'} onClick={() => setMode('one')}>{t.one}</button>
            </div>
          )}
          {all ? (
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
            </>
          ) : (
            <>
              <label className="file-import-title"><span className="field-label">{t.tripTitle}</span>
                <input className="field" maxLength={120} value={title} placeholder={t.fallback} onChange={(e) => setTitle(e.target.value)} /></label>
              {timed && (
                <>
                  <div className="date-pair">
                    <label className="date-field"><span className="field-label">{t.from}</span><input type="date" className="field" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
                    <label className="date-field"><span className="field-label">{t.to}</span><input type="date" className="field" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
                  </div>
                  {file.format === 'google' && <p className="muted file-import-hint">{t.rangeHint}</p>}
                </>
              )}
              <p className="file-import-found" role="status">{steps.length ? t.found(steps.length) : t.none}</p>
              {steps.length > 0 && (
                <ol className="ai-trip-steps">
                  {steps.slice(0, SHOWN).map((s, i) => (
                    <li key={i}><span className="route-n">{i + 1}</span><span className="ai-trip-step">{s.name ?? stepName(i, lang)}<small>{dateRange(s.arriveDate, s.leaveDate) ?? `${s.lat.toFixed(2)}, ${s.lng.toFixed(2)}`}</small></span></li>
                  ))}
                  {steps.length > SHOWN && <li className="muted"><span /><span>{t.more(steps.length - SHOWN)}</span></li>}
                </ol>
              )}
            </>
          )}
          <div className="file-import-actions">
            {all
              ? <button type="button" className="btn" disabled={!chosen.length || status !== 'idle'} onClick={() => void createAll()}>{progress ? t.creatingAll(...progress) : t.createAll(chosen.length)}</button>
              : <button type="button" className="btn" disabled={!steps.length || status !== 'idle'} onClick={() => void create()}>{status === 'creating' ? t.creating : t.create}</button>}
            <button type="button" className="btn btn-quiet" disabled={status !== 'idle'} onClick={() => input.current?.click()}>{t.other}</button>
          </div>
        </>
      )}
    </section>
  );
}
