import { useEffect, useState } from 'react';
import { duration } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { appStore } from '../store.ts';
import { MODE_ICONS as ICONS } from '../transportIcons.ts';
import type { Step, TransportMode } from '../types.ts';

export const MODES: readonly TransportMode[] = ['plane', 'train', 'car', 'bus', 'boat', 'walk'];

const M = msgs(
  {
    from: (name: string) => `Trajet depuis ${name}`, plane: 'Avion', train: 'Train', car: 'Voiture', bus: 'Bus', boat: 'Bateau', walk: 'À pied',
    hours: 'Heures de trajet', minutes: 'Minutes de trajet', time: 'Durée', road: 'Par la route, le tracé suit le vrai trajet.',
  },
  {
    from: (name) => `Getting there from ${name}`, plane: 'Plane', train: 'Train', car: 'Car', bus: 'Bus', boat: 'Boat', walk: 'On foot',
    hours: 'Hours of travel', minutes: 'Minutes of travel', time: 'Time', road: 'By road, the line follows the real route.',
  },
);

export const ModeIcon = ({ mode }: { mode: TransportMode }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d={ICONS[mode]} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

/** In a trip's route: how one got to this step, and how long it took. Nothing without a means of transport. */
export function LegLine({ step }: { step: Step }) {
  const t = useT(M);
  const lang = useLang();
  if (!step.transport) return null;
  return (
    <p className="route-leg"><ModeIcon mode={step.transport} />{t[step.transport]}{step.transportMinutes !== null && <> · {duration(step.transportMinutes, lang === 'fr' ? 'fr-FR' : 'en-GB')}</>}</p>
  );
}

/** In the editor, on every step but the first: the means of transport from the step before (one, or none) and the travel time. */
export function LegField({ tripId, step, prev }: { tripId: number; step: Step; prev: Step }) {
  const t = useT(M);
  const { updateStep } = appStore.getState();
  const [h, setH] = useState('');
  const [min, setMin] = useState('');
  useEffect(() => {
    setH(step.transportMinutes === null ? '' : String(Math.floor(step.transportMinutes / 60)));
    setMin(step.transportMinutes === null ? '' : String(step.transportMinutes % 60));
  }, [step.transportMinutes]);
  const save = () => {
    const total = h.trim() === '' && min.trim() === '' ? null : Math.max(0, Math.round(Number(h) || 0)) * 60 + Math.max(0, Math.round(Number(min) || 0));
    if (total !== step.transportMinutes && (total === null || total <= 31 * 24 * 60)) void updateStep(tripId, step.id, { transportMinutes: total });
  };
  return (
    <div className="leg-field" role="group" aria-labelledby={`leg-${step.id}`}>
      <span id={`leg-${step.id}`} className="field-label">{t.from(prev.name)}</span>
      <div className="chips">
        {MODES.map((mode) => (
          <button key={mode} type="button" className="chip" aria-pressed={step.transport === mode}
            onClick={() => void updateStep(tripId, step.id, step.transport === mode ? { transport: null, transportMinutes: null } : { transport: mode })}>
            <ModeIcon mode={mode} />{t[mode]}
          </button>
        ))}
      </div>
      {step.transport && (
        <div className="leg-time">
          <span className="field-label">{t.time}</span>
          <input className="field" type="number" inputMode="numeric" min={0} max={744} aria-label={t.hours} value={h} onChange={(e) => setH(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span>h</span>
          <input className="field" type="number" inputMode="numeric" min={0} max={59} aria-label={t.minutes} value={min} onChange={(e) => setMin(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /><span>min</span>
          {(step.transport === 'car' || step.transport === 'bus') && <small className="muted">{t.road}</small>}
        </div>
      )}
    </div>
  );
}
