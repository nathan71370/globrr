import { useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { nameOf, useCountryList } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { replace } from '../nav.ts';
import { appStore } from '../store.ts';
import type { ItineraryAnswer } from '../types.ts';

/** The longest trip asked for (the server's limit). */
export const MAX_DAYS = 60;

const M = msgs(
  {
    title: 'Itinéraire par l’IA', intro: 'Choisis un pays et une durée : ton service d’IA propose les étapes, avec ta clé.',
    country: 'Pays', pick: 'Choisir un pays', days: 'Durée (jours)', suggest: 'Proposer les étapes', loading: 'Je prépare un itinéraire…', loadingHint: 'Ça peut prendre jusqu’à une minute.',
    nDays: (n: number) => (n > 1 ? `${n} jours` : `${n} jour`), create: 'Créer ce voyage', creating: 'Création…', again: 'Proposer autre chose',
    tripTitle: (country: string, days: number) => `${country}, ${days} jour${days > 1 ? 's' : ''}`,
    none: 'Aucune étape cette fois : réessaie.', toSettings: 'Ouvrir Réglages → IA', failed: 'L’itinéraire n’a pas pu être demandé : réessaie dans un moment.',
    partial: 'Le voyage est créé, mais toutes les étapes n’ont pas pu être ajoutées.',
  },
  {
    title: 'AI itinerary', intro: 'Pick a country and a length: your AI service suggests the steps, with your key.',
    country: 'Country', pick: 'Pick a country', days: 'Length (days)', suggest: 'Suggest the steps', loading: 'Preparing an itinerary…', loadingHint: 'This can take up to a minute.',
    nDays: (n) => (n === 1 ? '1 day' : `${n} days`), create: 'Create this trip', creating: 'Creating…', again: 'Suggest something else',
    tripTitle: (country, days) => `${country}, ${days} day${days === 1 ? '' : 's'}`,
    none: 'No steps this time: try again.', toSettings: 'Open Settings → AI', failed: 'The itinerary could not be asked for: try again in a moment.',
    partial: 'The trip is created, but not every step could be added.',
  },
);

/**
 * On the new-trip screen: a country and a number of days in, the steps of a trip out (the member's own AI key, as
 * for the ideas). The proposal becomes a planned trip with its steps, opened in the editor.
 */
export function AiItinerary() {
  const t = useT(M);
  const lang = useLang();
  const { list } = useCountryList();
  const countries = useMemo(() => [...(list ?? [])].sort((a, b) => nameOf(a, lang).localeCompare(nameOf(b, lang), lang)), [list, lang]);
  const [code, setCode] = useState('');
  const [days, setDays] = useState('10');
  const [status, setStatus] = useState<'idle' | 'loading' | 'creating'>('idle');
  const [answer, setAnswer] = useState<{ a: ItineraryAnswer; code: string; days: number } | null>(null);
  const [error, setError] = useState<{ message: string; key: boolean } | null>(null);
  const n = Number(days);
  const ok = !!code && Number.isInteger(n) && n >= 1 && n <= MAX_DAYS;

  const ask = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ok || status !== 'idle') return;
    setStatus('loading');
    setError(null);
    try {
      setAnswer({ a: await api.itinerary(code, n), code, days: n });
    } catch (err) {
      const key = err instanceof ApiError && (err.code === 'no_key' || err.code === 'bad_key');
      setError({ message: err instanceof ApiError ? err.message : t.failed, key });
      setAnswer(null);
    } finally { setStatus('idle'); }
  };
  const create = async () => {
    if (!answer || status !== 'idle') return;
    setStatus('creating');
    const store = appStore.getState();
    const country = countries.find((c) => c.code === answer.code);
    const trip = await store.createTrip({ title: t.tripTitle(country ? nameOf(country, lang) : answer.code, answer.days) });
    if (!trip) { setStatus('idle'); return; }
    let added = 0;
    for (const s of answer.a.steps) if (await store.addStep(trip.id, { name: s.name, lat: s.lat, lng: s.lng, note: s.why ? `${t.nDays(s.days)} · ${s.why}` : t.nDays(s.days) })) added++;
    if (added < answer.a.steps.length) store.notify(t.partial);
    replace(`#/trip/${trip.id}/edit`);
  };

  return (
    <section className="ai-trip" aria-labelledby="ai-trip-title">
      <h3 id="ai-trip-title">{t.title}</h3>
      <p className="muted">{t.intro}</p>
      <form className="ai-trip-form" onSubmit={ask}>
        <label className="ai-trip-country"><span className="field-label">{t.country}</span>
          <select className="field" value={code} onChange={(e) => setCode(e.target.value)} required>
            <option value="">{t.pick}</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{nameOf(c, lang)}</option>)}
          </select>
        </label>
        <label className="ai-trip-days"><span className="field-label">{t.days}</span>
          <input className="field" type="number" inputMode="numeric" min={1} max={MAX_DAYS} step={1} value={days} onChange={(e) => setDays(e.target.value)} required />
        </label>
        <button type="submit" className="btn btn-quiet" disabled={!ok || status !== 'idle'}>{answer ? t.again : t.suggest}</button>
      </form>
      {status === 'loading' && <p className="ai-trip-wait" role="status" aria-live="polite"><b>{t.loading}</b> <span className="muted">{t.loadingHint}</span></p>}
      {error && status !== 'loading' && <p className="ai-trip-error" role="alert">{error.message}{error.key && <> <a className="link" href="#/settings">{t.toSettings}</a></>}</p>}
      {answer && status !== 'loading' && (
        answer.a.steps.length === 0 ? <p className="muted">{answer.a.note || t.none}</p> : (
          <>
            <ol className="ai-trip-steps">
              {answer.a.steps.map((s, i) => (
                <li key={`${i}:${s.name}`}>
                  <span className="route-n">{i + 1}</span>
                  <span className="ai-trip-step"><b>{s.name}</b> <span className="muted">{t.nDays(s.days)}</span>{s.why && <small>{s.why}</small>}</span>
                </li>
              ))}
            </ol>
            <button type="button" className="btn" disabled={status !== 'idle'} onClick={() => void create()}>{status === 'creating' ? t.creating : t.create}</button>
          </>
        )
      )}
    </section>
  );
}
