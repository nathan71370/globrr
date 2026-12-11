import { describe, expect, test } from 'vitest';
import { createAppStore } from './store.ts';

describe('app store', () => {
  test('starts without an error', () => {
    expect(createAppStore().getState().error).toBeNull();
  });
  test('notify keeps the message until it is cleared', () => {
    const s = createAppStore();
    s.getState().notify('Could not save.');
    expect(s.getState().error).toBe('Could not save.');
    s.getState().clearError();
    expect(s.getState().error).toBeNull();
  });
  test('a newer message replaces the older one', () => {
    const s = createAppStore();
    s.getState().notify('first');
    s.getState().notify('second');
    expect(s.getState().error).toBe('second');
  });
});

describe('trips', () => {
  const trip = (id: number, userId = 1) => ({ id, userId, title: `T${id}`, startDate: null, endDate: null, state: 'planned' as const, notePublic: '', steps: [] });

  test('loadTrips fills the list', async () => {
    const s = createAppStore({ trips: async () => [trip(1), trip(2)] });
    expect(s.getState().trips).toBeNull();
    await s.getState().loadTrips();
    expect(s.getState().trips?.map((t) => t.id)).toEqual([1, 2]);
    expect(s.getState().tripsFailed).toBe(false);
  });
  test('asks for the given member', async () => {
    const asked: (number | undefined)[] = [];
    const s = createAppStore({ trips: async (u) => { asked.push(u); return [trip(5, 2)]; } });
    await s.getState().loadTrips(2);
    expect(asked).toEqual([2]);
    expect(s.getState().tripsOf).toBe(2);
  });
  test('a failure is reported and flagged', async () => {
    const s = createAppStore({ trips: async () => { throw new Error('Could not connect.'); } });
    await s.getState().loadTrips();
    expect(s.getState().tripsFailed).toBe(true);
    expect(s.getState().error).toBe('Could not connect.');
  });
  test('a late answer for another member is dropped', async () => {
    let release!: (t: ReturnType<typeof trip>[]) => void;
    const s = createAppStore({ trips: (u) => (u === 2 ? new Promise((r) => { release = r; }) : Promise.resolve([trip(1)])) });
    const slow = s.getState().loadTrips(2);
    await s.getState().loadTrips();
    release([trip(9, 2)]);
    await slow;
    expect(s.getState().trips?.map((t) => t.id)).toEqual([1]);
  });
  test('selectTrip', () => {
    const s = createAppStore({ trips: async () => [] });
    s.getState().selectTrip(3);
    expect(s.getState().selectedTripId).toBe(3);
    s.getState().selectTrip(null);
    expect(s.getState().selectedTripId).toBeNull();
  });
});
