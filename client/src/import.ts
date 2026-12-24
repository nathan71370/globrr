// The Import screen's list, kept apart from React: which proposals the member keeps, the ones merged into one
// trip, the titles they typed, what is sent on import and what the globe draws. The server sends its
// proposals newest first (import/present.ts); a merge always joins a row with the one below it (the older
// trip), and the ids of an entry are kept in time order, oldest first.
import type { Lang } from './i18n.ts';
import type { ImportProposal, ImportStep, Place, Step, Trip } from './types.ts';

/** One row of the list: a proposal, or several merged into one trip. */
export type Entry = {
  /** the ids joined: stable for the same proposals */
  key: string;
  /** oldest first */
  ids: string[];
  /** what the member typed; `null`: the built title */
  title: string | null;
  checked: boolean;
  /** the two rows merged into this one (upper first), to split them again; `null` for a single proposal */
  parts: Entry[] | null;
};

/** What a row shows (and the globe draws). */
export type EntryView = {
  title: string; start: string; end: string; photos: number; days: number; minor: boolean; overlaps: boolean; steps: ImportStep[];
};

/** Same limit as the server's trip titles. */
const MAX_TITLE = 120;

const single = (p: ImportProposal): Entry => ({ key: p.id, ids: [p.id], title: null, checked: !p.minor && !p.overlaps, parts: null });

/** One row per proposal; short outings and trips overlapping one already on the globe start unchecked. */
export const entriesFrom = (proposals: ImportProposal[]): Entry[] => proposals.map(single);

export function toggle(entries: Entry[], key: string, checked?: boolean): Entry[] {
  if (!entries.some((e) => e.key === key)) return entries;
  return entries.map((e) => (e.key === key ? { ...e, checked: checked ?? !e.checked } : e));
}

/** A blank title goes back to the built one. */
export function rename(entries: Entry[], key: string, title: string): Entry[] {
  const t = title.trim() ? title : null;
  return entries.map((e) => (e.key === key ? { ...e, title: t } : e));
}

/**
 * Row `i` and the one below it (the older trip) become one. A title typed on either is kept (the upper one
 * first); the merged row is checked when either was.
 */
export function mergeWithNext(entries: Entry[], i: number): Entry[] {
  if (i < 0 || i + 1 >= entries.length) return entries;
  const upper = entries[i];
  const lower = entries[i + 1];
  const ids = [...lower.ids, ...upper.ids];
  const merged: Entry = {
    key: ids.join('+'), ids, title: upper.title ?? lower.title,
    checked: upper.checked || lower.checked,
    parts: [upper, lower],
  };
  return [...entries.slice(0, i), merged, ...entries.slice(i + 2)];
}

/** Undoes the last merge of row `i`: its two rows come back as they were. */
export function split(entries: Entry[], i: number): Entry[] {
  const parts = entries[i]?.parts;
  if (!parts) return entries;
  return [...entries.slice(0, i), ...parts, ...entries.slice(i + 1)];
}

/**
 * The rows for a fresh answer of the server (back on the screen, another language, some imported): choices,
 * merges and titles stay for the proposals still there; new proposals arrive with the defaults, in the
 * server's order.
 */
export function reconcile(entries: Entry[], proposals: ImportProposal[]): Entry[] {
  const order = new Map(proposals.map((p, i) => [p.id, i]));
  const seen = new Set<string>();
  const kept: Entry[] = [];
  for (const e of entries) {
    const ids = e.ids.filter((id) => order.has(id));
    if (!ids.length) continue;
    ids.forEach((id) => seen.add(id));
    kept.push(ids.length === e.ids.length ? e : { ...e, key: ids.join('+'), ids, parts: null });
  }
  for (const p of proposals) if (!seen.has(p.id)) kept.push(single(p));
  // where the newest proposal of each row stands in the server's list
  const rank = (e: Entry) => Math.min(...e.ids.map((id) => order.get(id)!));
  return kept.sort((a, b) => rank(a) - rank(b));
}

const DAY_MS = 86_400_000;
const calendarDays = (start: string, end: string): number => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;

/**
 * Ticks (or unticks) every row, or only the rows in `keys` (a year). Ticking leaves out the rows overlapping a
 * trip already on the globe: those are ticked one by one, knowingly.
 */
export function tickAll(entries: Entry[], byId: Map<string, ImportProposal>, checked: boolean, keys?: string[]): Entry[] {
  const only = keys ? new Set(keys) : null;
  return entries.map((e) => {
    if (only && !only.has(e.key)) return e;
    if (checked && e.ids.some((id) => byId.get(id)?.overlaps)) return e;
    return e.checked === checked ? e : { ...e, checked };
  });
}

/** The row the globe opens on: the newest ticked one, else the newest. */
export const firstToShow = (entries: Entry[]): string | null => (entries.find((e) => e.checked) ?? entries[0])?.key ?? null;

/** Wait before reading the scan's state again: 1.5 s while the server answers, then 3 s, 6 s after failures. */
export const pollDelay = (failures: number): number => Math.min(1500 * 2 ** failures, 6000);

const regionNames = new Map<Lang, Intl.DisplayNames>();
const countryName = (code: string, lang: Lang): string | null => {
  let names = regionNames.get(lang);
  if (!names) { names = new Intl.DisplayNames(lang, { type: 'region' }); regionNames.set(lang, names); }
  try { return names.of(code) ?? null; } catch { return null; }
};

/** The title the server gives a proposal, for a merged one: « Japon, Portugal +1 — mai 2025 ». */
export function mergedTitle(steps: ImportStep[], start: string, lang: Lang): string {
  const names: string[] = [];
  for (const s of steps) {
    const n = s.country ? countryName(s.country, lang) : null;
    if (n && !names.includes(n)) names.push(n);
  }
  const [y, m] = start.split('-').map(Number);
  const month = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
  if (!names.length) return month.charAt(0).toUpperCase() + month.slice(1);
  return `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''} — ${month}`.slice(0, MAX_TITLE);
}

/**
 * The steps of proposals in time order, as the server joins them on a merge: a step named like the one
 * before it (the same city across the seam) becomes one, with the position of the part with more photos.
 */
function joinedSteps(ps: ImportProposal[]): ImportStep[] {
  const out: ImportStep[] = [];
  for (const s of ps.flatMap((p) => p.steps)) {
    const last = out[out.length - 1];
    if (last && last.name === s.name) {
      const main = s.photos > last.photos ? s : last;
      out[out.length - 1] = { ...main, arrive: last.arrive, leave: s.leave, photos: last.photos + s.photos };
    } else out.push(s);
  }
  return out;
}

export function viewOf(entry: Entry, byId: Map<string, ImportProposal>, lang: Lang): EntryView {
  const ps = entry.ids.map((id) => byId.get(id)).filter((p): p is ImportProposal => !!p).sort((a, b) => a.start.localeCompare(b.start));
  const steps = ps.length === 1 ? ps[0].steps : joinedSteps(ps);
  const start = ps[0]?.start ?? '';
  const photos = ps.reduce((n, p) => n + p.photos, 0);
  const end = ps.reduce((e, p) => (p.end > e ? p.end : e), start);
  // a merge counts the calendar days from the first to the last, as the server does
  const days = ps.length === 1 ? ps[0].days : calendarDays(start, end);
  const built = ps.length === 1 ? ps[0].title : mergedTitle(steps, start, lang);
  return {
    title: entry.title?.trim() || built,
    start, end, photos, days,
    // as the server works it out for a merge
    minor: ps.length === 1 ? ps[0].minor : days < 2 && photos < 10,
    overlaps: ps.some((p) => p.overlaps),
    steps,
  };
}

export type AcceptItem = { ids: string[]; title?: string };

/**
 * What `Import` sends: the checked rows. A title goes with a row whose title was typed, and with a merged row
 * (the title shown is the one created); a single proposal untouched gets the server's own.
 */
export function acceptPayload(entries: Entry[], byId: Map<string, ImportProposal>, lang: Lang): { items: AcceptItem[] } {
  return {
    items: entries.filter((e) => e.checked).map((e) => {
      const typed = e.title?.trim();
      const title = typed || (e.ids.length > 1 ? viewOf(e, byId, lang).title : undefined);
      return title ? { ids: e.ids, title: title.slice(0, MAX_TITLE) } : { ids: e.ids };
    }),
  };
}

const stepOf = (id: number, s: { name: string; lat: number; lng: number; country?: string | null; arrive?: string; leave?: string }): Step => ({
  id, name: s.name, lat: s.lat, lng: s.lng, countryCode: s.country ?? null, arriveDate: s.arrive ?? null, leaveDate: s.leave ?? null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false,
});

/**
 * The rows as trips for the globe, numbered 1… in list order (`id - 1` is the row). Kept ones are drawn
 * as trips made; unchecked ones dashed, like a trip not made yet (except the one looked at).
 */
export function globeTrips(entries: Entry[], byId: Map<string, ImportProposal>, lang: Lang, userId: number, lookedAt: string | null = null): Trip[] {
  return entries.map((e, i) => {
    const v = viewOf(e, byId, lang);
    return {
      // the row looked at is drawn solid in the accent colour, ticked or not
      id: i + 1, userId, companions: [], title: v.title, startDate: v.start, endDate: v.end, state: e.checked || e.key === lookedAt ? 'done' : 'planned', notePublic: '', albumUrl: null, library: false,
      steps: v.steps.map((s, j) => stepOf((i + 1) * 10_000 + j, s)),
    };
  });
}

/** Where the member lives, as dots on the globe: one "trip" per home, so no line joins them. */
export const homeTrips = (homes: Pick<Place, 'name' | 'lat' | 'lng'>[], userId: number): Trip[] => homes.map((h, i) => ({
  id: i + 1, userId, companions: [], title: h.name, startDate: null, endDate: null, state: 'done', notePublic: '', albumUrl: null, library: false, steps: [stepOf(i + 1, h)],
}));

/** « Tokyo → Kyoto → Osaka »; past four names, the first two and the last. */
export function routeLine(names: string[]): string {
  const shown = names.length > 4 ? [names[0], names[1], '…', names[names.length - 1]] : names;
  return shown.join(' → ');
}

/** The Immich server's https origin from what was typed (the scheme may be left out); `null` if it is not one. */
export function immichOrigin(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`;
  let u: URL;
  try { u = new URL(withScheme); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (!u.hostname.includes('.') && u.hostname !== 'localhost')) return null;
  return u.origin;
}

/** How much of the library is read, 0 to 1; `null` while the size is not known. */
export function scanShare(done: number, total: number | null): number | null {
  if (total === null) return null;
  if (total <= 0) return 1;
  return Math.min(1, done / total);
}
