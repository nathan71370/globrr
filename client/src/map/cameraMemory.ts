// Where the globe's camera goes when it shows someone else's trips, and comes back.
// The map lives for the whole session (see Stage.tsx), so the camera simply stays where it was
// when the same globe is shown again; switching owners remembers the camera of the one left.
import type { Owner } from '../store.ts';

export type Camera = { center: [number, number]; zoom: number };

export type CameraMemory = {
  remember(owner: Owner, camera: Camera): void;
  recall(owner: Owner): Camera | null;
  clear(): void;
};

export function createCameraMemory(): CameraMemory {
  const cams = new Map<Owner, Camera>();
  return {
    remember: (owner, c) => { cams.set(owner, { center: [c.center[0], c.center[1]], zoom: c.zoom }); },
    recall: (owner) => cams.get(owner) ?? null,
    clear: () => cams.clear(),
  };
}

export type CameraPlan =
  /** leave the camera alone (same globe again, or a trip in the address is about to be flown to) */
  | { kind: 'stay' }
  /** back to the camera left on this globe */
  | { kind: 'restore'; camera: Camera }
  /** frame all the owner's trips */
  | { kind: 'fitAll' }
  /** the whole world, as when the app opens */
  | { kind: 'world' };

/**
 * What to do with the camera when the globe goes from `from`'s trips (`undefined`: none shown yet) to `to`'s.
 * `focused`: the address names a trip, which the globe flies to anyway.
 * Another member's globe always opens on their trips; one's own comes back to where one left it.
 */
export function planCamera(from: Owner | undefined, to: Owner, memory: CameraMemory, { focused }: { focused: boolean }): CameraPlan {
  if (from === to || focused) return { kind: 'stay' };
  if (to !== null) return { kind: 'fitAll' };
  if (from === undefined) return { kind: 'stay' }; // the map opens on the world
  const camera = memory.recall(null);
  return camera ? { kind: 'restore', camera } : { kind: 'world' };
}
