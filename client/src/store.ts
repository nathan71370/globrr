import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Me } from './types.ts';

export type AppState = {
  /** message to show the member, already written in their language */
  error: string | null;
  notify(message: string): void;
  clearError(): void;
};

export function createAppStore(): StoreApi<AppState> {
  return createStore<AppState>((set) => ({
    error: null,
    notify: (message) => set({ error: message }),
    clearError: () => set({ error: null }),
  }));
}

export const appStore = createAppStore();
export const useApp = <T,>(selector: (s: AppState) => T): T => useStore(appStore, selector);

export const MeContext = createContext<Me | null>(null);
export const useMe = (): Me => useContext(MeContext)!;
