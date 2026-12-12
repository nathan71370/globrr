// French or English. The choice is kept on the device; without a choice, follow the device language.
// Each screen file carries its texts: `const M = msgs({…French…}, {…English…})`, read in components through
// `useT(M)`, which redraws them when the language changes (nothing is remounted, drafts being typed stay).
// `tr(M)` reads the current language once, for code outside React (api.ts).
import { createLang, resolveLang, type Lang } from '@azrodorza/inkrr';
import { useLang as useStoredLang } from '@azrodorza/inkrr/react';

export { resolveLang, type Lang };
/** The language store (Inkrr): kept on the device under `globrr-lang`, read by the header's language button. */
export const lang = createLang('globrr');

type Text = string | ((...args: never[]) => string);
type Same<T> = { [K in keyof T]: T[K] extends (...args: infer A) => string ? (...args: A) => string : string };
export type Messages<T> = { fr: T; en: Same<T> };

/** A file's texts in both languages: English must have the same keys as French. */
export const msgs = <T extends Record<string, Text>>(fr: T, en: Same<T>): Messages<T> => ({ fr, en });

export const getLang = (): Lang => lang.get();
export const setLang = (next: Lang): void => { if (next !== lang.get()) lang.set(next); };
/** Calls `cb` after each language change; returns the way to stop. */
export const subscribeLang = (cb: () => void): (() => void) => lang.subscribe(cb);
export const useLang = (): Lang => useStoredLang(lang);

/** The texts in the current language, outside React (no redraw when it changes). */
export const tr = <T,>(m: Messages<T>): T => m[lang.get()] as T;
/** The texts in the current language, for a component: it redraws when the language changes. */
export const useT = <T,>(m: Messages<T>): T => m[useLang()] as T;
/** For dates and numbers. */
export const locale = (): string => (lang.get() === 'fr' ? 'fr-FR' : 'en-GB');
