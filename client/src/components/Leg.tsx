import { useEffect, useState } from 'react';
import { duration } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { appStore } from '../store.ts';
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

const ICONS: Record<TransportMode, string> = {
  plane: 'M2 9.5 14 3l-2.5 11-3-4.5L2 9.5Zm6.5 0L14 3',
  train: 'M4.5 2.5h7a1.5 1.5 0 0 1 1.5 1.5v6a2 2 0 0 1-2 2h-6a2 2 0 0 1-2-2V4a1.5 1.5 0 0 1 1.5-1.5ZM3 7.5h10M5 14l1.2-2M11 14l-1.2-2',
  car: 'M2.5 11.5v-3l1.6-3.6A1.5 1.5 0 0 1 5.5 4h5a1.5 1.5 0 0 1 1.4.9l1.6 3.6v3M2.5 8.5h11M2.5 11.5h11M4 11.5V13M12 11.5V13',
  bus: 'M3.5 3.5A1.5 1.5 0 0 1 5 2h6a1.5 1.5 0 0 1 1.5 1.5v8h-9v-8ZM3.5 8h9M5 11.5V13.5M11 11.5V13.5',
  boat: 'M2 10.5h12l-1.8 3H3.8L2 10.5ZM8 10.5V2.5l4.5 6H8',
  walk: 'M8.5 3.2a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8ZM6 14.5l1.5-4-1.5-2 .8-3.2L9.5 6l1 2.2 2 .8M9 14.5l-.5-3.5',
};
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
