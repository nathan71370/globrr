import { readFileSync } from 'node:fs';
import { interiorPoint, mainBox, ringArea, type Box } from './countryGeo.ts';

export type Country = { code: string; nameFr: string; nameEn: string; sovereign: boolean; continent: string };
/** A country with where to look at it: `point` [lng, lat] inside its main landmass, `box` around that landmass. */
export type CountryInfo = Country & { point: [number, number]; box: Box };

type Ring = [number, number][];
type Polygon = { rings: Ring[]; minLng: number; maxLng: number; minLat: number; maxLat: number };
type Shape = { code: string; polygons: Polygon[] };

/** How far from an outline a point still counts as being in that country (coast tolerance). */
const NEAR_KM = 50;
const KM_PER_DEG = 111.2;

export const COUNTRIES_FILE = new URL('../data/countries.geojson', import.meta.url);

let cache: { list: Country[]; byCode: Map<string, Country>; shapes: Shape[]; raw: string } | null = null;

function load() {
  if (cache) return cache;
  const raw = readFileSync(COUNTRIES_FILE, 'utf8');
  const fc = JSON.parse(raw) as { features: { properties: Country; geometry: { type: string; coordinates: any } }[] };
  const list: Country[] = [];
  const shapes: Shape[] = [];
  for (const f of fc.features) {
    const p = f.properties;
    list.push({ code: p.code, nameFr: p.nameFr, nameEn: p.nameEn, sovereign: p.sovereign, continent: p.continent });
    const polys: Ring[][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    shapes.push({
      code: p.code,
      polygons: polys.map((rings) => {
        let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lng, lat] of rings[0] ?? []) {
          if (lng < minLng) minLng = lng;
          if (lng > maxLng) maxLng = lng;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        return { rings, minLng, maxLng, minLat, maxLat };
      }),
    });
  }
  cache = { list, byCode: new Map(list.map((c) => [c.code, c])), shapes, raw };
  return cache;
}

export const countries = (): Country[] => load().list;
/** The outlines of every country (the first ring of each polygon is its coast or border). */
export const countryShapes = (): { code: string; polygons: { rings: [number, number][][]; minLng: number; maxLng: number; minLat: number; maxLat: number }[] }[] => load().shapes;
export const countryByCode = (code: string): Country | undefined => load().byCode.get(code);
/** Country names used by Immich (GeoNames) that the dataset spells differently. */
const NAME_ALIASES: Record<string, string> = {
  'united states': 'US', 'czechia': 'CZ', 'the netherlands': 'NL', 'türkiye': 'TR', 'turkiye': 'TR', 'bahamas': 'BS', 'gambia': 'GM',
  'timor leste': 'TL', 'timor-leste': 'TL', 'cabo verde': 'CV', 'macao': 'MO', 'micronesia': 'FM', 'dr congo': 'CD', 'vatican': 'VA',
  'palestinian territory': 'PS', "côte d'ivoire": 'CI', 'eswatini': 'SZ', 'north macedonia': 'MK',
};
let byName: Map<string, string> | null = null;
/** The ISO code of a country given by its English name, or null when the name is unknown. */
export function countryCodeOfName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  if (!key) return null;
  if (!byName) {
    byName = new Map(load().list.map((c) => [c.nameEn.toLowerCase(), c.code]));
    for (const [k, code] of Object.entries(NAME_ALIASES)) if (load().byCode.has(code)) byName.set(k, code);
  }
  return byName.get(key) ?? null;
}
let infos: CountryInfo[] | null = null;
/** Every country with its point and box, worked out once (index.ts asks for them at boot). */
export function countryInfos(): CountryInfo[] {
  if (infos) return infos;
  const { list, shapes } = load();
  infos = list.map((c, i) => {
    const polygons = shapes[i].polygons.map((p) => p.rings);
    const main = polygons.reduce((a, b) => (ringArea(b[0]) > ringArea(a[0]) ? b : a));
    const [lng, lat] = interiorPoint(main);
    return { ...c, point: [round(lng), round(lat)], box: mainBox(polygons) };
  });
  return infos;
}
const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** The dataset file as served to the client. */
export const countriesGeojson = (): string => load().raw;

function inRing(ring: Ring, lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and outside every hole. */
const inPolygon = (poly: Polygon, lng: number, lat: number) =>
  poly.rings.length > 0 && inRing(poly.rings[0], lng, lat) && !poly.rings.slice(1).some((h) => inRing(h, lng, lat));

/** Distance in km from a point to a segment, on a local flat projection. */
function segmentKm(lng: number, lat: number, a: [number, number], b: [number, number]): number {
  const k = Math.cos((lat * Math.PI) / 180);
  const px = 0, py = 0;
  const ax = (a[0] - lng) * k, ay = a[1] - lat;
  const bx = (b[0] - lng) * k, by = b[1] - lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy) * KM_PER_DEG;
}

/** ISO code of the country containing the point, else the nearest one within 50 km, else `null`. */
export function countryAt(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const { shapes } = load();
  for (const s of shapes) {
    for (const poly of s.polygons) {
      if (lng < poly.minLng || lng > poly.maxLng || lat < poly.minLat || lat > poly.maxLat) continue;
      if (inPolygon(poly, lng, lat)) return s.code;
    }
  }
  // Nothing contains it: the nearest outline within NEAR_KM.
  const padLat = NEAR_KM / KM_PER_DEG;
  const padLng = padLat / Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  let best: string | null = null;
  let bestKm = NEAR_KM;
  for (const s of shapes) {
    for (const poly of s.polygons) {
      if (lng < poly.minLng - padLng || lng > poly.maxLng + padLng || lat < poly.minLat - padLat || lat > poly.maxLat + padLat) continue;
      for (const ring of poly.rings) {
        for (let i = 1; i < ring.length; i++) {
          const d = segmentKm(lng, lat, ring[i - 1], ring[i]);
          if (d < bestKm) { bestKm = d; best = s.code; }
        }
      }
    }
  }
  return best;
}

