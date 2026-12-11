import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api } from './api.ts';
import type { Me, Trip } from './types.ts';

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
  selectedTripId: number | null;
  loadTrips(userId?: number): Promise<void>;
  selectTrip(id: number | null): void;
};

type Deps = { trips: (userId?: number) => Promise<Trip[]> };

export function createAppStore(deps: Deps = { trips: api.trips }): StoreApi<AppState> {
  return createStore<AppState>((set, get) => ({
    error: null,
    notify: (message) => set({ error: message }),
    clearError: () => set({ error: null }),

    trips: null,
    tripsOf: null,
    tripsFailed: false,
    selectedTripId: null,
    async loadTrips(userId) {
      const owner = userId ?? null;
      // Another member's globe: do not show the previous one while loading.
      if (owner !== get().tripsOf) set({ trips: null, tripsOf: owner });
      set({ tripsFailed: false });
      try {
        const trips = await deps.trips(userId);
        if (get().tripsOf === owner) set({ trips });
      } catch (err) {
        if (get().tripsOf !== owner) return;
        set({ tripsFailed: true });
        get().notify(err instanceof Error ? err.message : String(err));
      }
    },
    selectTrip: (id) => set({ selectedTripId: id }),
  }));
}

export const appStore = createAppStore();
export const useApp = <T,>(selector: (s: AppState) => T): T => useStore(appStore, selector);

export const MeContext = createContext<Me | null>(null);
export const useMe = (): Me => useContext(MeContext)!;
