import { describe, expect, test } from 'vitest';
import { createCameraMemory, planCamera } from './cameraMemory.ts';

const paris = { center: [2.35, 48.85] as [number, number], zoom: 5 };
const tokyo = { center: [139.7, 35.7] as [number, number], zoom: 4 };

describe('camera memory', () => {
  test('keeps one camera per owner, the viewer included', () => {
    const m = createCameraMemory();
    m.remember(null, paris);
    m.remember(2, tokyo);
    expect(m.recall(null)).toEqual(paris);
    expect(m.recall(2)).toEqual(tokyo);
    expect(m.recall(3)).toBeNull();
  });
  test('a newer camera replaces the older one, and a stored camera is a copy', () => {
    const m = createCameraMemory();
    const cam = { center: [1, 1] as [number, number], zoom: 1 };
    m.remember(null, cam);
    cam.center[0] = 99;
    expect(m.recall(null)?.center).toEqual([1, 1]);
    m.remember(null, paris);
    expect(m.recall(null)).toEqual(paris);
  });
  test('clear forgets everything', () => {
    const m = createCameraMemory();
    m.remember(null, paris);
    m.clear();
    expect(m.recall(null)).toBeNull();
  });
});

describe('where the camera goes when the globe is shown', () => {
  const memory = (entries: [number | null, typeof paris][] = []) => {
    const m = createCameraMemory();
    for (const [o, c] of entries) m.remember(o, c);
    return m;
  };

  test('the same owner again (back from Members, Settings, a language switch): the camera stays where it was', () => {
    expect(planCamera(null, null, memory([[null, paris]]), { focused: false })).toEqual({ kind: 'stay' });
    expect(planCamera(2, 2, memory(), { focused: false })).toEqual({ kind: 'stay' });
  });
  test('the very first globe of the session keeps the initial world view, or frames a member’s trips', () => {
    expect(planCamera(undefined, null, memory(), { focused: false })).toEqual({ kind: 'stay' });
    expect(planCamera(undefined, 2, memory(), { focused: false })).toEqual({ kind: 'fitAll' });
  });
  test('another member’s globe flies to their trips', () => {
    expect(planCamera(null, 2, memory([[2, tokyo]]), { focused: false })).toEqual({ kind: 'fitAll' });
    expect(planCamera(2, 3, memory(), { focused: false })).toEqual({ kind: 'fitAll' });
  });
  test('back to one’s own globe from a member’s: the camera one left', () => {
    expect(planCamera(2, null, memory([[null, paris]]), { focused: false })).toEqual({ kind: 'restore', camera: paris });
  });
  test('back to one’s own globe without a remembered camera: the whole world', () => {
    expect(planCamera(2, null, memory(), { focused: false })).toEqual({ kind: 'world' });
  });
  test('a trip asked by the address wins: the globe flies to it instead', () => {
    expect(planCamera(null, 2, memory(), { focused: true })).toEqual({ kind: 'stay' });
    expect(planCamera(2, null, memory([[null, paris]]), { focused: true })).toEqual({ kind: 'stay' });
  });
});
