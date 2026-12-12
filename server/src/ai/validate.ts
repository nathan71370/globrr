// A model's answer is never trusted as it comes: only known countries, plausible coordinates and bounded texts
// reach the member. Pure.
import { countryAt, countryByCode, countryInfos } from '../countries.ts';
import { haversineKm } from '../geo.ts';
import type { Idea, IdeasAnswer } from '../types.ts';
import { MAX_IDEAS } from './prompt.ts';

export const LIMITS = { place: 80, why: 400, when: 120, note: 300 };
/** How far from a country's main landmass a place may be before its coordinates are not believed. */
export const NEAR_COUNTRY_KM = 300;

const text = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
const coord = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);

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
    const code = typeof it.countryCode === 'string' ? it.countryCode.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{2}$/.test(code) || !countryByCode(code) || !infoOf(code) || visited.has(code)) continue;
    const place = text(it.place, LIMITS.place);
    const why = text(it.why, LIMITS.why);
    if (!place || !why) continue;
    const key = `${code}|${place.toLocaleLowerCase('en')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ideas.push({ place, countryCode: code, ...placeIn(code, coord(it.lat, 90), coord(it.lng, 180)), why, when: text(it.when, LIMITS.when) });
  }
  const note = text(r.note, LIMITS.note);
  if (!ideas.length && !note) return null;
  return note ? { ideas, note } : { ideas };
}
