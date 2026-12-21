// The first-level divisions of the countries (French regions, American states, provinces, cantons…), bundled
// (data/regions.geojson, built by scripts/build-regions.ts) and served one country at a time: the globe only asks
// for the countries its owner has been to.
import { readFileSync } from 'node:fs';

export const REGIONS_FILE = new URL('../data/regions.geojson', import.meta.url);
const EMPTY = '{"type":"FeatureCollection","features":[]}';

let cache: Map<string, { raw: string; count: number }> | null = null;

function load() {
  if (cache) return cache;
  const fc = JSON.parse(readFileSync(REGIONS_FILE, 'utf8')) as { features: { properties: { id: string; country: string; name: string } }[] };
  const groups = new Map<string, unknown[]>();
  for (const f of fc.features) groups.set(f.properties.country, [...(groups.get(f.properties.country) ?? []), f]);
  cache = new Map([...groups].map(([code, features]) => [code, { raw: JSON.stringify({ type: 'FeatureCollection', features }), count: features.length }]));
  return cache;
}

/** The regions of a country as a GeoJSON FeatureCollection (text); an empty one for a country without regions or an unknown code. */
export const regionsGeojson = (code: string): string => load().get(code.toUpperCase())?.raw ?? EMPTY;
/** How many regions a country is cut into (0: none known). */
export const regionCount = (code: string): number => load().get(code.toUpperCase())?.count ?? 0;
