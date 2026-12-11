// A trip proposal as the member reads it: a title and step names in their language.
import { countryByCode } from '../countries.ts';
import type { Lang } from '../i18n.ts';
import type { ImportProposal, ImportStep } from '../types.ts';
import { MAX_NAME } from '../trips.ts';
import type { StepProposal, TripProposal } from './group.ts';
import { cut } from './immichLibrary.ts';

const countryName = (code: string | null, lang: Lang): string | null => {
  const c = code ? countryByCode(code) : undefined;
  return c ? (lang === 'fr' ? c.nameFr : c.nameEn) : null;
};

/** City, else country, else coordinates. */
export function stepName(s: StepProposal, lang: Lang): string {
  return cut(s.city ?? countryName(s.country, lang) ?? `${s.lat.toFixed(2)}, ${s.lng.toFixed(2)}`, MAX_NAME);
}

/** « Japon, Corée du Sud +1 — avril 2025 »: the first two countries visited, then the month and year it began. */
export function titleOf(p: TripProposal, lang: Lang): string {
  const names: string[] = [];
  for (const s of p.steps) {
    const n = countryName(s.country, lang);
    if (n && !names.includes(n)) names.push(n);
  }
  const [y, m] = p.start.split('-').map(Number);
  const month = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
  if (names.length === 0) return month.charAt(0).toUpperCase() + month.slice(1);
  const places = names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
  return cut(`${places} — ${month}`, MAX_NAME);
}

export function present(id: string, p: TripProposal, lang: Lang, overlaps: boolean): ImportProposal {
  const steps: ImportStep[] = p.steps.map((s) => ({ name: stepName(s, lang), country: s.country, lat: s.lat, lng: s.lng, arrive: s.arrive, leave: s.leave, photos: s.photos }));
  return { id, title: titleOf(p, lang), start: p.start, end: p.end, photos: p.photos, days: p.days, minor: p.minor, overlaps, steps };
}
