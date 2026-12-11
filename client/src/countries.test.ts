import { expect, test } from 'vitest';
import { byContinent, CONTINENTS, nameOf, searchCountries } from './countries.ts';
import type { CountryInfo } from './types.ts';

const c = (code: string, nameFr: string, nameEn: string, continent: string): CountryInfo => ({ code, nameFr, nameEn, continent, sovereign: true, point: [0, 0], box: [[0, 0], [1, 1]] });
const list = [
  c('IS', 'Islande', 'Iceland', 'Europe'), c('AE', 'Émirats arabes unis', 'United Arab Emirates', 'Asia'),
  c('EG', 'Égypte', 'Egypt', 'Africa'), c('ES', 'Espagne', 'Spain', 'Europe'), c('MV', 'Maldives', 'Maldives', 'Seven seas (open ocean)'),
];

test('names in the interface language', () => {
  expect(nameOf(list[0], 'fr')).toBe('Islande');
  expect(nameOf(list[0], 'en')).toBe('Iceland');
});

test('search ignores case and accents, matches either language and the code, best matches first', () => {
  expect(searchCountries(list, 'egy', 'fr').map((x) => x.code)).toEqual(['EG']);
  expect(searchCountries(list, 'EMIRATS', 'fr').map((x) => x.code)).toEqual(['AE']);
  expect(searchCountries(list, 'spain', 'fr').map((x) => x.code)).toEqual(['ES']);
  expect(searchCountries(list, 'is', 'fr').map((x) => x.code)[0]).toBe('IS');
  // a name starting with the query comes before one containing it
  expect(searchCountries(list, 'e', 'fr').map((x) => x.code).slice(0, 3)).toEqual(['EG', 'AE', 'ES']);
  expect(searchCountries(list, '  ', 'fr')).toHaveLength(5);
});

test('grouped by continent in a fixed order, countries sorted by name in the language', () => {
  const g = byContinent(list, 'fr');
  expect(g.map((x) => x.continent)).toEqual(['Europe', 'Asia', 'Africa', 'Seven seas (open ocean)']);
  expect(g[0].countries.map((x) => x.code)).toEqual(['ES', 'IS']);
  expect(byContinent(list, 'en')[0].countries.map((x) => x.code)).toEqual(['IS', 'ES']);
  // every continent of the dataset has a name in both languages
  for (const k of ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Seven seas (open ocean)', 'Antarctica']) expect(CONTINENTS[k]).toBeTruthy();
});
