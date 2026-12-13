import { useState } from 'react';
import { AiItinerary } from '../components/AiItinerary.tsx';
import { FileImport } from '../components/FileImport.tsx';
import { msgs, useT } from '../i18n.ts';
import { replace } from '../nav.ts';
import { appStore } from '../store.ts';
import { editorFocus } from './TripEditor.tsx';

const M = msgs(
  {
    back: 'Tous les voyages', kicker: 'Nouveau voyage', title: 'Titre du voyage', placeholder: 'Lisbonne au printemps',
    dates: 'Ajouter des dates', from: 'Du', to: 'Au', create: 'Créer le voyage', creating: 'Création…',
    next: 'Ensuite, tu ajoutes ses étapes : en cherchant un lieu ou en le posant sur le globe.',
  },
  {
    back: 'All trips', kicker: 'New trip', title: 'Trip title', placeholder: 'Lisbon in the spring',
    dates: 'Add dates', from: 'From', to: 'To', create: 'Create the trip', creating: 'Creating…',
    next: 'Next you add its steps: search a place, or drop it on the globe.',
  },
);

/** `+ Trip`: only a title is needed (dates optional); the trip then opens in the editor. */
export function NewTrip() {
  const t = useT(M);
  const [title, setTitle] = useState('');
  const [dates, setDates] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    const trip = await appStore.getState().createTrip({ title: title.trim(), ...(start ? { startDate: start } : {}), ...(end ? { endDate: end } : {}) });
    setBusy(false);
    if (trip) { editorFocus.titleOf = trip.id; replace(`#/trip/${trip.id}/edit`); }
  };

  return (
    <>
    <form className="trip editor new-trip" onSubmit={submit}>
      <div className="trip-bar">
        <a className="back" href="#/"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
      </div>
      <p className="kicker">{t.kicker}</p>
      <input className="title-input" autoFocus required maxLength={120} value={title} placeholder={t.placeholder} aria-label={t.title}
        onChange={(e) => setTitle(e.target.value)} enterKeyHint="go" />
      {dates ? (
        <div className="date-pair">
          <label className="date-field"><span className="field-label">{t.from}</span><input type="date" className="field" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="date-field"><span className="field-label">{t.to}</span><input type="date" className="field" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
      ) : <button type="button" className="chip add-dates" onClick={() => setDates(true)}><span aria-hidden="true">+</span> {t.dates}</button>}
      <button type="submit" className="btn create-btn" disabled={!title.trim() || busy}>{busy ? t.creating : t.create}</button>
      <p className="muted new-next">{t.next}</p>
    </form>
    <AiItinerary />
    <FileImport />
    </>
  );
}
