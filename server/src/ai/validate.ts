// A model's answer is never trusted as it comes: only known countries, plausible coordinates and bounded texts
// reach the member. Pure.
import { countryAt, countryByCode, countryInfos } from '../countries.ts';
import { haversineKm } from '../geo.ts';
import type { Idea, IdeasAnswer } from '../types.ts';
import { MAX_IDEAS } from './prompt.ts';

export const LIMITS = { place: 80, why: 400, when: 120, note: 300 };
/** How far from a country's main landmass a place may be before its coordinates are not believed. */
export const NEAR_COUNTRY_KM = 300;

/** Control and invisible format characters (bidi overrides, zero-width spaces…), the zero-width joiner of emoji aside. */
const HIDDEN = /[\p{Cc}\p{Cf}]/gu;
const text = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\s+/g, ' ').replace(HIDDEN, (ch) => (ch === '\u200d' ? ch : '')).replace(/\s+/g, ' ').trim();
  // counted in code points, so an emoji or a rare script is never cut in half
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : s;
};
const coord = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);

/**
 * Territories the bundled country list does not have on their own (Réunion, the Canary Islands, Gibraltar…): an idea
 * there is kept under the state it belongs to, with the model's own coordinates. Only the codes the list lacks are
 * aliased, checked once against the list itself.
 */
const SOVEREIGN_OF: Record<string, string> = {
  RE: 'FR', GP: 'FR', MQ: 'FR', YT: 'FR', GF: 'FR', PM: 'FR', BL: 'FR', MF: 'FR', WF: 'FR', PF: 'FR', NC: 'FR', TF: 'FR',
  IC: 'ES', EA: 'ES', BQ: 'NL', GI: 'GB', SJ: 'NO', BV: 'NO', CC: 'AU', CX: 'AU', TK: 'NZ', UM: 'US', AC: 'SH', TA: 'SH',
};
let aliases: Map<string, string> | null = null;
/** The code an idea is filed under: its own when the list knows it, else its sovereign state's (null if neither). */
export function fileUnder(code: string): { code: string; aliased: boolean } | null {
  aliases ??= new Map(Object.entries(SOVEREIGN_OF).filter(([c, to]) => !countryByCode(c) && countryByCode(to)));
  if (countryByCode(code) && infoOf(code)) return { code, aliased: false };
  const to = aliases.get(code);
  return to && infoOf(to) ? { code: to, aliased: true } : null;
}

let infoByCode: Map<string, { point: [number, number]; box: [[number, number], [number, number]] }> | null = null;
const infoOf = (code: string) => {
  infoByCode ??= new Map(countryInfos().map((c) => [c.code, c]));
  return infoByCode.get(code);
};

/** Distance in km from a point to a [[w, s], [e, n]] box (e may exceed 180), 0 inside. */
export function kmToBox(lat: number, lng: number, box: [[number, number], [number, number]]): number {
  const [[w, s], [e, n]] = box;
  const clampLat = Math.min(n, Math.max(s, lat));
  let best = Infinity;
  for (const x of [lng, lng + 360, lng - 360]) {
    const clampLng = Math.min(e, Math.max(w, x));
    best = Math.min(best, haversineKm({ lat, lng: x }, { lat: clampLat, lng: clampLng }));
  }
  return best;
}

/** The coordinates kept for a place in `code`: its own when they are in that country or near it, else the country's point. */
function placeIn(code: string, lat: number | null, lng: number | null): { lat: number; lng: number } {
  const info = infoOf(code)!;
  if (lat !== null && lng !== null && (countryAt(lat, lng) === code || kmToBox(lat, lng, info.box) <= NEAR_COUNTRY_KM)) return { lat, lng };
  return { lat: info.point[1], lng: info.point[0] };
}

/**
 * The ideas worth showing from a raw answer: unknown countries and empty places dropped, duplicates removed,
 * visited countries removed when `excludeVisited`, at most six. `null` when nothing is left to say (no idea, no note).
 */
export function cleanIdeas(raw: unknown, o: { excludeVisited: boolean; visited: string[] }): IdeasAnswer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const visited = new Set(o.excludeVisited ? o.visited : []);
  const seen = new Set<string>();
  const ideas: Idea[] = [];
  for (const item of Array.isArray(r.ideas) ? r.ideas : []) {
    if (ideas.length >= MAX_IDEAS) break;
    if (!item || typeof item !== 'object') continue;
    const it = item as Record<string, unknown>;
    const raw = typeof it.countryCode === 'string' ? it.countryCode.trim().toUpperCase() : '';
    const filed = /^[A-Z0-9]{2}$/.test(raw) ? fileUnder(raw) : null;
    if (!filed || visited.has(filed.code)) continue;
    const code = filed.code;
    const place = text(it.place, LIMITS.place);
    const why = text(it.why, LIMITS.why);
    if (!place || !why) continue;
    const key = `${code}|${place.toLocaleLowerCase('en')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lat = coord(it.lat, 90);
    const lng = coord(it.lng, 180);
    // a territory far from its state's mainland (Réunion, Tenerife): the model's coordinates are all there is
    const at = filed.aliased && lat !== null && lng !== null ? { lat, lng } : placeIn(code, lat, lng);
    ideas.push({ place, countryCode: code, ...at, why, when: text(it.when, LIMITS.when) });
  }
  const note = text(r.note, LIMITS.note);
  if (!ideas.length && !note) return null;
  return note ? { ideas, note } : { ideas };
}
