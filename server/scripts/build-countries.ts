// Builds server/data/countries.geojson from Natural Earth (public domain).
// Run: npm run countries --workspace server   (needs network and npx)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const OUT = new URL('../data/countries.geojson', import.meta.url).pathname;
/** Share of the vertices kept by the simplification. */
const KEEP = '8%';
/** Polygons smaller than this (degrees, bounding-box diagonal) are restored if simplification drops them. */
const ISLAND_DEG = 3;

// The 193 UN member states plus the Holy See, Palestine, Kosovo and Taiwan.
// (Natural Earth's own TYPE field is not usable: it marks Greenland like France.)
const SOVEREIGN = new Set(
  ('AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VE VN YE ZM ZW ' +
    'VA PS XK TW').split(' '),
);

type Props = Record<string, unknown>;
type Feature = { type: 'Feature'; properties: Props; geometry: unknown };

type Ring = [number, number][];
type Poly = Ring[];

const polysOf = (g: any): Poly[] => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []);
const bbox = (ring: Ring) => {
  const xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const area = (ring: Ring) => ring.reduce((a, c, i) => { const n = ring[(i + 1) % ring.length]; return a + (c[0] * n[1] - n[0] * c[1]); }, 0);
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Percentage simplification drops whole small rings (Réunion, Mayotte, Antilles...), even with
 * keep-shapes, which only protects the feature. Rings smaller than ISLAND_DEG that have no
 * counterpart in the simplified output are put back, rounded but not simplified.
 */
function restoreIslands(source: Feature[], simplified: Feature[]): number {
  const byCode = new Map(simplified.map((f) => [(f.properties as { code: string }).code, f]));
  const reference = Math.sign(area(polysOf(simplified.find((f) => (f.properties as any).code === 'RU')!.geometry)[0][0]));
  let added = 0;
  for (const f of source) {
    const target = byCode.get((f.properties as { code: string }).code)!;
    const have = polysOf(target.geometry).map((p) => bbox(p[0]));
    const extra: Poly[] = [];
    for (const poly of polysOf(f.geometry)) {
      const b = bbox(poly[0]);
      if (Math.hypot(b[2] - b[0], b[3] - b[1]) >= ISLAND_DEG) continue;
      if (have.some((h) => h.every((v, i) => Math.abs(v - b[i]) < 0.25))) continue;
      const rings = poly.map((ring, i) => {
        const r = ring.map(([x, y]) => [round(x), round(y)] as [number, number]).filter((c, k, a) => k === 0 || c[0] !== a[k - 1][0] || c[1] !== a[k - 1][1]);
        const want = i === 0 ? reference : -reference;
        return Math.sign(area(r.slice(0, -1))) === want ? r : r.reverse();
      });
      if (rings[0].length >= 4) extra.push(rings);
    }
    if (!extra.length) continue;
    const all = [...polysOf(target.geometry), ...extra];
    target.geometry = { type: 'MultiPolygon', coordinates: all };
    added += extra.length;
  }
  return added;
}

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`download failed: ${res.status}`);
const src = (await res.json()) as { features: Feature[] };

const used = new Set<string>();
const features: Feature[] = [];
// Primary features (ADM0_A3 matches the ISO alpha-3) claim their ISO alpha-2 first; the others
// (e.g. Ashmore and Cartier Islands, which Natural Earth also tags AU) fall back to ADM0_A3.
const rank = (f: Feature) => (f.properties.ADM0_A3 === f.properties.ISO_A3_EH ? 0 : 1);
for (const f of [...src.features].sort((a, b) => rank(a) - rank(b))) {
  const p = f.properties;
  const iso = String(p.ISO_A2_EH);
  let code = iso === '-99' ? String(p.ADM0_A3) : iso;
  if (used.has(code)) code = String(p.ADM0_A3);
  if (used.has(code)) throw new Error(`duplicate country code ${code}`);
  used.add(code);
  features.push({
    type: 'Feature',
    properties: { code, nameFr: p.NAME_FR, nameEn: p.NAME_EN, sovereign: SOVEREIGN.has(code), continent: p.CONTINENT },
    geometry: f.geometry,
  });
}
const missing = [...SOVEREIGN].filter((c) => !used.has(c));
if (missing.length) throw new Error(`missing sovereign codes: ${missing.join(' ')}`);

const dir = mkdtempSync(join(tmpdir(), 'countries-'));
try {
  const input = join(dir, 'in.geojson');
  const output = join(dir, 'out.geojson');
  writeFileSync(input, JSON.stringify({ type: 'FeatureCollection', features }));
  execFileSync('npx', ['--yes', 'mapshaper', input, '-simplify', KEEP, 'keep-shapes', '-o', output, 'precision=0.001', 'format=geojson'], { stdio: 'inherit' });
  const out = JSON.parse(readFileSync(output, 'utf8')) as { features: Feature[] };
  const restored = restoreIslands(features, out.features);
  const codes = new Set(out.features.map((f) => (f.properties as { code: string }).code));
  const lost = [...SOVEREIGN].filter((c) => !codes.has(c));
  if (lost.length) throw new Error(`sovereign codes lost by simplification: ${lost.join(' ')}`);
  if (codes.size !== out.features.length) throw new Error('duplicate codes in output');
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`${restored} islands restored, ${out.features.length} features, ${(statSync(OUT).size / 1024).toFixed(0)} KiB`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
