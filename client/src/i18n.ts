// French or English. The choice is kept on the device; without a choice, follow the device language.
// Each screen file carries its texts: `const M = msgs({…French…}, {…English…})`, read through `tr(M)`.
// The app remounts entirely when the language changes (see App), so `tr` is read at render without a subscription.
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
  current = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* storage refused: the language holds for this visit */ }
  document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}
export function useLang(): Lang {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getLang);
}

/** The texts in the current language. */
export const tr = <T,>(m: Messages<T>): T => m[current] as T;
/** For dates and numbers. */
export const locale = (): string => (current === 'fr' ? 'fr-FR' : 'en-GB');
