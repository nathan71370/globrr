import { describe, expect, test } from 'vitest';
import { candidates, cryptoInt, pickCountry, uniformInt } from './draw.ts';

const list = [
  { code: 'FR', sovereign: true }, { code: 'JP', sovereign: true }, { code: 'PE', sovereign: true },
  { code: 'GL', sovereign: false }, { code: 'HK', sovereign: false }, { code: 'VA', sovereign: true },
];

describe('candidates', () => {
  test('all countries: sovereign states only', () => {
    expect(candidates({ source: 'all', countries: list, wishes: [], visited: [], withoutVisited: false })).toEqual(['FR', 'JP', 'PE', 'VA']);
  });
  test('my wishlist: any listed entity, non-sovereign ones included; unknown codes dropped', () => {
    expect(candidates({ source: 'wishlist', countries: list, wishes: ['GL', 'PE', 'XX'], visited: [], withoutVisited: false })).toEqual(['GL', 'PE']);
  });
  test('without visited countries', () => {
    expect(candidates({ source: 'all', countries: list, wishes: [], visited: ['FR', 'VA'], withoutVisited: true })).toEqual(['JP', 'PE']);
    expect(candidates({ source: 'all', countries: list, wishes: [], visited: ['FR', 'VA'], withoutVisited: false })).toEqual(['FR', 'JP', 'PE', 'VA']);
    expect(candidates({ source: 'wishlist', countries: list, wishes: ['FR'], visited: ['FR'], withoutVisited: true })).toEqual([]);
  });
  test('no duplicates even if the wishlist repeats a code', () => {
    expect(candidates({ source: 'wishlist', countries: list, wishes: ['JP', 'JP'], visited: [], withoutVisited: true })).toEqual(['JP']);
  });
});

describe('uniformInt: no modulo bias', () => {
  test('a draw above the last whole multiple of n is thrown away and drawn again', () => {
    // 2^32 = 4294967296; for n = 3 the largest multiple is 4294967295, so 4294967295 itself is rejected
    const draws = [4294967295, 7];
    expect(uniformInt(3, () => draws.shift()!)).toBe(1);
    expect(draws).toEqual([]);
  });
  test('every value is reachable and stays in range', () => {
    const seen = new Set<number>();
    for (let r = 0; r < 50; r++) seen.add(uniformInt(5, () => r));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });
  test('n = 1 is always 0; n < 1 throws', () => {
    expect(uniformInt(1, () => 123456)).toBe(0);
    expect(() => uniformInt(0, () => 0)).toThrow();
  });
  test('cryptoInt is uniform enough over many draws', () => {
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 60_000; i++) counts[cryptoInt(6)]++;
    for (const c of counts) expect(Math.abs(c - 10_000)).toBeLessThan(600);
  });
});

describe('pickCountry', () => {
  const at = (i: number) => (n: number) => Math.min(i, n - 1);
  test('nothing to pick from: null', () => {
    expect(pickCountry([], at(0))).toBeNull();
  });
  test('one candidate: that one, even if it was the previous draw', () => {
    expect(pickCountry(['JP'], at(0), 'JP')).toBe('JP');
  });
  test('never the same country twice in a row when there is a choice', () => {
    expect(pickCountry(['FR', 'JP'], at(0), 'FR')).toBe('JP');
    expect(pickCountry(['FR', 'JP'], at(1), 'JP')).toBe('FR');
    for (let i = 0; i < 3; i++) expect(pickCountry(['FR', 'JP', 'PE', 'VA'], at(i), 'JP')).not.toBe('JP');
  });
  test('uniform over the others: each index maps to one country, all reachable', () => {
    const got = [0, 1, 2].map((i) => pickCountry(['FR', 'JP', 'PE', 'VA'], at(i), 'JP'));
    expect(got).toEqual(['FR', 'PE', 'VA']);
    expect([0, 1, 2, 3].map((i) => pickCountry(['FR', 'JP', 'PE', 'VA'], at(i)))).toEqual(['FR', 'JP', 'PE', 'VA']);
  });
  test('a previous draw that is no longer a candidate does not shrink the choice', () => {
    expect([0, 1].map((i) => pickCountry(['FR', 'JP'], at(i), 'PE'))).toEqual(['FR', 'JP']);
  });
});
