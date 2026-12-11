import { describe, expect, test } from 'vitest';
import { dropIndex, move } from './reorder.ts';

describe('move', () => {
  test('moves an item up, down, or nowhere', () => {
    expect(move(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(move(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
    expect(move(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(move(['a', 'b'], -1, 0)).toEqual(['a', 'b']);
  });
  test('does not change the given list', () => {
    const list = ['a', 'b', 'c'];
    move(list, 0, 2);
    expect(list).toEqual(['a', 'b', 'c']);
  });
});

describe('dropIndex', () => {
  // three rows of 50 px: their middles at 25, 75, 125
  const mids = [25, 75, 125];
  test('stays in place while the row has not passed a neighbour’s middle', () => {
    expect(dropIndex(mids, 0, 25)).toBe(0);
    expect(dropIndex(mids, 0, 70)).toBe(0);
    expect(dropIndex(mids, 2, 80)).toBe(2);
  });
  test('passing a middle takes that place', () => {
    expect(dropIndex(mids, 0, 76)).toBe(1);
    expect(dropIndex(mids, 0, 300)).toBe(2);
    expect(dropIndex(mids, 2, 74)).toBe(1);
    expect(dropIndex(mids, 2, -40)).toBe(0);
    expect(dropIndex(mids, 1, 20)).toBe(0);
    expect(dropIndex(mids, 1, 130)).toBe(2);
  });
});
