import { useState } from 'react';
import { haversineKm } from '../../../server/src/geo.ts';
import { nameOf, useCountryList } from '../countries.ts';
import { placeName, stepBounds } from '../editing.ts';
import { dateRange } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { move } from '../reorder.ts';
import { appStore } from '../store.ts';
import type { Step, Trip } from '../types.ts';
import { AlbumField } from './AlbumField.tsx';
import { DateField, NoteField, TextField } from './Fields.tsx';
import { LegField } from './Leg.tsx';
import { PlaceSearch } from './PlaceSearch.tsx';
import { useDragReorder } from './useDragReorder.ts';

const M = msgs(
  {
    steps: 'Étapes', grip: (name: string, n: number, of: number) => `Déplacer ${name}, étape ${n} sur ${of}`,
    gripHint: 'Glisse pour changer l’ordre, ou utilise les flèches haut et bas.',
    moved: (name: string, n: number, of: number) => `${name} : étape ${n} sur ${of}.`,
    name: 'Nom de l’étape', arrive: 'Arrivée', leave: 'Départ', note: 'Note', pub: 'visible par les autres membres',
    notePh: 'Ce qu’il faut retenir de cette étape', moveOnMap: 'Déplacer sur la carte', movingOnMap: 'Clique sur le globe…', remove: 'Supprimer l’étape',
    noDates: 'Sans dates', change: 'Changer de lieu', changePh: 'Chercher le bon lieu', changeHint: 'L’étape prend le nom et la position du lieu choisi ; ses dates, sa note et ses photos restent.',
  },
  {
    steps: 'Steps', grip: (name, n, of) => `Move ${name}, step ${n} of ${of}`,
    gripHint: 'Drag to change the order, or use the up and down arrow keys.',
    moved: (name, n, of) => `${name}: step ${n} of ${of}.`,
    name: 'Step name', arrive: 'Arrive', leave: 'Leave', note: 'Note', pub: 'visible to other members',
    notePh: 'What to remember about this step', moveOnMap: 'Move on the map', movingOnMap: 'Click on the globe…', remove: 'Delete the step',
    noDates: 'No dates', change: 'Change the place', changePh: 'Search the right place', changeHint: 'The step takes the name and position of the place chosen; its dates, note and photos stay.',
  },
);

/** A place chosen by the search this close to a step of the same name is that step's place. */
const SAME_NAME_KM = 50;

export const Grip = () => (
  <svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true">
    {[3, 9, 15].flatMap((y) => [<circle key={`a${y}`} cx="3" cy={y} r="1.5" />, <circle key={`b${y}`} cx="9" cy={y} r="1.5" />])}
  </svg>
);
const Chevron = () => <svg className="chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
export const Pin = () => <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 14.5s5-4.6 5-8.3a5 5 0 0 0-10 0c0 3.7 5 8.3 5 8.3Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><circle cx="8" cy="6.2" r="1.7" fill="currentColor" /></svg>;

type Props = {
  trip: Trip;
  /** the step shown open (one at a time) */
  openId: number | null;
  onOpen(step: Step | null): void;
  /** a step just placed on the map: its name is put in edit mode, text selected */
  renameId: number | null;
  onRenamed(): void;
  /** the step being moved on the map, if any */
  movingId: number | null;
  onMoveOnMap(step: Step): void;
  /** a step took another place from the search: the globe frames the route again */
  onMoved?(): void;
};

/** The trip's steps, in order: drag a row by its grip (mouse or touch) or move it with the arrow keys. */
export function StepList({ trip, openId, onOpen, renameId, onRenamed, movingId, onMoveOnMap, onMoved }: Props) {
  const t = useT(M);
  const { reorderSteps, updateStep, deleteStep } = appStore.getState();
  const [said, setSaid] = useState('');
  const steps = trip.steps;
  const lang = useLang();
  const { byCode } = useCountryList();
  const ids = steps.map((s) => s.id);

  const reorder = (from: number, to: number) => {
    const next = move(ids, from, to);
    if (next === ids) return;
    reorderSteps(trip.id, next);
    setSaid(t.moved(steps[from].name, to + 1, steps.length));
  };
  const { list, drag, grip, rowStyle } = useDragReorder<HTMLOListElement>(ids, reorder);

  return (
    <>
      <ol ref={list} className="edit-steps" data-dragging={drag ? 'true' : undefined} aria-label={t.steps}>
        {steps.map((s, i) => {
          const open = s.id === openId;
          const lifted = drag?.id === s.id;
          const when = dateRange(s.arriveDate, s.leaveDate);
          const b = stepBounds(trip, s);
          // where the step really is, whatever its name says (a renamed step does not move)
          const country = s.countryCode ? byCode.get(s.countryCode) : undefined;
          const where = country ? nameOf(country, lang) : null;
          return (
            <li key={s.id} data-id={s.id} className="edit-step" data-open={open} data-lifted={lifted || undefined} style={rowStyle(i)}>
              <div className="edit-step-row">
                <button type="button" className="grip" aria-label={t.grip(s.name, i + 1, steps.length)} aria-describedby="grip-hint" {...grip(i)}><Grip /></button>
                <span className="route-n">{i + 1}</span>
                <button type="button" className="edit-step-toggle" aria-expanded={open} onClick={() => onOpen(open ? null : s)}>
                  <span className="edit-step-name">{s.name}</span>
                  <span className="edit-step-when">{where && <><span className="edit-step-where">{where}</span> · </>}{when ?? t.noDates}</span>
                  <Chevron />
                </button>
              </div>
              {open && (
                <div className="edit-step-body">
                  <TextField value={s.name} label={t.name} onSave={(name) => updateStep(trip.id, s.id, { name })}
                    selectOnMount={renameId === s.id} onSelected={onRenamed} />
                  <div className="edit-step-place">
                    <span className="field-label">{t.change}</span>
                    <PlaceSearch label={t.change} placeholder={t.changePh} onFallback={() => onMoveOnMap(s)}
                      onChoose={(p) => {
                        const name = placeName(p.name);
                        // the place of another step of the trip (the hotel one comes back to): the very same point, not the search's
                        const same = steps.find((x) => x.id !== s.id && x.name.trim().toLowerCase() === name.toLowerCase() && haversineKm(x, p) <= SAME_NAME_KM);
                        void updateStep(trip.id, s.id, { name, lat: same?.lat ?? p.lat, lng: same?.lng ?? p.lng }).then((ok) => { if (ok) onMoved?.(); });
                      }} />
                    <small className="muted">{t.changeHint}</small>
                  </div>
                  <div className="date-pair">
                    <DateField label={t.arrive} value={s.arriveDate} min={b.arrive.min} max={b.arrive.max} onSave={(arriveDate) => updateStep(trip.id, s.id, { arriveDate })} />
                    <DateField label={t.leave} value={s.leaveDate} min={b.leave.min} max={b.leave.max} onSave={(leaveDate) => updateStep(trip.id, s.id, { leaveDate })} />
                  </div>
                  {i > 0 && <LegField tripId={trip.id} step={s} prev={steps[i - 1]} />}
                  <NoteField label={t.note} hint={t.pub} value={s.note} placeholder={t.notePh} onSave={(note) => updateStep(trip.id, s.id, { note })} />
                  <AlbumField value={s.albumUrl} onSave={(albumUrl) => updateStep(trip.id, s.id, { albumUrl })} />
                  <div className="edit-step-actions">
                    <button type="button" className="btn btn-quiet btn-small" aria-pressed={movingId === s.id} onClick={() => onMoveOnMap(s)}>
                      <Pin />{movingId === s.id ? t.movingOnMap : t.moveOnMap}
                    </button>
                    <button type="button" className="link danger" onClick={() => { onOpen(null); deleteStep(trip.id, s.id); }}>{t.remove}</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p id="grip-hint" className="sr">{t.gripHint}</p>
      <p className="sr" role="status" aria-live="polite">{said}</p>
    </>
  );
}
