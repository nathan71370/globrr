import { afterEach, describe, expect, test, vi } from 'vitest';
import { getLang, locale, msgs, resolveLang, setLang, subscribeLang, tr } from './i18n.ts';

test('the chosen language wins, else the device’s, else English', () => {
  expect(resolveLang('fr', 'en-US')).toBe('fr');
  expect(resolveLang('en', 'fr-FR')).toBe('en');
  expect(resolveLang(null, 'fr-CA')).toBe('fr');
  expect(resolveLang(null, 'en-GB')).toBe('en');
  expect(resolveLang(null, 'de-DE')).toBe('en');
  expect(resolveLang('klingon', 'fr')).toBe('fr');
  expect(resolveLang(null, undefined)).toBe('en');
});

test('a set of texts reads in the requested language, functions included', () => {
  const M = msgs({ hello: 'Bonjour', games: (n: number) => `${n} jeux` }, { hello: 'Hello', games: (n) => `${n} games` });
  expect(M.fr.hello).toBe('Bonjour');
  expect(M.en.games(3)).toBe('3 games');
});

describe('switching language without reloading anything', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const page = () => {
    const html = { lang: 'fr' };
    const saved = new Map<string, string>();
    // Inkrr's store only touches the page when there is one.
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', { documentElement: html });
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
    return { html, saved };
  };

  test('subscribers hear the change, and texts, dates and numbers follow at once', () => {
    page();
    const M = msgs({ hello: 'Bonjour' }, { hello: 'Hello' });
    setLang('fr');
    const heard: string[] = [];
    const stop = subscribeLang(() => heard.push(getLang()));
    setLang('en');
    expect(heard).toEqual(['en']);
    expect(tr(M).hello).toBe('Hello');
    expect(locale()).toBe('en-GB');
    stop();
    setLang('fr');
    expect(heard).toEqual(['en']);
    expect(tr(M).hello).toBe('Bonjour');
    expect(locale()).toBe('fr-FR');
  });

  test('the page’s <html lang> and the saved choice follow', () => {
    const { html, saved } = page();
    setLang('en');
    expect(html.lang).toBe('en');
    expect(saved.get('globrr-lang')).toBe('en');
    setLang('fr');
    expect(html.lang).toBe('fr');
  });

  test('choosing the language already shown changes nothing', () => {
    page();
    setLang('en');
    const heard = vi.fn();
    const stop = subscribeLang(heard);
    setLang('en');
    expect(heard).not.toHaveBeenCalled();
    stop();
  });
});

// The app no longer remounts on a language switch: a component that read its texts with `tr` (no subscription)
// would keep the old language. Components use `useT`; `tr` is for code outside React (api.ts).
test('every component reads its texts through useT, so it redraws when the language changes', () => {
  const sources = import.meta.glob('./**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  expect(Object.keys(sources).length).toBeGreaterThan(10);
  const offenders = Object.keys(sources).filter((f) => /\btr\(|\bgetLang\(\)/.test(sources[f].replace(/\/\/.*$/gm, '')));
  expect(offenders).toEqual([]);
});
