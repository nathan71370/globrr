import { useEffect, useRef, useState } from 'react';
import { AlbumField } from '../components/AlbumField.tsx';
import { ShareLink } from '../components/ShareLink.tsx';
import { CompanionsField } from '../components/Companions.tsx';
import { DateField, NoteField, TextField } from '../components/Fields.tsx';
import { PlaceSearch } from '../components/PlaceSearch.tsx';
import { Pin, StepList } from '../components/StepList.tsx';
import { placeName } from '../editing.ts';
import { msgs, useT } from '../i18n.ts';
import { replace } from '../nav.ts';
import { appStore, useApp } from '../store.ts';
import type { Place, Step, Trip, TripState } from '../types.ts';

const M = msgs(
  {
    done: 'Terminé', saving: 'Enregistrement…', saved: 'Enregistré', unsaved: 'Non enregistré', title: 'Titre du voyage', from: 'Du', to: 'Au',
    note: 'Note', pub: 'visible par les autres membres', notePh: 'Ce voyage en quelques mots',
    steps: 'Étapes', noSteps: 'Ajoute la première étape : cherche un lieu, ou pose-la sur le globe.',
    place: 'Placer sur la carte', placing: 'Clique sur le globe…',
    remove: 'Supprimer ce voyage', confirm: (title: string) => `Supprimer « ${title} » ?`,
    lost: (n: number) => (n ? `Ses ${n > 1 ? `${n} étapes partent` : 'étape part'} avec lui. ` : '') + 'Impossible de revenir en arrière.',
    yes: 'Supprimer', keep: 'Garder', or: 'ou',
    stateDone: 'Fait', stateOngoing: 'En cours', statePlanned: 'Prévu',
  },
  {
    done: 'Done', saving: 'Saving…', saved: 'Saved', unsaved: 'Not saved', title: 'Trip title', from: 'From', to: 'To',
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

/**
 * Where focus goes around the editor: `titleOf` (set by the new-trip prompt) puts it in the title of the
 * trip just created; `editOf` (set when the editor closes) brings it back to that trip's Edit button.
 */
export const editorFocus = { titleOf: null as number | null, editOf: null as number | null };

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
  const t = useT(M);
  const saving = useApp((s) => s.saving);
  const lastSave = useApp((s) => s.lastSave);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const { updateTrip, addStep, deleteTrip } = appStore.getState();
  const state: Record<TripState, string> = { done: t.stateDone, ongoing: t.stateOngoing, planned: t.statePlanned };

  useEffect(() => { if (saving) setSaved(true); }, [saving]);
  useEffect(() => { if (confirming) keep.current?.focus(); }, [confirming]);
  // Opening the editor moves focus into it; closing it gives focus back to the trip's Edit button.
  const [fromNew] = useState(() => editorFocus.titleOf === trip.id);
  useEffect(() => {
    (fromNew ? titleInput : heading).current?.focus({ preventScroll: true });
    editorFocus.titleOf = null;
    // only when going back to this trip's read-only panel (not to the list, nor on a development remount)
    return () => { if (location.hash === `#/trip/${trip.id}`) editorFocus.editOf = trip.id; };
  }, [trip.id, fromNew]);

  // the globe frames the whole route again, with the new step in it
  const choose = async (p: Place) => { if (await addStep(trip.id, { name: placeName(p.name), lat: p.lat, lng: p.lng })) onShowTrip(); };
  // Leave first, so the screen never shows the trip as missing; a failed delete brings it back with a notice.
  const remove = () => {
    replace('#/');
    deleteTrip(trip.id);
  };
  const status = saving ? t.saving : !saved ? '' : lastSave === 'failed' ? t.unsaved : t.saved;
  const placingNew = placing?.kind === 'new';

  return (
    <article className="trip editor" aria-labelledby="editor-title">
      <div className="trip-bar">
        <span className="save-state" data-saving={saving > 0} data-failed={!saving && saved && lastSave === 'failed'} data-shown={status !== ''} aria-live="polite">{status}</span>
        <a className="btn btn-small" href={`#/trip/${trip.id}`}>{t.done}</a>
      </div>

      <header className="editor-head">
        <span className="sticker" data-state={trip.state}>{state[trip.state]}</span>
        <h2 id="editor-title" ref={heading} tabIndex={-1} className="sr">{trip.title}</h2>
        <TextField inputRef={titleInput} className="title-input" label={t.title} value={trip.title} onSave={(title) => updateTrip(trip.id, { title })} />
        <div className="date-pair">
          <DateField label={t.from} value={trip.startDate} max={trip.endDate ?? undefined} onSave={(startDate) => updateTrip(trip.id, { startDate })} />
          <DateField label={t.to} value={trip.endDate} min={trip.startDate ?? undefined} onSave={(endDate) => updateTrip(trip.id, { endDate })} />
        </div>
      </header>

      <NoteField label={t.note} hint={t.pub} placeholder={t.notePh} value={trip.notePublic} onSave={(notePublic) => updateTrip(trip.id, { notePublic })} />
      <AlbumField value={trip.albumUrl} onSave={(albumUrl) => updateTrip(trip.id, { albumUrl })} />
      <CompanionsField trip={trip} />
      <ShareLink tripId={trip.id} />

      <section className="editor-steps" aria-labelledby="editor-steps">
        <h3 id="editor-steps">{t.steps}{trip.steps.length > 0 && <span className="count">{trip.steps.length}</span>}</h3>
        {trip.steps.length === 0
          ? <p className="muted empty-steps">{t.noSteps}</p>
          : <StepList trip={trip} openId={openId} onOpen={onOpen} renameId={renameId} onRenamed={onRenamed}
              movingId={placing?.kind === 'move' ? placing.stepId : null}
              onMoveOnMap={(s) => onPlacing(placing?.kind === 'move' && placing.stepId === s.id ? null : { kind: 'move', stepId: s.id })} onMoved={onShowTrip} />}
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
