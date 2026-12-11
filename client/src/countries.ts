// The bundled country list as the screens use it: names in the interface language, search, continents.
import { useEffect } from 'react';
import type { Lang } from './i18n.ts';
import type { CountryInfo } from './types.ts';
import { useWishes, wishStore } from './wishes.ts';

export const nameOf = (c: Pick<CountryInfo, 'nameFr' | 'nameEn'>, lang: Lang): string => (lang === 'fr' ? c.nameFr : c.nameEn);

/** The continents of the dataset, in the order the wishlist shows them, with their names. */
export const CONTINENTS: Record<string, { fr: string; en: string }> = {
  Europe: { fr: 'Europe', en: 'Europe' },
  Asia: { fr: 'Asie', en: 'Asia' },
  Africa: { fr: 'Afrique', en: 'Africa' },
  'North America': { fr: 'Amérique du Nord', en: 'North America' },
  'South America': { fr: 'Amérique du Sud', en: 'South America' },
  Oceania: { fr: 'Océanie', en: 'Oceania' },
  'Seven seas (open ocean)': { fr: 'Îles des océans', en: 'Ocean islands' },
  Antarctica: { fr: 'Antarctique', en: 'Antarctica' },
};
const ORDER = Object.keys(CONTINENTS);

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const sorter = (lang: Lang) => (a: CountryInfo, b: CountryInfo) => nameOf(a, lang).localeCompare(nameOf(b, lang), lang);

/** Countries matching a typed name (either language, any case or accent) or code; names starting with it first. */
export function searchCountries(list: CountryInfo[], q: string, lang: Lang): CountryInfo[] {
  const f = fold(q);
  const sorted = [...list].sort(sorter(lang));
  if (!f) return sorted;
  const rank = (c: CountryInfo) => {
    const own = fold(nameOf(c, lang));
    if (own.startsWith(f) || c.code.toLowerCase() === f) return 0;
    if (own.split(/[\s-]+/).some((w) => w.startsWith(f))) return 1;
    if (own.includes(f) || fold(nameOf(c, lang === 'fr' ? 'en' : 'fr')).includes(f)) return 2;
    return -1;
  };
  return sorted.map((c) => [c, rank(c)] as const).filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).map(([c]) => c);
}

/** Countries by continent, continents in a fixed order, countries by name in the language. */
export function byContinent(list: CountryInfo[], lang: Lang): { continent: string; countries: CountryInfo[] }[] {
  const groups = new Map<string, CountryInfo[]>();
  for (const c of [...list].sort(sorter(lang))) groups.set(c.continent, [...(groups.get(c.continent) ?? []), c]);
  return [...groups.entries()]
    .sort((a, b) => (ORDER.indexOf(a[0]) + 1 || 99) - (ORDER.indexOf(b[0]) + 1 || 99))
    .map(([continent, countries]) => ({ continent, countries }));
}

/** The country list (loaded once for the session) and a lookup by code. */
export function useCountryList(): { list: CountryInfo[] | null; byCode: Map<string, CountryInfo> } {
  const list = useWishes((s) => s.countries);
  useEffect(() => { void wishStore.getState().loadCountryList(); }, []);
  return { list, byCode: codeMap(list) };
}
let lastList: CountryInfo[] | null = null;
let lastMap = new Map<string, CountryInfo>();
function codeMap(list: CountryInfo[] | null): Map<string, CountryInfo> {
  if (list !== lastList) { lastList = list; lastMap = new Map((list ?? []).map((c) => [c.code, c])); }
  return lastMap;
}
