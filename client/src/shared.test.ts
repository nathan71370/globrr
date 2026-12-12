// The client bundles a few pure server files (stats, distances, album link rules, budget totals and amount parsing, AI provider defaults). This guard fails if they, or anything they
// import at runtime, start pulling in Node-only modules or packages, which would break or bloat the client build.
import { expect, test } from 'vitest';

const sources = import.meta.glob(['../../server/src/*.ts', '../../server/src/albums/*.ts', '../../server/src/ai/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SHARED = ['../../server/src/stats.ts', '../../server/src/geo.ts', '../../server/src/albums/detect.ts', '../../server/src/budget.ts', '../../server/src/ai/provider.ts'];

/** Runtime import specifiers (`import type` / `export type` are erased and do not count). */
export function runtimeImports(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) out.push(m[1]);
  return out;
}

test('runtimeImports skips type-only imports', () => {
  expect(runtimeImports("import type { A } from './a.ts';\nimport { b } from './b.ts';\nexport type { C } from './c.ts';\nimport 'node:fs';")).toEqual(['./b.ts', 'node:fs']);
});

test('server files bundled into the client import nothing Node-only', () => {
  const seen = new Set<string>();
  const queue = [...SHARED];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = sources[file];
    expect(code, `${file} exists`).toBeTypeOf('string');
    for (const spec of runtimeImports(code)) {
      expect(spec.startsWith('./'), `${file} imports "${spec}": only relative imports of pure files are allowed`).toBe(true);
      queue.push(new URL(spec, `file:///x/${file.replace('../../', '')}`).pathname.replace('/x/', '../../'));
    }
  }
  expect(seen.size).toBeGreaterThanOrEqual(3);
});
