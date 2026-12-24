import { describe, expect, test, vi } from 'vitest';
import { createAppStore, selectAlbum, selectOrganizer, selectTrips, selectTripsFailed, UNDO_MS, type AlbumSource } from './store.ts';
import type { PhotosResponse } from './types.ts';

const mine = (s: ReturnType<typeof createAppStore>) => selectTrips(null)(s.getState());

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
  const trip = (id: number, userId = 1) => ({ id, userId, companions: [], title: `T${id}`, startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl: null, library: false, steps: [] });

  test('loadTrips fills the list', async () => {
    const s = createAppStore({ trips: async () => [trip(1), trip(2)] });
    expect(mine(s)).toBeNull();
    await s.getState().loadTrips();
    expect(mine(s)?.map((t) => t.id)).toEqual([1, 2]);
    expect(selectTripsFailed(null)(s.getState())).toBe(false);
  });
  test('asks for the given member, and keeps their list apart', async () => {
    const asked: (number | undefined)[] = [];
    const s = createAppStore({ trips: async (u) => { asked.push(u); return [trip(5, 2)]; } });
    await s.getState().loadTrips(2);
    expect(asked).toEqual([2]);
    expect(selectTrips(2)(s.getState())?.map((t) => t.id)).toEqual([5]);
    expect(mine(s)).toBeNull();
  });
  test('a failure is reported and flagged', async () => {
    const s = createAppStore({ trips: async () => { throw new Error('Could not connect.'); } });
    await s.getState().loadTrips();
    expect(selectTripsFailed(null)(s.getState())).toBe(true);
    expect(s.getState().error).toBe('Could not connect.');
  });
  test('a late answer for another member never shows under someone else’s name', async () => {
    let release!: (t: ReturnType<typeof trip>[]) => void;
    const s = createAppStore({ trips: (u) => (u === 2 ? new Promise((r) => { release = r; }) : Promise.resolve([trip(1)])) });
    const slow = s.getState().loadTrips(2);
    await s.getState().loadTrips();
    expect(selectTrips(2)(s.getState())).toBeNull(); // Bob's globe: nothing yet, not Camille's trips
    release([trip(9, 2)]);
    await slow;
    expect(mine(s)?.map((t) => t.id)).toEqual([1]);
    expect(selectTrips(2)(s.getState())?.map((t) => t.id)).toEqual([9]);
    expect(selectTrips(3)(s.getState())).toBeNull();
  });
});

describe('cache (stale while revalidate)', () => {
  type Tr = import('./types.ts').Trip;
  const trip = (id: number, over: Partial<Tr> = {}): Tr => ({ id, userId: 1, companions: [], title: `T${id}`, startDate: null, endDate: null, state: 'planned', notePublic: '', albumUrl: null, library: false, steps: [], ...over });
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  const member = (userId: number) => ({ userId, pseudo: `M${userId}`, avatarUrl: null, stats: { trips: 1, countries: [], km: 0 }, planned: 0 });

  test('a list already loaded shows at once while a fresh copy is fetched, then the fresh copy replaces it', async () => {
    let answer = deferred<Tr[]>();
    const s = createAppStore({ trips: () => answer.promise });
    const first = s.getState().loadTrips();
    answer.resolve([trip(1)]);
    await first;
    answer = deferred<Tr[]>();
    const again = s.getState().loadTrips();
    expect(mine(s)?.map((t) => t.id)).toEqual([1]); // no loading state, no flash
    answer.resolve([trip(1), trip(2)]);
    await again;
    expect(mine(s)?.map((t) => t.id)).toEqual([1, 2]);
  });
  test('each member’s list is kept: going back to a member shows their trips at once', async () => {
    const answers: Record<number, Tr[]> = { 2: [trip(5, { userId: 2 })], 3: [trip(7, { userId: 3 })] };
    let hold: Promise<void> | null = null;
    const s = createAppStore({ trips: async (u) => { await hold; return answers[u!]; } });
    await s.getState().loadTrips(2);
    await s.getState().loadTrips(3);
    hold = new Promise(() => {}); // the network now hangs
    void s.getState().loadTrips(2);
    expect(selectTrips(2)(s.getState())?.map((t) => t.id)).toEqual([5]);
    expect(selectTrips(3)(s.getState())?.map((t) => t.id)).toEqual([7]);
  });
  test('a refresh that fails keeps the list shown, without a failure state or a notice', async () => {
    let fail = false;
    const s = createAppStore({ trips: async () => { if (fail) throw new Error('down'); return [trip(1)]; } });
    await s.getState().loadTrips();
    fail = true;
    await s.getState().loadTrips();
    expect(mine(s)?.map((t) => t.id)).toEqual([1]);
    expect(selectTripsFailed(null)(s.getState())).toBe(false);
    expect(s.getState().error).toBeNull();
  });
  test('the same list asked twice at once makes one request', async () => {
    let calls = 0;
    const d = deferred<Tr[]>();
    const s = createAppStore({ trips: () => { calls++; return d.promise; } });
    const a = s.getState().loadTrips();
    const b = s.getState().loadTrips();
    d.resolve([trip(1)]);
    await Promise.all([a, b]);
    expect(calls).toBe(1);
  });
  test('a refresh answered while an edit is still in flight keeps the edit shown', async () => {
    const edit = deferred<Tr>();
    const refresh = deferred<Tr[]>();
    let n = 0;
    const s = createAppStore({ trips: () => (++n === 1 ? Promise.resolve([trip(1)]) : refresh.promise), updateTrip: () => edit.promise });
    await s.getState().loadTrips();
    const saving = s.getState().updateTrip(1, { title: 'Lisbon' });
    const loading = s.getState().loadTrips();
    refresh.resolve([trip(1, { title: 'T1' })]); // read before the edit reached the server
    await loading;
    expect(mine(s)?.[0].title).toBe('Lisbon');
    edit.resolve(trip(1, { title: 'Lisbon' }));
    await saving;
    expect(mine(s)?.[0].title).toBe('Lisbon');
  });
  test('a refresh answered while a trip is being deleted does not bring it back', async () => {
    const del = deferred<void>();
    const refresh = deferred<Tr[]>();
    let n = 0;
    const s = createAppStore({ trips: () => (++n === 1 ? Promise.resolve([trip(1), trip(2)]) : refresh.promise), deleteTrip: () => del.promise });
    await s.getState().loadTrips();
    const deleting = s.getState().deleteTrip(1);
    const loading = s.getState().loadTrips();
    refresh.resolve([trip(1), trip(2)]);
    await loading;
    expect(mine(s)?.map((t) => t.id)).toEqual([2]);
    del.resolve();
    await deleting;
    expect(mine(s)?.map((t) => t.id)).toEqual([2]);
  });
  test('a refresh that started before a trip was created does not drop the new trip', async () => {
    const stale = deferred<Tr[]>();
    let n = 0;
    const s = createAppStore({
      trips: () => (++n === 1 ? Promise.resolve([trip(1)]) : n === 2 ? stale.promise : Promise.resolve([trip(3), trip(1)])),
      createTrip: async (b) => trip(3, { title: b.title }),
    });
    await s.getState().loadTrips();
    const loading = s.getState().loadTrips();
    await s.getState().createTrip({ title: 'Lisbon' });
    stale.resolve([trip(1)]); // read before the trip existed
    await loading;
    await vi.waitFor(() => expect(mine(s)?.map((t) => t.id)).toEqual([3, 1]));
  });

  test('a write answered before an overlapping refresh is not undone by the refresh’s older answer', async () => {
    const edit = deferred<Tr>();
    const del = deferred<void>();
    const stale = deferred<Tr[]>();
    let n = 0;
    const s = createAppStore({
      trips: () => (++n === 1 ? Promise.resolve([trip(1), trip(2)]) : n === 2 ? stale.promise : Promise.resolve([trip(1, { title: 'Lisbon' })])),
      updateTrip: () => edit.promise,
      deleteTrip: () => del.promise,
    });
    await s.getState().loadTrips();
    const saving = s.getState().updateTrip(1, { title: 'Lisbon' });
    const deleting = s.getState().deleteTrip(2);
    const loading = s.getState().loadTrips(); // served by the server before the writes
    edit.resolve(trip(1, { title: 'Lisbon' }));
    del.resolve();
    await saving;
    await deleting;
    stale.resolve([trip(1), trip(2)]);
    await loading;
    expect(mine(s)?.map((t) => [t.id, t.title])).toEqual([[1, 'Lisbon']]);
  });
  test('members: the stats are read again once a change to my trips is answered', async () => {
    const first = deferred<ReturnType<typeof member>[]>();
    let calls = 0;
    const s = createAppStore({
      trips: async () => [trip(1)],
      members: () => (++calls === 1 ? first.promise : Promise.resolve([{ ...member(1), stats: { trips: 2, countries: [], km: 0 } }])),
      createTrip: async (b) => trip(3, { title: b.title }),
    });
    await s.getState().loadTrips();
    const loading = s.getState().loadMembers(); // sent before the trip exists
    await s.getState().createTrip({ title: 'Lisbon' });
    first.resolve([member(1)]);
    await loading;
    await vi.waitFor(() => expect(s.getState().members?.[0].stats.trips).toBe(2));
  });
  test('members: a refresh in flight is visible, so a member missing from the old list can wait for it', async () => {
    const answer = deferred<ReturnType<typeof member>[]>();
    let n = 0;
    const s = createAppStore({ members: () => (++n === 1 ? Promise.resolve([member(1)]) : answer.promise) });
    await s.getState().loadMembers();
    expect(s.getState().membersRefreshing).toBe(false);
    const again = s.getState().loadMembers();
    expect(s.getState().membersRefreshing).toBe(true);
    answer.resolve([member(1), member(4)]);
    await again;
    expect(s.getState().membersRefreshing).toBe(false);
  });
  test('members: kept, shown at once on the next visit, refreshed behind', async () => {
    let answer = deferred<ReturnType<typeof member>[]>();
    const s = createAppStore({ members: () => answer.promise });
    expect(s.getState().members).toBeNull();
    const first = s.getState().loadMembers();
    answer.resolve([member(1)]);
    await first;
    answer = deferred();
    const again = s.getState().loadMembers();
    expect(s.getState().members?.map((m) => m.userId)).toEqual([1]);
    answer.resolve([member(1), member(2)]);
    await again;
    expect(s.getState().members?.map((m) => m.userId)).toEqual([1, 2]);
  });
  test('members: a failure without a list is flagged; with a list, the list stays', async () => {
    let fail = true;
    const s = createAppStore({ members: async () => { if (fail) throw new Error('down'); return [member(1)]; } });
    await s.getState().loadMembers();
    expect(s.getState().membersFailed).toBe(true);
    fail = false;
    await s.getState().loadMembers();
    expect(s.getState().membersFailed).toBe(false);
    fail = true;
    await s.getState().loadMembers();
    expect(s.getState().members?.map((m) => m.userId)).toEqual([1]);
    expect(s.getState().membersFailed).toBe(false);
  });
  test('the map configuration is asked once; after a failure it is asked again next time', async () => {
    let calls = 0;
    let fail = true;
    const s = createAppStore({ config: async () => { calls++; if (fail) throw new Error('down'); return { tilesUrl: 't', glyphsUrl: 'g' }; } });
    expect(s.getState().config).toBeUndefined();
    await s.getState().loadConfig();
    expect(s.getState().config).toBeNull(); // the globe comes up without tiles
    fail = false;
    await s.getState().loadConfig();
    expect(s.getState().config).toEqual({ tilesUrl: 't', glyphsUrl: 'g' });
    await s.getState().loadConfig();
    expect(calls).toBe(2);
  });
  test('the country outlines are fetched once', async () => {
    let calls = 0;
    const s = createAppStore({ countries: async () => { calls++; return { type: 'FeatureCollection', features: [] }; } });
    await Promise.all([s.getState().loadCountries(), s.getState().loadCountries()]);
    await s.getState().loadCountries();
    expect(calls).toBe(1);
    expect(s.getState().countries?.type).toBe('FeatureCollection');
  });
  test('signing out forgets every cached list', async () => {
    const s = createAppStore({ trips: async (u) => [trip(u ?? 1)], members: async () => [member(1)], config: async () => ({ tilesUrl: 't', glyphsUrl: 'g' }) });
    await s.getState().loadTrips();
    await s.getState().loadTrips(2);
    await s.getState().loadMembers();
    await s.getState().loadConfig();
    s.getState().clear();
    expect(mine(s)).toBeNull();
    expect(selectTrips(2)(s.getState())).toBeNull();
    expect(s.getState().members).toBeNull();
    expect(s.getState().config).toBeUndefined();
  });
  test('an answer arriving after sign-out is dropped', async () => {
    const d = deferred<Tr[]>();
    const s = createAppStore({ trips: () => d.promise });
    const loading = s.getState().loadTrips();
    s.getState().clear();
    d.resolve([trip(1)]);
    await loading;
    expect(mine(s)).toBeNull();
  });
});

describe('editing trips', () => {
  type Tr = import('./types.ts').Trip;
  const step = (id: number, name = `S${id}`) => ({ id, name, lat: 0, lng: id, countryCode: null, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false });
  const trip = (id: number, over: Partial<Tr> = {}): Tr => ({ id, userId: 1, companions: [], title: `T${id}`, startDate: null, endDate: null, state: 'planned', notePublic: '', albumUrl: null, library: false, steps: [], ...over });
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  const loaded = async (trips: Tr[], deps: Parameters<typeof createAppStore>[0] = {}) => {
    const s = createAppStore({ trips: async () => trips, ...deps });
    await s.getState().loadTrips();
    return s;
  };
  const title = (s: ReturnType<typeof createAppStore>, id = 1) => mine(s)?.find((t) => t.id === id)?.title;

  test('createTrip adds the new trip in the server’s order and returns it', async () => {
    const s = await loaded([trip(1, { startDate: '2024-01-01' }), trip(2)], { createTrip: async (b) => trip(3, { title: b.title, startDate: '2025-05-01' }) });
    const t = await s.getState().createTrip({ title: 'Lisbon' });
    expect(t?.title).toBe('Lisbon');
    expect(mine(s)?.map((x) => x.id)).toEqual([3, 1, 2]);
  });
  test('copyTrip adds the copy to one’s own trips and leaves the member’s alone', async () => {
    const s = await loaded([trip(1)], { copyTrip: async (id) => trip(7, { title: `copy of ${id}` }) });
    const t = await s.getState().copyTrip(42);
    expect(t?.id).toBe(7);
    expect(s.getState().tripsBy.me?.map((x) => x.id)).toContain(7);
  });
  test('copyTrip says why it failed', async () => {
    const s = await loaded([trip(1)], { copyTrip: async () => { throw new Error('Not found.'); } });
    expect(await s.getState().copyTrip(42)).toBeNull();
    expect(s.getState().error).toBe('Not found.');
  });
  test('createTrip works before the list has loaded, then reloads it', async () => {
    let loads = 0;
    const s = createAppStore({ trips: async () => { loads++; return [trip(3, { title: 'Lisbon' }), trip(1)]; }, createTrip: async (b) => trip(3, { title: b.title }) });
    const t = await s.getState().createTrip({ title: 'Lisbon' });
    expect(t?.id).toBe(3);
    expect(mine(s)?.map((x) => x.id)).toContain(3);
    await vi.waitFor(() => expect(loads).toBe(1));
    await vi.waitFor(() => expect(mine(s)?.map((x) => x.id)).toEqual([3, 1]));
  });
  test('createTrip works after the list failed to load', async () => {
    let fail = true;
    const s = createAppStore({ trips: async () => { if (fail) throw new Error('down'); return [trip(3), trip(1)]; }, createTrip: async (b) => trip(3, { title: b.title }) });
    await s.getState().loadTrips();
    expect(selectTripsFailed(null)(s.getState())).toBe(true);
    fail = false;
    expect((await s.getState().createTrip({ title: 'x' }))?.id).toBe(3);
    expect(mine(s)?.some((x) => x.id === 3)).toBe(true);
    await vi.waitFor(() => expect(selectTripsFailed(null)(s.getState())).toBe(false));
  });
  test('a failed creation is reported and adds nothing', async () => {
    const s = await loaded([trip(1)], { createTrip: async () => { throw new Error('Title too long.'); } });
    expect(await s.getState().createTrip({ title: 'x' })).toBeNull();
    expect(s.getState().error).toBe('Title too long.');
    expect(mine(s)).toHaveLength(1);
  });
  test('importTrips sends the items, then reads the trips again', async () => {
    let server = [trip(1)];
    const sent: unknown[] = [];
    const s = await loaded([], { trips: async () => server, acceptImport: async (items) => { sent.push(items); server = [trip(2), trip(1)]; return 1; } });
    expect(await s.getState().importTrips([{ ids: ['3-1'] }])).toBe(1);
    expect(sent).toEqual([[{ ids: ['3-1'] }]]);
    expect(mine(s)?.map((x) => x.id)).toEqual([2, 1]);
  });
  test('importTrips: a list read while importing is read again afterwards', async () => {
    let server = [trip(1)];
    const read = deferred<Tr[]>();
    let first = true;
    const s = createAppStore({
      trips: async () => { if (first) { first = false; return read.promise; } return server; },
      acceptImport: async () => { server = [trip(2), trip(1)]; return 1; },
    });
    const loading = s.getState().loadTrips();
    const importing = s.getState().importTrips([{ ids: ['3-1'] }]);
    await Promise.resolve();
    read.resolve([trip(1)]); // the old list, read before the import
    expect(await importing).toBe(1);
    await loading;
    await vi.waitFor(() => expect(mine(s)?.map((x) => x.id)).toEqual([2, 1]));
  });
  test('importTrips also refreshes my own list seen as a member (u<myId>) when it is loaded', async () => {
    const asked: (number | undefined)[] = [];
    const s = await loaded([trip(1)], { trips: async (u) => { asked.push(u); return [trip(1)]; }, acceptImport: async () => 1 });
    await s.getState().loadTrips(1);
    asked.length = 0;
    await s.getState().importTrips([{ ids: ['x'] }], 1);
    expect(asked.sort()).toEqual([1, undefined].sort());
    asked.length = 0;
    await s.getState().importTrips([{ ids: ['x'] }], 2); // not loaded: not asked
    expect(asked).toEqual([undefined]);
  });
  test('a failed import is reported and returns null', async () => {
    const s = await loaded([trip(1)], { acceptImport: async () => { throw new Error('These proposals are out of date.'); } });
    expect(await s.getState().importTrips([{ ids: ['x'] }])).toBeNull();
    expect(s.getState().error).toBe('These proposals are out of date.');
  });
  test('an edit shows at once, then the server’s trip replaces it', async () => {
    const d = deferred<Tr>();
    const s = await loaded([trip(1)], { updateTrip: () => d.promise });
    const done = s.getState().updateTrip(1, { title: 'Lisbon' });
    expect(title(s)).toBe('Lisbon');
    expect(s.getState().saving).toBe(1);
    d.resolve(trip(1, { title: 'Lisbon', state: 'done' }));
    expect(await done).toBe(true);
    expect(mine(s)?.[0].state).toBe('done');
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
    expect(mine(s)?.[0]).toMatchObject({ title: 'B', notePublic: '' });
    second.resolve(trip(1, { title: 'B' }));
  });
  test('step edits, removals and reordering show at once and come back on failure', async () => {
    const t = trip(1, { steps: [step(1), step(2), step(3)] });
    const s = await loaded([t], {
      updateStep: async () => { throw new Error('a'); },
      deleteStep: async () => { throw new Error('b'); },
      reorderSteps: async () => { throw new Error('c'); },
    });
    const names = () => mine(s)?.[0].steps.map((x) => x.name);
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
    expect(mine(s)?.[0].steps).toHaveLength(1);
  });
  test('deleteTrip takes the trip off at once; a failure brings it back', async () => {
    const d = deferred<void>();
    const s = await loaded([trip(1), trip(2)], { deleteTrip: () => d.promise });
    const done = s.getState().deleteTrip(1);
    expect(mine(s)?.map((x) => x.id)).toEqual([2]);
    d.reject(new Error('no'));
    expect(await done).toBe(false);
    expect(mine(s)?.map((x) => x.id)).toEqual([1, 2]);
    expect(s.getState().error).toBe('no');
  });
  test('leaveTrip takes a trip one was on off one’s globe at once; a failure reads the trips again', async () => {
    const d = deferred<void>();
    const asked: number[] = [];
    const s = await loaded([trip(1), trip(2, { userId: 7, companions: [1] })], { leaveTrip: (id) => { asked.push(id); return d.promise; } });
    const done = s.getState().leaveTrip(2);
    expect(mine(s)?.map((x) => x.id)).toEqual([1]);
    d.reject(new Error('no'));
    expect(await done).toBe(false);
    expect(asked).toEqual([2]);
    expect(s.getState().error).toBe('no');
    await vi.waitFor(() => expect(mine(s)?.map((x) => x.id)).toEqual([1, 2]));
    expect(await s.getState().leaveTrip(99)).toBe(false);
  });
  test('loadPeople reads everyone once', async () => {
    let n = 0;
    const s = createAppStore({ people: async () => { n++; return [{ userId: 1, pseudo: 'A', avatarUrl: null }]; } });
    await Promise.all([s.getState().loadPeople(), s.getState().loadPeople()]);
    expect(n).toBe(1);
    expect(s.getState().people?.map((p) => p.pseudo)).toEqual(['A']);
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
    expect(mine(s)).toEqual([]);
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

describe('album photos', () => {
  const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((a) => { resolve = a; }); return { promise, resolve }; };
  const src = { kind: 'trips' as const, id: 1, url: 'https://p.example/share/abcdefghijklmnopqrstuvwxyz' };
  const page = (n: number, ids: string[], extra: Partial<PhotosResponse> = {}): PhotosResponse => ({
    provider: 'immich', openUrl: src.url, title: 'Lisbon', total: 3, page: n, pages: 2,
    photos: ids.map((id) => ({ id, width: 4, height: 3, takenAt: null, video: false })), error: null, ...extra,
  });
  const slot = (s: ReturnType<typeof createAppStore>, source: AlbumSource = src) => selectAlbum(source)(s.getState());

  test('a link just edited is read only once the edit is saved, never answered with the old link', async () => {
    const oldUrl = 'https://p.example/share/oldoldoldoldoldoldoldold';
    const trip = { id: 1, userId: 1, companions: [], title: 'T', startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl: oldUrl, library: false, steps: [] };
    let saved = oldUrl;
    const patch = deferred<typeof trip>();
    const asked: string[] = [];
    const s = createAppStore({
      trips: async () => [trip],
      updateTrip: async (_id, p) => { const t = await patch.promise; saved = p.albumUrl ?? ''; return { ...t, albumUrl: saved }; },
      photos: async () => { asked.push(saved); return page(1, ['a'], { openUrl: saved }); },
    });
    await s.getState().loadTrips();
    void s.getState().updateTrip(1, { albumUrl: src.url });
    const loading = s.getState().loadAlbum({ ...src, tripId: 1 });
    await Promise.resolve();
    expect(asked).toEqual([]); // waits for the edit
    patch.resolve(trip);
    await loading;
    expect(asked).toEqual([src.url]);
    expect(slot(s)?.album?.openUrl).toBe(src.url);
  });
  test('an answer for another link than the one asked is dropped', async () => {
    const s = createAppStore({ photos: async (_k, _i, n) => page(n, ['a'], { openUrl: 'https://p.example/share/somethingelsesomethingelse' }) });
    await s.getState().loadAlbum(src);
    expect(slot(s)?.album ?? null).toBeNull();
    expect(slot(s)?.loading).toBe(false);
    expect(slot(s)?.failed).toBe(true);
  });
  test("a link changed elsewhere: the owner's trips are read again, and the new link's photos come", async () => {
    const oldUrl = 'https://p.example/share/oldoldoldoldoldoldoldold';
    const trip = (albumUrl: string) => ({ id: 1, userId: 5, companions: [], title: 'T', startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl, library: false, steps: [] });
    let server = oldUrl;
    const asked: (number | undefined)[] = [];
    const s = createAppStore({
      trips: async (userId) => { asked.push(userId); return [trip(server)]; },
      photos: async () => page(1, ['a'], { openUrl: src.url }),
    });
    await s.getState().loadTrips(5);
    server = src.url; // edited on another device
    const stale = { ...src, url: oldUrl, tripId: 1 };
    await s.getState().loadAlbum(stale);
    expect(asked).toEqual([5, 5]);
    expect(selectTrips(5)(s.getState())?.[0]?.albumUrl).toBe(src.url);
    expect(slot(s, stale)?.loading).toBe(false);
    // the panel now asks for the new link
    await s.getState().loadAlbum({ ...src, tripId: 1 });
    expect(slot(s, { ...src, tripId: 1 })?.album?.photos?.map((p) => p.id)).toEqual(['a']);
  });
  test('a link still answered for another one after the trips are read again ends failed, never loading forever', async () => {
    const oldUrl = 'https://p.example/share/oldoldoldoldoldoldoldold';
    const trip = { id: 1, userId: 5, companions: [], title: 'T', startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl: oldUrl, library: false, steps: [] };
    let reads = 0;
    const s = createAppStore({ trips: async () => { reads++; return [trip]; }, photos: async () => page(1, ['a'], { openUrl: src.url }) });
    await s.getState().loadTrips(5);
    const stale = { ...src, url: oldUrl, tripId: 1 };
    await s.getState().loadAlbum(stale);
    expect(reads).toBe(2);
    expect(slot(s, stale)).toMatchObject({ album: null, loading: false, failed: true });
  });
  test('an album read less than a minute ago is not read again', async () => {
    let t = 0;
    let calls = 0;
    const s = createAppStore({ photos: async () => { calls++; return page(1, ['a']); } }, { now: () => t });
    await s.getState().loadAlbum(src);
    t = 30_000;
    await s.getState().loadAlbum(src);
    expect(calls).toBe(1);
    t = 61_000;
    await s.getState().loadAlbum(src);
    expect(calls).toBe(2);
  });

  test('the first page is kept under the album, then the next one is added', async () => {
    const asked: string[] = [];
    const s = createAppStore({ photos: async (kind, id, n) => { asked.push(`${kind}/${id}?${n}`); return n === 1 ? page(1, ['a', 'b']) : page(2, ['c']); } });
    expect(slot(s)).toBeNull();
    await s.getState().loadAlbum(src);
    expect(slot(s)?.album?.photos?.map((p) => p.id)).toEqual(['a', 'b']);
    await s.getState().loadMorePhotos(src);
    expect(slot(s)?.album?.photos?.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    await s.getState().loadMorePhotos(src); // nothing more
    expect(asked).toEqual(['trips/1?1', 'trips/1?2']);
  });
  test('shown again, the kept photos stay while a fresh copy is read (no refetch of the same request twice)', async () => {
    let calls = 0;
    const next = deferred<PhotosResponse>();
    let t = 0;
    const s = createAppStore({ photos: (_k, _i, n) => (++calls === 1 ? Promise.resolve(page(n, ['a', 'b'])) : next.promise) }, { now: () => (t += 120_000) });
    await s.getState().loadAlbum(src);
    const again = s.getState().loadAlbum(src);
    void s.getState().loadAlbum(src);
    expect(slot(s)?.album?.photos?.map((p) => p.id)).toEqual(['a', 'b']);
    expect(slot(s)?.loading).toBe(true);
    next.resolve(page(1, ['a', 'b']));
    await again;
    expect(calls).toBe(2);
    expect(slot(s)?.loading).toBe(false);
  });
  test('a changed link is another album', async () => {
    const s = createAppStore({ photos: async () => page(1, ['a']) });
    await s.getState().loadAlbum(src);
    expect(slot(s, { ...src, url: 'https://p.example/s/other' })).toBeNull();
  });
  test('a failure to reach Globrr is flagged without a toast; one while loading more is said', async () => {
    let fail = false;
    const s = createAppStore({ photos: async (_k, _i, n) => { if (fail || n === 2) throw new Error('Could not connect.'); return page(1, ['a']); } });
    fail = true;
    await s.getState().loadAlbum(src);
    expect(slot(s)?.failed).toBe(true);
    expect(s.getState().error).toBeNull();
    fail = false;
    await s.getState().loadAlbum(src);
    expect(slot(s)?.failed).toBe(false);
    await s.getState().loadMorePhotos(src);
    expect(s.getState().error).toBe('Could not connect.');
    expect(slot(s)?.more).toBe(false);
  });
  test('signing out forgets the photos, and a late answer is dropped', async () => {
    const late = deferred<PhotosResponse>();
    const s = createAppStore({ photos: () => late.promise });
    const p = s.getState().loadAlbum(src);
    s.getState().clear();
    late.resolve(page(1, ['a']));
    await p;
    expect(slot(s)).toBeNull();
  });
});

describe('organizer', () => {
  type Org = import('./types.ts').Organizer;
  type Todo = import('./types.ts').Todo;
  const deferred = <T,>() => { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  const org = (over: Partial<Org> = {}): Org => ({ tripId: 1, currency: 'EUR', budgetPlanned: 100000, notePrivate: '', shared: false, bookings: [], expenses: [], todos: [], ...over });
  const todo = (id: number, done = false): Todo => ({ id, label: `T${id}`, done });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const shown = (s: ReturnType<typeof createAppStore>, tripId = 1) => selectOrganizer(tripId)(s.getState())?.organizer ?? null;
  const loaded = async (o: Org, deps: Parameters<typeof createAppStore>[0] = {}) => {
    const s = createAppStore({ organizer: async () => o, ...deps });
    await s.getState().loadOrganizer(1);
    return s;
  };

  test('loads a trip’s organizer, and keeps it shown while a fresh copy is read', async () => {
    let answer = deferred<Org>();
    let t = 0;
    const s = createAppStore({ organizer: () => answer.promise }, { now: () => t });
    expect(selectOrganizer(1)(s.getState())).toBeNull();
    const first = s.getState().loadOrganizer(1);
    expect(selectOrganizer(1)(s.getState())?.loading).toBe(true);
    answer.resolve(org({ notePrivate: 'one' }));
    await first;
    expect(shown(s)?.notePrivate).toBe('one');
    // read again only once the copy is no longer fresh
    let calls = 0;
    const counted = createAppStore({ organizer: async () => { calls++; return org(); } }, { now: () => t });
    await counted.getState().loadOrganizer(1);
    await counted.getState().loadOrganizer(1);
    expect(calls).toBe(1);
    t += 60_000;
    answer = deferred<Org>();
    const again = s.getState().loadOrganizer(1);
    expect(shown(s)?.notePrivate).toBe('one');
    answer.resolve(org({ notePrivate: 'two' }));
    await again;
    expect(shown(s)?.notePrivate).toBe('two');
  });
  test('a failure is flagged in the tab, without a toast', async () => {
    const s = createAppStore({ organizer: async () => { throw new Error('Not found.'); } });
    await s.getState().loadOrganizer(1);
    expect(selectOrganizer(1)(s.getState())?.failed).toBe(true);
    expect(s.getState().error).toBeNull();
  });
  test('an added expense shows at once, then keeps its key under the server’s id', async () => {
    const answer = deferred<import('./types.ts').Expense>();
    const s = await loaded(org(), { addExpense: () => answer.promise });
    const key = s.getState().addExpense(1, { label: 'Train', amount: 4500 })!;
    expect(key).toBeLessThan(0);
    expect(shown(s)?.expenses).toEqual([{ id: key, label: 'Train', amount: 4500, category: 'other', paid: false }]);
    answer.resolve({ id: 7, label: 'Train', amount: 4500, category: 'other', paid: false });
    await tick();
    expect(shown(s)?.expenses.map((e) => e.id)).toEqual([7]);
    expect(s.getState().organizerKey(7)).toBe(key);
  });
  test('an edit made before the item exists on the server is sent with its id, after it', async () => {
    const create = deferred<import('./types.ts').Expense>();
    const sent: [number, unknown][] = [];
    const s = await loaded(org(), {
      addExpense: () => create.promise,
      updateExpense: async (id, b) => { sent.push([id, b]); return { id, label: 'Train', amount: 4500, category: 'transport', paid: true, ...b }; },
    });
    const key = s.getState().addExpense(1, { label: 'Train', amount: 4500 })!;
    const paid = s.getState().updateExpense(1, key, { paid: true });
    expect(shown(s)?.expenses[0].paid).toBe(true);
    expect(sent).toEqual([]);
    create.resolve({ id: 7, label: 'Train', amount: 4500, category: 'transport', paid: false });
    expect(await paid).toBe(true);
    expect(sent).toEqual([[7, { paid: true }]]);
    expect(shown(s)?.expenses).toEqual([{ id: 7, label: 'Train', amount: 4500, category: 'transport', paid: true }]);
  });
  test('a failed creation takes the item back and says why; its later edits are dropped without a second toast', async () => {
    const sent: number[] = [];
    const s = await loaded(org(), { addTodo: async () => { throw new Error('The label must be 1 to 120 characters long.'); }, updateTodo: async (id) => { sent.push(id); return todo(id); } });
    const key = s.getState().addTodo(1, 'x')!;
    const done = s.getState().updateTodo(1, key, { done: true });
    expect(await done).toBe(false);
    expect(sent).toEqual([]);
    expect(shown(s)?.todos).toEqual([]);
    expect(s.getState().error).toBe('The label must be 1 to 120 characters long.');
  });
  test('a failed edit is taken back; newer edits stay', async () => {
    const s = await loaded(org({ expenses: [{ id: 1, label: 'A', amount: 100, category: 'food', paid: false }] }), {
      updateExpense: async (id, b) => { if ('amount' in b) throw new Error('No.'); return { id, label: 'A', amount: 100, category: 'food', paid: false, ...b }; },
    });
    const a = s.getState().updateExpense(1, 1, { amount: 999 });
    const b = s.getState().updateExpense(1, 1, { label: 'B' });
    expect(shown(s)?.expenses[0]).toMatchObject({ amount: 999, label: 'B' });
    expect(await a).toBe(false);
    await b;
    expect(shown(s)?.expenses[0]).toMatchObject({ amount: 100, label: 'B' });
    expect(s.getState().error).toBe('No.');
  });
  test('organizer edits wait for the trip’s own edits in flight', async () => {
    const order: string[] = [];
    const tripAnswer = deferred<import('./types.ts').Trip>();
    const tr = { id: 1, userId: 1, companions: [], title: 'T', startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl: null, library: false, steps: [] };
    const s = createAppStore({
      trips: async () => [tr], organizer: async () => org(),
      updateTrip: () => { order.push('trip'); return tripAnswer.promise; },
      updateOrganizer: async (_id, b) => { order.push('organizer'); return org(b); },
    });
    await s.getState().loadTrips();
    await s.getState().loadOrganizer(1);
    const t = s.getState().updateTrip(1, { title: 'U' });
    const o = s.getState().updateOrganizer(1, { budgetPlanned: 5 });
    await tick();
    expect(order).toEqual(['trip']);
    tripAnswer.resolve({ ...tr, title: 'U' });
    await Promise.all([t, o]);
    expect(order).toEqual(['trip', 'organizer']);
    expect(shown(s)?.budgetPlanned).toBe(5);
  });
  test('changing the currency keeps every number shown: amounts move to its decimals, at once and once answered', async () => {
    const answer = deferred<Org>();
    const s = await loaded(org({ expenses: [{ id: 1, label: 'A', amount: 4550, category: 'food', paid: false }] }), { updateOrganizer: () => answer.promise });
    const done = s.getState().updateOrganizer(1, { currency: 'JPY' });
    expect(shown(s)).toMatchObject({ currency: 'JPY', budgetPlanned: 1000 });   // 1 000,00 € → ¥1 000
    expect(shown(s)?.expenses[0].amount).toBe(46);                             // 45,50 € → ¥46
    answer.resolve(org({ currency: 'JPY', budgetPlanned: 1000, expenses: [{ id: 1, label: 'A', amount: 46, category: 'food', paid: false }] }));
    await done;
    expect(shown(s)).toMatchObject({ currency: 'JPY', budgetPlanned: 1000 });
    expect(shown(s)?.expenses[0].amount).toBe(46);
  });

  describe('deleting, with undo', () => {
    test('the item goes at once; the server is asked only when the undo time is over', async () => {
      vi.useFakeTimers();
      try {
        const deleted: number[] = [];
        const s = await loaded(org({ todos: [todo(1), todo(2)] }), { deleteTodo: async (id) => { deleted.push(id); } });
        s.getState().deleteOrganizerItem(1, 'todos', 1, 'Deleted.');
        expect(shown(s)?.todos.map((t) => t.id)).toEqual([2]);
        expect(s.getState().undo?.message).toBe('Deleted.');
        await vi.advanceTimersByTimeAsync(UNDO_MS - 10);
        expect(deleted).toEqual([]);
        await vi.advanceTimersByTimeAsync(20);
        expect(deleted).toEqual([1]);
        expect(s.getState().undo).toBeNull();
        expect(shown(s)?.todos.map((t) => t.id)).toEqual([2]);
      } finally { vi.useRealTimers(); }
    });
    test('undo puts it back in its place and asks nothing', async () => {
      vi.useFakeTimers();
      try {
        const deleted: number[] = [];
        const s = await loaded(org({ todos: [todo(1), todo(2), todo(3)] }), { deleteTodo: async (id) => { deleted.push(id); } });
        s.getState().deleteOrganizerItem(1, 'todos', 2, 'Deleted.');
        s.getState().undoDelete();
        expect(shown(s)?.todos.map((t) => t.id)).toEqual([1, 2, 3]);
        expect(s.getState().undo).toBeNull();
        await vi.advanceTimersByTimeAsync(UNDO_MS * 2);
        expect(deleted).toEqual([]);
      } finally { vi.useRealTimers(); }
    });
    test('a second delete sends the first at once; only the last can be taken back', async () => {
      const deleted: number[] = [];
      const s = await loaded(org({ todos: [todo(1), todo(2)] }), { deleteTodo: async (id) => { deleted.push(id); } });
      s.getState().deleteOrganizerItem(1, 'todos', 1, 'One.');
      s.getState().deleteOrganizerItem(1, 'todos', 2, 'Two.');
      await tick();
      expect(deleted).toEqual([1]);
      s.getState().undoDelete();
      expect(shown(s)?.todos.map((t) => t.id)).toEqual([2]);
      s.getState().flushDelete();
    });
    test('every delete gets a new toast key, so its countdown starts over', async () => {
      const s = await loaded(org({ todos: [todo(1), todo(2), todo(3)] }), { deleteTodo: async () => {} });
      s.getState().deleteOrganizerItem(1, 'todos', 1, 'One.');
      const first = s.getState().undo!.n;
      s.getState().deleteOrganizerItem(1, 'todos', 2, 'Two.');
      const second = s.getState().undo!.n;
      s.getState().undoDelete();
      s.getState().deleteOrganizerItem(1, 'todos', 3, 'Three.');
      expect(second).toBeGreaterThan(first);
      expect(s.getState().undo!.n).toBeGreaterThan(second);
      s.getState().flushDelete();
    });
    test('a failed delete brings the item back and says why', async () => {
      const s = await loaded(org({ bookings: [] , expenses: [{ id: 3, label: 'A', amount: 1, category: 'food', paid: false }] }), { deleteExpense: async () => { throw new Error('Could not connect.'); } });
      s.getState().deleteOrganizerItem(1, 'expenses', 3, 'Deleted.');
      s.getState().flushDelete();
      await tick();
      expect(shown(s)?.expenses.map((e) => e.id)).toEqual([3]);
      expect(s.getState().error).toBe('Could not connect.');
    });
    test('a reorder that changes nothing sends nothing', async () => {
      const sent: number[][] = [];
      const s = await loaded(org({ todos: [todo(1), todo(2)] }), { reorderTodos: async (_t, ids) => { sent.push(ids); return ids.map((id) => todo(id)); } });
      expect(await s.getState().reorderTodos(1, [1, 2])).toBe(true);
      expect(sent).toEqual([]);
    });
    test('reordering sends every todo, the one waiting to be deleted included', async () => {
      const sent: number[][] = [];
      const s = await loaded(org({ todos: [todo(1), todo(2), todo(3)] }), { reorderTodos: async (_t, ids) => { sent.push(ids); return ids.map((id) => todo(id)); }, deleteTodo: async () => {} });
      s.getState().deleteOrganizerItem(1, 'todos', 2, 'Deleted.');
      await s.getState().reorderTodos(1, [3, 1]);
      expect(sent).toEqual([[3, 1, 2]]);
      expect(shown(s)?.todos.map((t) => t.id)).toEqual([3, 1]);
      s.getState().flushDelete();
    });
  });

  test('deleting a step unhooks its bookings here too', async () => {
    const tr = { id: 1, userId: 1, companions: [], title: 'T', startDate: null, endDate: null, state: 'planned' as const, notePublic: '', albumUrl: null, library: false, steps: [{ id: 9, name: 'S', lat: 0, lng: 0, countryCode: null, arriveDate: null, leaveDate: null, note: '', albumUrl: null, transport: null, transportMinutes: null, route: null, favorite: false }] };
    const b = { id: 4, stepId: 9, type: 'lodging' as const, title: 'Hostel', url: null, startDate: null, endDate: null, price: null, paid: false, note: '' };
    const s = createAppStore({ trips: async () => [tr], organizer: async () => org({ bookings: [b] }), deleteStep: async () => ({ ...tr, steps: [] }) });
    await s.getState().loadTrips();
    await s.getState().loadOrganizer(1);
    await s.getState().deleteStep(1, 9);
    expect(shown(s)?.bookings[0].stepId).toBeNull();
  });
  test('signing out forgets every organizer and sends a delete waiting for its undo', async () => {
    const deleted: number[] = [];
    const late = deferred<Org>();
    const s = await loaded(org({ todos: [todo(1)] }), { deleteTodo: async (id) => { deleted.push(id); } });
    s.getState().deleteOrganizerItem(1, 'todos', 1, 'Deleted.');
    s.getState().clear();
    await tick();
    expect(deleted).toEqual([1]);
    expect(s.getState().organizers).toEqual({});
    expect(s.getState().undo).toBeNull();
    // and an answer that comes after is dropped
    const s2 = createAppStore({ organizer: () => late.promise });
    const p = s2.getState().loadOrganizer(1);
    s2.getState().clear();
    late.resolve(org());
    await p;
    expect(selectOrganizer(1)(s2.getState())).toBeNull();
  });
  test('nothing is edited before the organizer is loaded', () => {
    const s = createAppStore({ addTodo: async () => { throw new Error('should not be called'); } });
    expect(s.getState().addTodo(1, 'x')).toBeNull();
  });
});
