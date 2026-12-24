// What the one globe of the session shows. The map itself lives in the app shell (Stage.tsx) and is
// never rebuilt; a screen that wants the globe renders <GlobeView …/> with what to draw, and the stage
// follows. When no screen asks for it (Members, Settings), the globe is hidden and paused.
import { useLayoutEffect, useRef } from 'react';
import type { Map as MapLibre, PaddingOptions } from 'maplibre-gl';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { Owner } from '../store.ts';
import type { Trip } from '../types.ts';
import type { Box } from './camera.ts';

/** Where to fly: a trip, a place, or what frames a set of places (`fit`). A new object flies again, even to the same place. */
export type Focus = { tripId: number } | { lat: number; lng: number; zoom: number } | { fit: { lat: number; lng: number }[] } | null;

/** A numbered place on the globe (an AI idea). */
export type Pin = { lat: number; lng: number; label: string };

/** The drawn country: which, whether lit, and where (its point and box, for the marker of a tiny one). */
export type DrawHighlight = { code: string; lit: boolean; point: [number, number]; box: Box };

export type GlobeViewState = {
  /** a screen is showing the globe */
  active: boolean;
  /** whose trips these are (`null`: the viewer's own) */
  owner: Owner;
  /** `null` while that owner's trips are loading: the globe then shows none (never someone else's) */
  trips: Trip[] | null;
  selectedId: number | null;
  /** the steps alone, without the lines joining them (the favourites filter) */
  stepsOnly: boolean;
  focus: Focus;
  /** placing a step: a click on the globe reports the point instead of selecting */
  picking: boolean;
  /** countries this owner wishes to visit (stippled, lighter than visited ones) */
  wished: string[];
  /** the globe takes the whole main area (the draw), not only the column beside the panel */
  full: boolean;
  /** with `full` on a wide screen: room kept clear on the left (a card floating there), in px */
  insetLeft: number;
  /** the trips step aside, countries stay (the draw) */
  quiet: boolean;
  /** the drawn country and whether its outline is lit */
  highlight: DrawHighlight | null;
  /** a screen drives the camera (see `globeCamera`): the globe's own flights and padding changes wait */
  directed: boolean;
  /** numbered places (the AI ideas), in order */
  pins: Pin[];
  /** the pin in colour (hovered or chosen), by index */
  pinSelected: number | null;
};

/**
 * A screen's hold on the camera, for an animation of its own (the draw). Taking it stops the idle turn and turns the
 * member's input off; `input` turns it back on (or off) while still holding the camera, `release` gives everything back.
 */
export type CameraLease = {
  map: MapLibre;
  /** the padding the globe keeps (the phone's sheet), to land with and to go back to */
  inset: Required<PaddingOptions>;
  /** the camera when taken */
  start: { center: [number, number]; zoom: number };
  /**
   * Gives the camera back, input on again. `restore`: back to where it was when taken (`'jump'` at once, used when
   * leaving the screen); otherwise it stays where the screen left it, with the globe's own padding back.
   */
  release(o?: { restore?: 'jump' }): void;
  /** the member's dragging, zooming and rotating: on between runs (the result, the options), off while one plays */
  input(on: boolean): void;
};

/** Set by the globe once its map is ready; `take` answers null before (or while another screen holds it). */
export const globeCamera: { take: (() => CameraLease | null) | null } = { take: null };

export type GlobeHandlers = {
  onSelectTrip(id: number): void;
  onSelectStep(tripId: number, stepId: number): void;
  onPick?(lat: number, lng: number): void;
  /** a pin was clicked (its index) */
  onSelectPin?(index: number): void;
};

export const globeView = createStore<GlobeViewState>(() => ({
  active: false, owner: null, trips: null, selectedId: null, stepsOnly: false, focus: null, picking: false,
  wished: [], full: false, insetLeft: 0, quiet: false, highlight: null, directed: false, pins: [], pinSelected: null,
}));
const NO_WISHES: string[] = [];
const NO_PINS: Pin[] = [];
export const useGlobeView = <T,>(selector: (s: GlobeViewState) => T): T => useStore(globeView, selector);

/** The handlers of the screen showing the globe, read by the map's own event listeners. */
export const globeHandlers: { current: GlobeHandlers | null } = { current: null };

type Props = Pick<GlobeViewState, 'owner' | 'trips' | 'selectedId' | 'focus'> & Partial<Pick<GlobeViewState, 'stepsOnly' | 'wished' | 'full' | 'insetLeft' | 'pins' | 'pinSelected'>> & GlobeHandlers;

/**
 * Puts the globe behind the screen that renders it, showing these trips (and wished countries). Renders nothing
 * itself. `full`: the globe takes the whole main area. What only the draw changes (`quiet`, `highlight`) is set on
 * the store directly by it, and put back when it leaves.
 */
export function GlobeView({ owner, trips, selectedId, stepsOnly = false, focus, wished = NO_WISHES, full = false, insetLeft = 0, pins = NO_PINS, pinSelected = null, onSelectTrip, onSelectStep, onPick, onSelectPin }: Props) {
  const handlers = useRef<GlobeHandlers>({ onSelectTrip, onSelectStep, onPick, onSelectPin });
  handlers.current = { onSelectTrip, onSelectStep, onPick, onSelectPin };
  const picking = !!onPick;

  useLayoutEffect(() => {
    globeView.setState({ active: true, owner, trips, selectedId, stepsOnly, focus, picking, wished, full, insetLeft, pins, pinSelected });
  }, [owner, trips, selectedId, stepsOnly, focus, picking, wished, full, insetLeft, pins, pinSelected]);
  useLayoutEffect(() => {
    const mine: GlobeHandlers = {
      onSelectTrip: (id) => handlers.current.onSelectTrip(id),
      onSelectStep: (tripId, stepId) => handlers.current.onSelectStep(tripId, stepId),
      onPick: (lat, lng) => handlers.current.onPick?.(lat, lng),
      onSelectPin: (i) => handlers.current.onSelectPin?.(i),
    };
    globeHandlers.current = mine;
    return () => {
      // Another screen's GlobeView may already have taken over (it runs after this cleanup in the same commit).
      if (globeHandlers.current === mine) globeHandlers.current = null;
      globeView.setState({ active: false, stepsOnly: false, picking: false, full: false, insetLeft: 0, quiet: false, highlight: null, pins: NO_PINS, pinSelected: null });
    };
  }, []);
  return null;
}
