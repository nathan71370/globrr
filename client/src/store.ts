import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api, type StepFields, type TripFields } from './api.ts';
import type { Me, Step, Trip } from './types.ts';

export type AppState = {
  /** message to show the member, already written in their language */
  error: string | null;
  notify(message: string): void;
  clearError(): void;

  /** the trips on the globe; `null` until loaded */
  trips: Trip[] | null;
  /** whose trips they are (`null`: the viewer's own) */
  tripsOf: number | null;
  tripsFailed: boolean;
  /** The open trip is not kept here: the route (`#/trip/:id`) is the one source of truth. */
  loadTrips(userId?: number): Promise<void>;

  /** edits sent and not answered yet */
  saving: number;
  /** how the latest answered edit went (`null`: none yet) */
  lastSave: 'ok' | 'failed' | null;
  /** steps of this trip sent and not added yet (to number a new one) */
  pendingSteps(tripId: number): number;
  /** Each action below replaces the trip with the one the server answers; on failure it says why and returns null / false. */
  createTrip(b: Pick<TripFields, 'title'> & Partial<TripFields>): Promise<Trip | null>;
  /** Edits show at once; a failed one is taken back (newer edits stay). */
  updateTrip(id: number, patch: Partial<TripFields>): Promise<boolean>;
  deleteTrip(id: number): Promise<boolean>;
  addStep(tripId: number, b: Pick<StepFields, 'name' | 'lat' | 'lng'> & Partial<StepFields>): Promise<Trip | null>;
  updateStep(tripId: number, stepId: number, patch: Partial<StepFields>): Promise<boolean>;
  deleteStep(tripId: number, stepId: number): Promise<boolean>;
  reorderSteps(tripId: number, ids: number[]): Promise<boolean>;
};

type Deps = Pick<typeof api, 'trips' | 'createTrip' | 'updateTrip' | 'deleteTrip' | 'addStep' | 'updateStep' | 'deleteStep' | 'reorderSteps'>;

/** The server's order: dated trips by start date, newest first, then undated ones, newest first. */
const sortTrips = (trips: Trip[]): Trip[] => [...trips].sort((a, b) => {
  if (!a.startDate !== !b.startDate) return a.startDate ? -1 : 1;
  if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate < b.startDate ? 1 : -1;
  return b.id - a.id;
});

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The edits of one trip in flight. They reach the server one after the other, so each answer is the trip with
 * every earlier edit applied; what is shown is the last answer plus the edits still waiting (`pending`).
 */
type Queue = { base: Trip; pending: { apply(t: Trip): Trip }[]; inFlight: number; adding: number; tail: Promise<unknown> };

export function createAppStore(deps: Partial<Deps> = {}): StoreApi<AppState> {
  const d: Deps = { ...api, ...deps };
  const queues = new Map<number, Queue>();

  return createStore<AppState>((set, get) => {
    const put = (trip: Trip) => {
      const trips = get().trips;
      if (trips?.some((t) => t.id === trip.id)) set({ trips: sortTrips(trips.map((t) => (t.id === trip.id ? trip : t))) });
    };

    /** Sends `request` after the trip's earlier edits; `apply` (if any) shows the edit before the answer. */
    async function edit(tripId: number, apply: ((t: Trip) => Trip) | null, request: () => Promise<Trip>): Promise<Trip | null> {
      const current = get().trips?.find((t) => t.id === tripId);
      if (!current) return null;
      let q = queues.get(tripId);
      if (!q) { q = { base: current, pending: [], inFlight: 0, adding: 0, tail: Promise.resolve() }; queues.set(tripId, q); }
      const entry = apply ? { apply } : null;
      if (entry) { q.pending.push(entry); put(entry.apply(current)); }
      q.inFlight++;
      set((s) => ({ saving: s.saving + 1 }));
      const run = q.tail.then(request);
      q.tail = run.catch(() => {});
      let answer: Trip | null = null;
      try {
        answer = await run;
        q.base = answer;
        set({ lastSave: 'ok' });
      } catch (err) {
        get().notify(messageOf(err));
        set({ lastSave: 'failed' });
      }
      if (entry) q.pending.splice(q.pending.indexOf(entry), 1);
      put(q.pending.reduce((t, p) => p.apply(t), q.base));
      if (--q.inFlight === 0) queues.delete(tripId);
      set((s) => ({ saving: s.saving - 1 }));
      return answer;
    }
    const mapSteps = (fn: (steps: Step[]) => Step[]) => (t: Trip): Trip => ({ ...t, steps: fn(t.steps) });

    return {
      error: null,
      notify: (message) => set({ error: message }),
      clearError: () => set({ error: null }),

      trips: null,
      tripsOf: null,
      tripsFailed: false,
      async loadTrips(userId) {
        const owner = userId ?? null;
        // Another member's globe: do not show the previous one while loading.
        if (owner !== get().tripsOf) set({ trips: null, tripsOf: owner });
        set({ tripsFailed: false });
        try {
          const trips = await d.trips(userId);
          if (get().tripsOf === owner) set({ trips });
        } catch (err) {
          if (get().tripsOf !== owner) return;
          set({ tripsFailed: true });
          get().notify(messageOf(err));
        }
      },

      saving: 0,
      lastSave: null,
      pendingSteps: (tripId) => queues.get(tripId)?.adding ?? 0,
      async createTrip(b) {
        try {
          const trip = await d.createTrip(b);
          const { trips, tripsOf } = get();
          if (trips && tripsOf === null) set({ trips: sortTrips([...trips, trip]) });
          else {
            // The list is not there (still loading, failed, or another member's): show the new trip alone for now
            // and load the real list, so the editor finds the trip it is asked to open.
            if (tripsOf === null) set({ trips: [trip] });
            void get().loadTrips();
          }
          return trip;
        } catch (err) {
          get().notify(messageOf(err));
          return null;
        }
      },
      updateTrip: async (id, patch) => !!(await edit(id, (t) => ({ ...t, ...patch }), () => d.updateTrip(id, patch))),
      // The trip leaves the list at once (so edits made from now on are dropped), and the server is asked
      // only once the edits already sent have been answered; a failure brings it back.
      async deleteTrip(id) {
        const at = get().trips?.findIndex((t) => t.id === id) ?? -1;
        const trip = at < 0 ? null : get().trips![at];
        if (!trip) return false;
        set((s) => ({ trips: s.trips?.filter((t) => t.id !== id) ?? null }));
        try {
          await queues.get(id)?.tail;
          await d.deleteTrip(id);
          return true;
        } catch (err) {
          const back = queues.get(id)?.base ?? trip;
          set((s) => ({ trips: s.trips ? [...s.trips.slice(0, at), back, ...s.trips.slice(at)] : s.trips }));
          get().notify(messageOf(err));
          return false;
        }
      },
      async addStep(tripId, b) {
        const result = edit(tripId, null, () => d.addStep(tripId, b));
        const q = queues.get(tripId); // set by `edit` unless the trip is unknown
        if (q) q.adding++;
        try { return await result; } finally { if (q) q.adding--; }
      },
      updateStep: async (tripId, stepId, patch) =>
        !!(await edit(tripId, mapSteps((steps) => steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s))), () => d.updateStep(stepId, patch))),
      deleteStep: async (tripId, stepId) =>
        !!(await edit(tripId, mapSteps((steps) => steps.filter((s) => s.id !== stepId)), () => d.deleteStep(stepId))),
      reorderSteps: async (tripId, ids) => !!(await edit(
        tripId,
        mapSteps((steps) => [...steps].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))),
        () => d.reorderSteps(tripId, ids),
      )),
    };
  });
}

export const appStore = createAppStore();
export const useApp = <T,>(selector: (s: AppState) => T): T => useStore(appStore, selector);

export const MeContext = createContext<Me | null>(null);
export const useMe = (): Me => useContext(MeContext)!;
