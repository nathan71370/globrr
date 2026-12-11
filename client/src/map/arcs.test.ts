import { expect, test } from 'vitest';
import { greatCircle } from './arcs.ts';

const noJump = (lines: [number, number][][]) => {
  for (const line of lines) for (let i = 1; i < line.length; i++) expect(Math.abs(line[i][0] - line[i - 1][0])).toBeLessThan(180);
};

test('Tokyo → Los Angeles goes across the Pacific', () => {
  const lines = greatCircle([139.76, 35.68], [-118.24, 34.05]);
  expect(lines.length).toBe(2);
  noJump(lines);
  expect(lines.flat().every(([lng]) => lng >= 139 || lng <= -118)).toBe(true); // never over Europe
});

test('Paris → Tokyo is one line bulging north', () => {
  const lines = greatCircle([2.35, 48.85], [139.76, 35.68]);
  expect(lines.length).toBe(1);
  expect(Math.max(...lines[0].map(([, lat]) => lat))).toBeGreaterThan(60);
  expect(greatCircle([2.35, 48.85], [2.35, 48.85])).toEqual([]);
});

test('the line is cut exactly at the antimeridian, in both directions', () => {
  for (const [a, b] of [[[139.76, 35.68], [-118.24, 34.05]], [[-118.24, 34.05], [139.76, 35.68]]] as [number, number][][]) {
    const lines = greatCircle(a, b);
    expect(lines.length).toBe(2);
    expect(lines[0][0]).toEqual(a);
    expect(lines[1].at(-1)).toEqual(b);
    const end = lines[0].at(-1)!;
    const start = lines[1][0];
    expect(Math.abs(end[0])).toBe(180);
    expect(start[0]).toBe(-end[0]);
    expect(start[1]).toBeCloseTo(end[1], 9);
  }
});

test('Los Angeles → Tokyo crosses westward', () => {
  const lines = greatCircle([-118.24, 34.05], [139.76, 35.68]);
  expect(lines.length).toBe(2);
  noJump(lines);
  expect(lines[0].at(-1)![0]).toBe(-180);
  expect(lines[1][0][0]).toBe(180);
});

test('antipodal points give finite coordinates', () => {
  const lines = greatCircle([0, 0], [180, 0]);
  expect(lines.length).toBeGreaterThan(0);
  for (const [lng, lat] of lines.flat()) {
    expect(Number.isFinite(lng) && Number.isFinite(lat)).toBe(true);
  }
  noJump(lines);
  const pts = greatCircle([10, 20], [-170, -20]).flat();
  expect(pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
});

test('both endpoints are always present and points are about segmentKm apart', () => {
  const lines = greatCircle([2.35, 48.85], [-0.12, 51.5], 50);
  expect(lines.length).toBe(1);
  expect(lines[0][0]).toEqual([2.35, 48.85]);
  expect(lines[0].at(-1)).toEqual([-0.12, 51.5]);
  expect(lines[0].length).toBeGreaterThan(5);
  expect(greatCircle([2.35, 48.85], [2.36, 48.85]).flat().length).toBe(2);
});

test('a route lying on the antimeridian stays on it without a bogus cut', () => {
  for (const [a, b] of [[[180, 10], [180, 40]], [[-180, 10], [180, 40]], [[180, 10], [-180, 40]]] as [number, number][][]) {
    const lines = greatCircle(a, b);
    expect(lines.length).toBe(1);
    noJump(lines);
    expect(lines[0].every(([lng]) => Math.abs(lng) > 179.999)).toBe(true);
  }
});

test('an endpoint exactly on the antimeridian leaves no one-point line', () => {
  for (const [a, b] of [[[0, 0], [180, 0]], [[180, 0], [0, 0]], [[-170, 10], [180, 20]], [[180, 20], [-170, 10]], [[170, 10], [-180, 20]]] as [number, number][][]) {
    const lines = greatCircle(a, b);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(new Set(line.map(([x, y]) => `${x},${y}`)).size).toBeGreaterThanOrEqual(2);
    }
    noJump(lines);
  }
});
