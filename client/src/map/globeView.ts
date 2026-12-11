// What the one globe of the session shows. The map itself lives in the app shell (Stage.tsx) and is
// never rebuilt; a screen that wants the globe renders <GlobeView …/> with what to draw, and the stage
// follows. When no screen asks for it (Members, Settings), the globe is hidden and paused.
import { useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { Owner } from '../store.ts';
import type { Trip } from '../types.ts';

/** Where to fly. A new object flies again, even to the same place. */
export type Focus = { tripId: number } | { lat: number; lng: number; zoom: number } | null;

export type GlobeViewState = {
  /** a screen is showing the globe */
  active: boolean;
  /** whose trips these are (`null`: the viewer's own) */
  owner: Owner;
  /** `null` while that owner's trips are loading: the globe then shows none (never someone else's) */
  trips: Trip[] | null;
  selectedId: number | null;
  focus: Focus;
  /** placing a step: a click on the globe reports the point instead of selecting */
  picking: boolean;
  /** countries this owner wishes to visit (stippled, lighter than visited ones) */
  wished: string[];
};

export type GlobeHandlers = {
  onSelectTrip(id: number): void;
  onSelectStep(tripId: number, stepId: number): void;
  onPick?(lat: number, lng: number): void;
};

export const globeView = createStore<GlobeViewState>(() => ({
  active: false, owner: null, trips: null, selectedId: null, focus: null, picking: false,
  wished: [],
}));
const NO_WISHES: string[] = [];
export const useGlobeView = <T,>(selector: (s: GlobeViewState) => T): T => useStore(globeView, selector);

/** The handlers of the screen showing the globe, read by the map's own event listeners. */
export const globeHandlers: { current: GlobeHandlers | null } = { current: null };

type Props = Pick<GlobeViewState, 'owner' | 'trips' | 'selectedId' | 'focus'> & Partial<Pick<GlobeViewState, 'wished'>> & GlobeHandlers;

/** Puts the globe behind the screen that renders it, showing these trips (and wished countries). Renders nothing itself. */
export function GlobeView({ owner, trips, selectedId, focus, wished = NO_WISHES, onSelectTrip, onSelectStep, onPick }: Props) {
  const handlers = useRef<GlobeHandlers>({ onSelectTrip, onSelectStep, onPick });
  handlers.current = { onSelectTrip, onSelectStep, onPick };
  const picking = !!onPick;

  useLayoutEffect(() => {
    globeView.setState({ active: true, owner, trips, selectedId, focus, picking, wished });
  }, [owner, trips, selectedId, focus, picking, wished]);
  useLayoutEffect(() => {
    const mine: GlobeHandlers = {
      onSelectTrip: (id) => handlers.current.onSelectTrip(id),
      onSelectStep: (tripId, stepId) => handlers.current.onSelectStep(tripId, stepId),
      onPick: (lat, lng) => handlers.current.onPick?.(lat, lng),
    };
    globeHandlers.current = mine;
    return () => {
      // Another screen's GlobeView may already have taken over (it runs after this cleanup in the same commit).
      if (globeHandlers.current === mine) globeHandlers.current = null;
      globeView.setState({ active: false, picking: false });
    };
  }, []);
  return null;
}
