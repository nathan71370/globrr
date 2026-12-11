import { useEffect, useRef, useState } from 'react';
import { DateField, NoteField, TextField } from '../components/Fields.tsx';
import { PlaceSearch } from '../components/PlaceSearch.tsx';
import { Pin, StepList } from '../components/StepList.tsx';
import { msgs, tr } from '../i18n.ts';
import { replace } from '../nav.ts';
import { appStore, useApp } from '../store.ts';
import type { Place, Step, Trip, TripState } from '../types.ts';

const M = msgs(
  {
    done: 'Terminé', saving: 'Enregistrement…', saved: 'Enregistré', title: 'Titre du voyage', from: 'Du', to: 'Au',
    note: 'Note', pub: 'visible par les autres membres', notePh: 'Ce voyage en quelques mots',
    steps: 'Étapes', noSteps: 'Ajoute la première étape : cherche un lieu, ou pose-la sur le globe.',
    place: 'Placer sur la carte', placing: 'Clique sur le globe…',
    remove: 'Supprimer ce voyage', confirm: (title: string) => `Supprimer « ${title} » ?`,
    lost: (n: number) => (n ? `Ses ${n > 1 ? `${n} étapes partent` : 'étape part'} avec lui. ` : '') + 'Impossible de revenir en arrière.',
    yes: 'Supprimer', keep: 'Garder', or: 'ou',
    stateDone: 'Fait', stateOngoing: 'En cours', statePlanned: 'Prévu',
  },
  {
    done: 'Done', saving: 'Saving…', saved: 'Saved', title: 'Trip title', from: 'From', to: 'To',
    note: 'Note', pub: 'visible to other members', notePh: 'This trip in a few words',
    steps: 'Steps', noSteps: 'Add the first step: search a place, or drop it on the globe.',
    place: 'Place on the map', placing: 'Click on the globe…',
    remove: 'Delete this trip', confirm: (title) => `Delete “${title}”?`,
    lost: (n) => (n ? `Its ${n === 1 ? 'step goes' : `${n} steps go`} with it. ` : '') + 'This cannot be undone.',
    yes: 'Delete', keep: 'Keep it', or: 'or',
    stateDone: 'Done', stateOngoing: 'Under way', statePlanned: 'Planned',
  },
);

export type Placing = { kind: 'new' } | { kind: 'move'; stepId: number };

type Props = {
  trip: Trip;
  placing: Placing | null;
  onPlacing(p: Placing | null): void;
  /** frame the whole trip on the globe */
  onShowTrip(): void;
  openId: number | null;
  onOpen(step: Step | null): void;
  renameId: number | null;
  onRenamed(): void;
};

/** One's own trip, edited in place: every field saves itself; the globe beside it follows. */
export function TripEditor({ trip, placing, onPlacing, onShowTrip, openId, onOpen, renameId, onRenamed }: Props) {
  const t = tr(M);
  const saving = useApp((s) => s.saving);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const { updateTrip, addStep, deleteTrip } = appStore.getState();
  const state: Record<TripState, string> = { done: t.stateDone, ongoing: t.stateOngoing, planned: t.statePlanned };

  useEffect(() => { if (saving) setSaved(true); }, [saving]);
  useEffect(() => { if (confirming) keep.current?.focus(); }, [confirming]);

  // the globe frames the whole route again, with the new step in it
  const choose = async (p: Place) => { if (await addStep(trip.id, { name: p.name, lat: p.lat, lng: p.lng })) onShowTrip(); };
  const remove = async () => {
    if (await deleteTrip(trip.id)) replace('#/');
    else setConfirming(false);
  };
  const placingNew = placing?.kind === 'new';

  return (
    <article className="trip editor" aria-labelledby="editor-title">
      <div className="trip-bar">
        <span className="save-state" data-saving={saving > 0} data-shown={saving > 0 || saved} aria-live="polite">{saving ? t.saving : saved ? t.saved : ''}</span>
        <a className="btn btn-small" href={`#/trip/${trip.id}`}>{t.done}</a>
      </div>

      <header className="editor-head">
        <span className="sticker" data-state={trip.state}>{state[trip.state]}</span>
        <h2 id="editor-title" className="sr">{trip.title}</h2>
        <TextField className="title-input" label={t.title} value={trip.title} onSave={(title) => updateTrip(trip.id, { title })} />
        <div className="date-pair">
          <DateField label={t.from} value={trip.startDate} max={trip.endDate ?? undefined} onSave={(startDate) => updateTrip(trip.id, { startDate })} />
          <DateField label={t.to} value={trip.endDate} min={trip.startDate ?? undefined} onSave={(endDate) => updateTrip(trip.id, { endDate })} />
        </div>
      </header>

      <NoteField label={t.note} hint={t.pub} placeholder={t.notePh} value={trip.notePublic} onSave={(notePublic) => updateTrip(trip.id, { notePublic })} />

      <section className="editor-steps" aria-labelledby="editor-steps">
        <h3 id="editor-steps">{t.steps}{trip.steps.length > 0 && <span className="count">{trip.steps.length}</span>}</h3>
        {trip.steps.length === 0
          ? <p className="muted empty-steps">{t.noSteps}</p>
          : <StepList trip={trip} openId={openId} onOpen={onOpen} renameId={renameId} onRenamed={onRenamed}
              movingId={placing?.kind === 'move' ? placing.stepId : null}
              onMoveOnMap={(s) => onPlacing(placing?.kind === 'move' && placing.stepId === s.id ? null : { kind: 'move', stepId: s.id })} />}
        <div className="add-step">
          <PlaceSearch onChoose={choose} onFallback={() => onPlacing({ kind: 'new' })} />
          <span className="add-or muted">{t.or}</span>
          <button type="button" className="btn btn-quiet btn-small place-btn" aria-pressed={placingNew} onClick={() => onPlacing(placingNew ? null : { kind: 'new' })}>
            <Pin />{placingNew ? t.placing : t.place}
          </button>
        </div>
      </section>

      <footer className="editor-foot">
        {confirming ? (
          <div className="confirm" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-text"
            onKeyDown={(e) => { if (e.key === 'Escape') setConfirming(false); }}>
            <p id="confirm-title" className="confirm-title">{t.confirm(trip.title)}</p>
            <p id="confirm-text" className="muted">{t.lost(trip.steps.length)}</p>
            <div className="confirm-actions">
              <button type="button" className="btn btn-danger" onClick={remove}>{t.yes}</button>
              <button ref={keep} type="button" className="btn btn-quiet" onClick={() => setConfirming(false)}>{t.keep}</button>
            </div>
          </div>
        ) : <button type="button" className="link danger" onClick={() => setConfirming(true)}>{t.remove}</button>}
      </footer>
    </article>
  );
}
