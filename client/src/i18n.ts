// Français ou anglais. Le choix est gardé sur l'appareil ; sans choix, on suit la langue de l'appareil.
// Chaque fichier d'écran porte ses textes : `const M = msgs({…français…}, {…anglais…})`, lus par `tr(M)`.
// L'application se remonte entièrement quand la langue change (voir App), donc `tr` se lit au rendu sans abonnement.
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

/** Les textes d'un fichier dans les deux langues : l'anglais doit avoir les mêmes clés que le français. */
export const msgs = <T extends Record<string, Text>>(fr: T, en: Same<T>): Messages<T> => ({ fr, en });

const read = (): Lang => {
  try { return resolveLang(localStorage.getItem(KEY), navigator.language); } catch { return 'en'; }
};
let current: Lang = typeof window === 'undefined' ? 'fr' : read();
const listeners = new Set<() => void>();

export const getLang = (): Lang => current;
export function setLang(lang: Lang): void {
  current = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* stockage refusé : la langue vaut pour cette visite */ }
  document.documentElement.lang = lang;
  listeners.forEach((l) => l());
}
export function useLang(): Lang {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getLang);
}

/** Les textes dans la langue courante. */
export const tr = <T,>(m: Messages<T>): T => m[current] as T;
/** Pour les dates et les nombres. */
export const locale = (): string => (current === 'fr' ? 'fr-FR' : 'en-GB');
