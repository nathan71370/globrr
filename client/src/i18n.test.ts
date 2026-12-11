import { expect, test } from 'vitest';
import { msgs, resolveLang } from './i18n.ts';

test('la langue choisie l’emporte, sinon celle de l’appareil, sinon l’anglais', () => {
  expect(resolveLang('fr', 'en-US')).toBe('fr');
  expect(resolveLang('en', 'fr-FR')).toBe('en');
  expect(resolveLang(null, 'fr-CA')).toBe('fr');
  expect(resolveLang(null, 'en-GB')).toBe('en');
  expect(resolveLang(null, 'de-DE')).toBe('en');
  expect(resolveLang('klingon', 'fr')).toBe('fr');
  expect(resolveLang(null, undefined)).toBe('en');
});

test('un jeu de textes se lit dans la langue demandée, fonctions comprises', () => {
  const M = msgs({ hello: 'Bonjour', games: (n: number) => `${n} jeux` }, { hello: 'Hello', games: (n) => `${n} games` });
  expect(M.fr.hello).toBe('Bonjour');
  expect(M.en.games(3)).toBe('3 games');
});
