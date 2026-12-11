import { describe, expect, test, vi } from 'vitest';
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
});

describe('editing trips', () => {
  type Tr = import('./types.ts').Trip;
  const step = (id: number, name = `S${id}`) => ({ id, name, lat: 0, lng: id, countryCode: null, arriveDate: null, leaveDate: null, note: '' });
  const trip = (id: number, over: Partial<Tr> = {}): Tr => ({ id, userId: 1, title: `T${id}`, startDate: null, endDate: null, state: 'planned', notePublic: '', steps: [], ...over });
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  const loaded = async (trips: Tr[], deps: Parameters<typeof createAppStore>[0] = {}) => {
    const s = createAppStore({ trips: async () => trips, ...deps });
    await s.getState().loadTrips();
    return s;
  };
  const title = (s: ReturnType<typeof createAppStore>, id = 1) => s.getState().trips?.find((t) => t.id === id)?.title;

  test('createTrip adds the new trip in the server’s order and returns it', async () => {
    const s = await loaded([trip(1, { startDate: '2024-01-01' }), trip(2)], { createTrip: async (b) => trip(3, { title: b.title, startDate: '2025-05-01' }) });
    const t = await s.getState().createTrip({ title: 'Lisbon' });
    expect(t?.title).toBe('Lisbon');
    expect(s.getState().trips?.map((x) => x.id)).toEqual([3, 1, 2]);
  });
  test('createTrip works before the list has loaded, then reloads it', async () => {
    let loads = 0;
    const s = createAppStore({ trips: async () => { loads++; return [trip(3, { title: 'Lisbon' }), trip(1)]; }, createTrip: async (b) => trip(3, { title: b.title }) });
    const t = await s.getState().createTrip({ title: 'Lisbon' });
    expect(t?.id).toBe(3);
    expect(s.getState().trips?.map((x) => x.id)).toContain(3);
    await vi.waitFor(() => expect(loads).toBe(1));
    await vi.waitFor(() => expect(s.getState().trips?.map((x) => x.id)).toEqual([3, 1]));
  });
  test('createTrip works after the list failed to load', async () => {
    let fail = true;
    const s = createAppStore({ trips: async () => { if (fail) throw new Error('down'); return [trip(3), trip(1)]; }, createTrip: async (b) => trip(3, { title: b.title }) });
    await s.getState().loadTrips();
    expect(s.getState().tripsFailed).toBe(true);
    fail = false;
    expect((await s.getState().createTrip({ title: 'x' }))?.id).toBe(3);
    expect(s.getState().trips?.some((x) => x.id === 3)).toBe(true);
    await vi.waitFor(() => expect(s.getState().tripsFailed).toBe(false));
  });
  test('a failed creation is reported and adds nothing', async () => {
    const s = await loaded([trip(1)], { createTrip: async () => { throw new Error('Title too long.'); } });
    expect(await s.getState().createTrip({ title: 'x' })).toBeNull();
    expect(s.getState().error).toBe('Title too long.');
    expect(s.getState().trips).toHaveLength(1);
  });
  test('an edit shows at once, then the server’s trip replaces it', async () => {
    const d = deferred<Tr>();
    const s = await loaded([trip(1)], { updateTrip: () => d.promise });
    const done = s.getState().updateTrip(1, { title: 'Lisbon' });
    expect(title(s)).toBe('Lisbon');
    expect(s.getState().saving).toBe(1);
    d.resolve(trip(1, { title: 'Lisbon', state: 'done' }));
    expect(await done).toBe(true);
    expect(s.getState().trips?.[0].state).toBe('done');
    expect(s.getState().saving).toBe(0);
  });
  test('a failed edit restores the previous value and says why', async () => {
    const s = await loaded([trip(1)], { updateTrip: async () => { throw new Error('Could not save.'); } });
    expect(await s.getState().updateTrip(1, { title: 'Lisbon' })).toBe(false);
    expect(title(s)).toBe('T1');
    expect(s.getState().error).toBe('Could not save.');
  });
  test('edits of a trip are sent one after the other, and a late answer does not undo a newer edit', async () => {
    const first = deferred<Tr>();
    const second = deferred<Tr>();
    const sent: string[] = [];
    const s = await loaded([trip(1)], { updateTrip: (_id, p) => { sent.push(p.title!); return sent.length === 1 ? first.promise : second.promise; } });
    const a = s.getState().updateTrip(1, { title: 'A' });
    const b = s.getState().updateTrip(1, { title: 'B' });
    await Promise.resolve();
    expect(sent).toEqual(['A']); // B waits for A
    expect(title(s)).toBe('B');
    first.resolve(trip(1, { title: 'A' }));
    await a;
    expect(title(s)).toBe('B');
    expect(sent).toEqual(['A', 'B']);
    second.resolve(trip(1, { title: 'B' }));
    await b;
    expect(title(s)).toBe('B');
  });
  test('an older edit that fails keeps the newer one', async () => {
    const second = deferred<Tr>();
    let n = 0;
    const s = await loaded([trip(1)], { updateTrip: () => (++n === 1 ? Promise.reject(new Error('nope')) : second.promise) });
    const a = s.getState().updateTrip(1, { notePublic: 'note' });
    s.getState().updateTrip(1, { title: 'B' });
    await a;
    expect(s.getState().trips?.[0]).toMatchObject({ title: 'B', notePublic: '' });
    second.resolve(trip(1, { title: 'B' }));
  });
  test('step edits, removals and reordering show at once and come back on failure', async () => {
    const t = trip(1, { steps: [step(1), step(2), step(3)] });
    const s = await loaded([t], {
      updateStep: async () => { throw new Error('a'); },
      deleteStep: async () => { throw new Error('b'); },
      reorderSteps: async () => { throw new Error('c'); },
    });
    const names = () => s.getState().trips?.[0].steps.map((x) => x.name);
    const p1 = s.getState().updateStep(1, 2, { name: 'Lisbon' });
    expect(names()).toEqual(['S1', 'Lisbon', 'S3']);
    await p1;
    expect(names()).toEqual(['S1', 'S2', 'S3']);
    const p2 = s.getState().deleteStep(1, 1);
    expect(names()).toEqual(['S2', 'S3']);
    await p2;
    expect(names()).toEqual(['S1', 'S2', 'S3']);
    const p3 = s.getState().reorderSteps(1, [3, 1, 2]);
    expect(names()).toEqual(['S3', 'S1', 'S2']);
    await p3;
    expect(names()).toEqual(['S1', 'S2', 'S3']);
    expect(s.getState().error).toBe('c');
  });
  test('addStep waits for its turn and takes the server’s trip', async () => {
    const order: string[] = [];
    const s = await loaded([trip(1)], {
      updateTrip: async (_id, p) => { order.push('title'); return trip(1, { title: p.title }); },
      addStep: async (_id, b) => { order.push('step'); return trip(1, { title: 'Lisbon', steps: [step(7, b.name)] }); },
    });
    s.getState().updateTrip(1, { title: 'Lisbon' });
    const added = await s.getState().addStep(1, { name: 'Belém', lat: 38.7, lng: -9.2 });
    expect(order).toEqual(['title', 'step']);
    expect(added?.steps.map((x) => x.name)).toEqual(['Belém']);
    expect(s.getState().trips?.[0].steps).toHaveLength(1);
  });
  test('deleteTrip takes the trip off at once; a failure brings it back', async () => {
    const d = deferred<void>();
    const s = await loaded([trip(1), trip(2)], { deleteTrip: () => d.promise });
    const done = s.getState().deleteTrip(1);
    expect(s.getState().trips?.map((x) => x.id)).toEqual([2]);
    d.reject(new Error('no'));
    expect(await done).toBe(false);
    expect(s.getState().trips?.map((x) => x.id)).toEqual([1, 2]);
    expect(s.getState().error).toBe('no');
  });
  test('deleteTrip waits for the trip’s edits in flight, and later edits of it are dropped', async () => {
    const edit = deferred<Tr>();
    const order: string[] = [];
    const s = await loaded([trip(1)], {
      updateTrip: () => { order.push('edit'); return edit.promise; },
      deleteTrip: async () => { order.push('delete'); },
    });
    s.getState().updateTrip(1, { title: 'A' });
    const del = s.getState().deleteTrip(1);
    expect(await s.getState().updateTrip(1, { title: 'B' })).toBe(false);
    await Promise.resolve();
    expect(order).toEqual(['edit']);
    edit.resolve(trip(1, { title: 'A' }));
    expect(await del).toBe(true);
    expect(order).toEqual(['edit', 'delete']);
    expect(s.getState().trips).toEqual([]);
  });
  test('lastSave tells whether the latest answered edit worked', async () => {
    let fail = false;
    const s = await loaded([trip(1)], { updateTrip: async (_id, p) => { if (fail) throw new Error('x'); return trip(1, p); } });
    expect(s.getState().lastSave).toBeNull();
    await s.getState().updateTrip(1, { title: 'A' });
    expect(s.getState().lastSave).toBe('ok');
    fail = true;
    await s.getState().updateTrip(1, { title: 'B' });
    expect(s.getState().lastSave).toBe('failed');
  });
  test('pendingSteps counts the steps being added, so two placed steps get different numbers', async () => {
    const a = deferred<Tr>();
    const s = await loaded([trip(1)], { addStep: () => a.promise });
    expect(s.getState().pendingSteps(1)).toBe(0);
    s.getState().addStep(1, { name: 'Step 1', lat: 0, lng: 0 });
    const second = s.getState().addStep(1, { name: 'Step 2', lat: 0, lng: 1 });
    expect(s.getState().pendingSteps(1)).toBe(2);
    a.resolve(trip(1, { steps: [step(1)] }));
    await second;
    expect(s.getState().pendingSteps(1)).toBe(0);
  });
});
