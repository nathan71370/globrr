import { useMemo, useRef, useState } from 'react';
import { api } from '../api.ts';
import { stepName } from '../editing.ts';
import { daysOfFile, hasTimes, MAX_FILE_BYTES, parseFile, stepsFrom, type FileStep, type ParsedFile } from '../fileImport.ts';
import { dateRange } from '../format.ts';
import { msgs, useLang, useT, type Lang } from '../i18n.ts';
import { replace } from '../nav.ts';
import { appStore } from '../store.ts';

const M = msgs(
  {
    title: 'Importer un fichier', intro: 'Un fichier GPX ou KML, ou l’export de ta Timeline Google Maps (JSON). Il est lu ici, dans ton navigateur : seules les étapes gardées rejoignent Globrr.',
    choose: 'Choisir un fichier', reading: 'Lecture du fichier…', tooBig: 'Ce fichier est trop gros (80 Mo au plus).',
    unknown: 'Ce fichier n’a pas pu être lu : il faut un GPX, un KML (pas un KMZ) ou un export JSON de la Timeline Google Maps, avec des positions.',
    tripTitle: 'Titre du voyage', fallback: 'Voyage importé', from: 'Du', to: 'Au', rangeHint: 'Garde seulement ces dates (un historique couvre souvent des années).',
    found: (n: number) => `${n} étape${n > 1 ? 's' : ''} trouvée${n > 1 ? 's' : ''}`, none: 'Aucune étape sur ces dates.', more: (n: number) => `… et ${n} autre${n > 1 ? 's' : ''}`,
    create: 'Créer le voyage', creating: 'Création…', partial: 'Certaines étapes n’ont pas pu être ajoutées.', other: 'Autre fichier',
    whole: 'Tous les voyages de ton historique d’un coup ?', wholeGo: 'C’est dans les réglages',
  },
  {
    title: 'Import a file', intro: 'A GPX or KML file, or the export of your Google Maps Timeline (JSON). It is read here, in your browser: only the steps you keep reach Globrr.',
    choose: 'Choose a file', reading: 'Reading the file…', tooBig: 'This file is too big (80 MB at most).',
    unknown: 'This file could not be read: it takes a GPX, a KML (not a KMZ) or a JSON export of the Google Maps Timeline, with positions in it.',
    tripTitle: 'Trip title', fallback: 'Imported trip', from: 'From', to: 'To', rangeHint: 'Keep these dates only (a history often spans years).',
    found: (n) => `${n} step${n === 1 ? '' : 's'} found`, none: 'No step on these dates.', more: (n) => `… and ${n} more`,
    create: 'Create the trip', creating: 'Creating…', partial: 'Some steps could not be added.', other: 'Another file',
    whole: 'Every trip of your history at once?', wholeGo: 'It is in the settings',
  },
);

const SHOWN = 8;
const NAMES_AT_ONCE = 60;

/**
 * Adds the steps of a file to a trip, in order; the number added. A step the file does not name (a Timeline's)
 * takes the name of its town, asked for its position rounded to about a kilometre; else « Étape 3 ». The means
 * of transport the file gives for a leg is set on its step.
 */
export async function addFileSteps(tripId: number, steps: FileStep[], lang: Lang): Promise<number> {
  const names = new Map<number, string>();
  // one question per place: a place come back to takes the same name each time
  const at = (s: FileStep) => `${s.lat},${s.lng}`;
  const places = [...new Map(steps.filter((s) => !s.name).map((s) => [at(s), s])).values()];
  const byPlace = new Map<string, string>();
  for (let from = 0; from < places.length; from += NAMES_AT_ONCE) {
    const part = places.slice(from, from + NAMES_AT_ONCE);
    const found = await api.placeNames(part.map((s) => ({ lat: s.lat, lng: s.lng }))).catch(() => []);
    part.forEach((s, k) => { if (found[k]) byPlace.set(at(s), found[k]!); });
  }
  steps.forEach((s, i) => { const name = s.name ? undefined : byPlace.get(at(s)); if (name) names.set(i, name); });
  let added = 0;
  for (const [i, s] of steps.entries()) {
    const trip = await appStore.getState().addStep(tripId, { name: s.name ?? names.get(i) ?? stepName(i, lang), lat: s.lat, lng: s.lng, ...(s.arriveDate ? { arriveDate: s.arriveDate, leaveDate: s.leaveDate ?? s.arriveDate } : {}) });
    if (!trip) continue;
    added++;
    // how one came from the step before, when the file tells (a Timeline does)
    const made = trip.steps.at(-1);
    if (i > 0 && s.transport && made) await appStore.getState().updateStep(tripId, made.id, { transport: s.transport, ...(s.transportMinutes ? { transportMinutes: s.transportMinutes } : {}) });
  }
  return added;
}

/** On the new trip screen: a GPX, KML or Google Maps Timeline file becomes a trip with its steps. */
export function FileImport() {
  const t = useT(M);
  const lang = useLang();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [status, setStatus] = useState<'idle' | 'reading' | 'creating'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const steps = useMemo(() => (file ? stepsFrom(file, { from: from || undefined, to: to || undefined }) : []), [file, from, to]);
  const timed = file ? hasTimes(file) : false;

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
    } catch { setError(t.unknown); } finally { setStatus('idle'); if (input.current) input.current.value = ''; }
  };
  const create = async () => {
    if (!steps.length || status !== 'idle') return;
    setStatus('creating');
    const store = appStore.getState();
    const dated = steps.filter((s) => s.arriveDate);
    const trip = await store.createTrip({ title: title.trim() || t.fallback, ...(dated.length ? { startDate: dated[0].arriveDate!, endDate: dated.at(-1)!.leaveDate ?? dated.at(-1)!.arriveDate! } : {}) });
    if (!trip) { setStatus('idle'); return; }
    if ((await addFileSteps(trip.id, steps, lang)) < steps.length) store.notify(t.partial);
    replace(`#/trip/${trip.id}/edit`);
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
          <label className="file-import-title"><span className="field-label">{t.tripTitle}</span>
            <input className="field" maxLength={120} value={title} placeholder={t.fallback} onChange={(e) => setTitle(e.target.value)} /></label>
          {timed && (
            <>
              <div className="date-pair">
                <label className="date-field"><span className="field-label">{t.from}</span><input type="date" className="field" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
                <label className="date-field"><span className="field-label">{t.to}</span><input type="date" className="field" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
              </div>
              {file.format === 'google' && <p className="muted file-import-hint">{t.rangeHint} {t.whole} <a className="link" href="#/import/timeline">{t.wholeGo}</a>.</p>}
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
          <div className="file-import-actions">
            <button type="button" className="btn" disabled={!steps.length || status !== 'idle'} onClick={() => void create()}>{status === 'creating' ? t.creating : t.create}</button>
            <button type="button" className="btn btn-quiet" disabled={status !== 'idle'} onClick={() => input.current?.click()}>{t.other}</button>
          </div>
        </>
      )}
    </section>
  );
}
