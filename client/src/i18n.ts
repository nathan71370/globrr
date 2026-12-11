// French or English. The choice is kept on the device; without a choice, follow the device language.
// Each screen file carries its texts: `const M = msgs({…French…}, {…English…})`, read in components through
// `useT(M)`, which redraws them when the language changes (nothing is remounted, drafts being typed stay).
// `tr(M)` reads the current language once, for code outside React (api.ts).
import { useSyncExternalStore } from 'react';

export type Lang = 'fr' | 'en';
const KEY = 'globrr-lang';

export function resolveLang(stored: string | null, device: string | undefined): Lang {
  if (stored === 'fr' || stored === 'en') return stored;
  return device?.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

type Text = string | ((...args: never[]) => string);
type Same<T> = { [K in keyof T]: T[K] extends (...args: infer A) => string ? (...args: A) => string : string };
export type Messages<T> = { fr: T; en: Same<T> };

/** A file's texts in both languages: English must have the same keys as French. */
export const msgs = <T extends Record<string, Text>>(fr: T, en: Same<T>): Messages<T> => ({ fr, en });

const read = (): Lang => {
  try { return resolveLang(localStorage.getItem(KEY), navigator.language); } catch { return 'en'; }
};
let current: Lang = typeof window === 'undefined' ? 'fr' : read();
const listeners = new Set<() => void>();

export const getLang = (): Lang => current;
export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* storage refused: the language holds for this visit */ }
  // Screen readers and the browser's own texts (date pickers, hyphenation) follow the page language.
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}
/** Calls `cb` after each language change; returns the way to stop. */
export function subscribeLang(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang);
}

/** The texts in the current language, outside React (no redraw when it changes). */
export const tr = <T,>(m: Messages<T>): T => m[current] as T;
/** The texts in the current language, for a component: it redraws when the language changes. */
export const useT = <T,>(m: Messages<T>): T => m[useLang()] as T;
/** For dates and numbers. */
export const locale = (): string => (current === 'fr' ? 'fr-FR' : 'en-GB');
