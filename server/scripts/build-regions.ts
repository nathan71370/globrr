// Builds server/data/regions.geojson from Natural Earth (public domain): the first-level divisions of every country
// (states, provinces, cantons…), for the "regions visited" of the globe.
// Run: npm run regions --workspace server   (needs network and npx)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson';
const OUT = new URL('../data/regions.geojson', import.meta.url).pathname;
const COUNTRIES = new URL('../data/countries.geojson', import.meta.url).pathname;
/** Share of the vertices kept by the simplification. */
const KEEP = process.env.KEEP ?? '6%';

/**
 * Natural Earth cuts these countries finer than the level people count in (French departments, Italian and Spanish
 * provinces, British districts): their pieces are merged by the named field (the 18 French regions, the 20 Italian
 * ones, the Spanish communities, the four nations of the United Kingdom).
 */
const MERGE_BY: Record<string, string> = { FR: 'region', IT: 'region', ES: 'region', GB: 'geonunit' };

type Props = Record<string, unknown>;
type Feature = { type: 'Feature'; properties: Props; geometry: unknown };

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`download failed: ${res.status}`);
const src = (await res.json()) as { features: Feature[] };
const known = new Set((JSON.parse(readFileSync(COUNTRIES, 'utf8')) as { features: { properties: { code: string } }[] }).features.map((f) => f.properties.code));

const features: Feature[] = [];
for (const f of src.features) {
  const p = f.properties;
  const country = String(p.iso_a2);
  // only countries of the bundled list; unnamed leftovers (lakes, disputed strips) are left out
  if (!known.has(country) || !p.name || !f.geometry) continue;
  const field = MERGE_BY[country];
  const name = String(field ? p[field] ?? '' : p.name).trim();
  if (!name || name === 'null') continue;
  const key = field ? name : String(p.iso_3166_2 || p.adm1_code);
  features.push({ type: 'Feature', properties: { id: `${country}:${key}`, country, name }, geometry: f.geometry });
}

const dir = mkdtempSync(join(tmpdir(), 'regions-'));
try {
  const input = join(dir, 'in.geojson');
  const output = join(dir, 'out.geojson');
  writeFileSync(input, JSON.stringify({ type: 'FeatureCollection', features }));
  execFileSync('npx', ['--yes', 'mapshaper', input, '-dissolve', 'id', 'copy-fields=country,name', '-simplify', KEEP, 'keep-shapes', '-o', output, 'precision=0.01', 'format=geojson'], { stdio: 'inherit' });
  const out = JSON.parse(readFileSync(output, 'utf8')) as { type: string; features: { properties: { id: string; country: string; name: string }; geometry: unknown }[] };
  const per = new Map<string, number>();
  for (const f of out.features) per.set(f.properties.country, (per.get(f.properties.country) ?? 0) + 1);
  // a country in one piece has no regions to count
  out.features = out.features.filter((f) => f.geometry && per.get(f.properties.country)! > 1).sort((a, b) => a.properties.id.localeCompare(b.properties.id));
  if (new Set(out.features.map((f) => f.properties.id)).size !== out.features.length) throw new Error('duplicate region ids in output');
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`${out.features.length} regions in ${new Set(out.features.map((f) => f.properties.country)).size} countries, ${(statSync(OUT).size / 1024).toFixed(0)} KiB`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
