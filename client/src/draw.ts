// The random draw, decided before any animation: which countries can come out, and a fair pick among them.
// Pure, apart from `cryptoInt` (the browser's cryptographic randomness).

export type DrawSource = 'wishlist' | 'all';

/**
 * The countries the draw picks from, by code (sorted, no duplicates). "All countries" means the sovereign states of
 * the bundled list; "my wishlist" takes any listed entity wished for (Greenland, Hong Kong…). `visited` (countries of
 * trips made or under way) are left out when `withoutVisited`.
 */
export function candidates(o: {
  source: DrawSource;
  countries: { code: string; sovereign: boolean }[];
  wishes: string[];
  visited: string[];
  withoutVisited: boolean;
}): string[] {
  const listed = new Set(o.countries.map((c) => c.code));
  const pool = o.source === 'all' ? o.countries.filter((c) => c.sovereign).map((c) => c.code) : o.wishes.filter((c) => listed.has(c));
  const visited = new Set(o.withoutVisited ? o.visited : []);
  return [...new Set(pool)].filter((c) => !visited.has(c)).sort();
}

const RANGE = 2 ** 32;

/**
 * A whole number in [0, n), every value equally likely, from 32-bit random draws: draws at or above the largest
 * multiple of `n` below 2^32 are thrown away (taking the remainder of those would favour the small values).
 */
export function uniformInt(n: number, next32: () => number): number {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`uniformInt: n must be a positive integer (got ${n})`);
  const limit = RANGE - (RANGE % n);
  for (;;) {
    const r = next32();
    if (r < limit) return r % n;
  }
}

const buf = new Uint32Array(1);
/** `uniformInt` on the browser's cryptographic randomness. */
export const cryptoInt = (n: number): number => uniformInt(n, () => crypto.getRandomValues(buf)[0]);

/**
 * One of the candidates, uniformly. With more than one, never `previous` (no country twice in a row): the pick is
 * then uniform over the others. `rand(n)` gives a whole number in [0, n). `null` without candidates.
 */
export function pickCountry(list: string[], rand: (n: number) => number, previous?: string | null): string | null {
  if (!list.length) return null;
  const pool = list.length > 1 && previous ? list.filter((c) => c !== previous) : list;
  return pool[rand(pool.length)];
}
