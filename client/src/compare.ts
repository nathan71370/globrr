// Comparing two globes: the countries one has been to and the other has not, and those both have.
import type { Trip } from './types.ts';
import { statsOf } from '../../server/src/stats.ts';

export type Comparison = { mine: string[]; theirs: string[]; both: string[] };

/** Country codes by who has been there (planned trips do not count), each list sorted. */
export function compareGlobes(mine: Trip[], theirs: Trip[]): Comparison {
  const a = statsOf(mine).countries;
  const b = new Set(statsOf(theirs).countries);
  const mineSet = new Set(a);
  return { mine: a.filter((c) => !b.has(c)), theirs: [...b].filter((c) => !mineSet.has(c)).sort(), both: a.filter((c) => b.has(c)) };
}
