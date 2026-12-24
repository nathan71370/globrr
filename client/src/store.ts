import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { FeatureCollection } from 'geojson';
import { api, type AlbumKind, type BookingFields, type ExpenseFields, type OrganizerFields, type StepFields, type TripFields } from './api.ts';
import type { AcceptItem } from './import.ts';
import { appendPage, hasMore, refreshPage, type Album } from './photos.ts';
import { withCurrency } from '../../server/src/budget.ts';
import type { AppConfig, Booking, Expense, Me, MemberEntry, MemberSummary, Organizer, Step, Todo, Trip } from './types.ts';

/** Whose trips: `null` for the viewer's own, else a member's id. */
export type Owner = number | null;

/**
 * What the app has loaded, kept for the whole session (stale while revalidate): a screen shows what is
 * here at once and asks for a fresh copy behind it. Each owner's trips have their own slot, so one person's
 * trips can never show under another's name. Signing out (`clear`) forgets everything.
 */
export type AppState = {
  /** message to show the member, already written in their language */
  error: string | null;
  notify(message: string): void;
  clearError(): void;

  /** loaded trip lists by owner (see `selectTrips`); the viewer's own are the ones edited below */
  tripsBy: Record<string, Trip[]>;
  /** owners whose list could not be loaded and is not here */
  tripsFailedBy: Record<string, boolean>;
  /** The open trip is not kept here: the route (`#/trip/:id`) is the one source of truth. */
  loadTrips(userId?: number): Promise<void>;

  /** the members list; `null` until loaded */
  members: MemberEntry[] | null;
  /** the list could not be loaded and is not here */
  membersFailed: boolean;
  /** a fresh copy of the list is on its way (a member missing from the old list may be in it) */
  membersRefreshing: boolean;
  loadMembers(): Promise<void>;
  /** everyone in the app (names for the people marked on a trip, and who can be marked); `null` until loaded */
  people: MemberSummary[] | null;
  loadPeople(): Promise<void>;

  /** the tile server (`/api/config`): `undefined` until answered, `null` when it could not be read (asked again next time) */
  config: AppConfig | null | undefined;
  loadConfig(): Promise<void>;
  /** the bundled country outlines, the same for everyone; `null` until loaded */
  countries: FeatureCollection | null;
  loadCountries(): Promise<void>;

  /** album photos by album (see `selectAlbum`): kept for the session like the trips */
  albums: Record<string, AlbumSlot>;
  /** Reads the first page of an album (again: what is kept stays shown meanwhile). */
  loadAlbum(source: AlbumSource): Promise<void>;
  /** Reads the next page, if there is one. */
  loadMorePhotos(source: AlbumSource): Promise<void>;

  /**
   * The private organizer of the viewer's own trips, by trip id (see `selectOrganizer`), kept for the session like
   * the trips. Never asked for a trip one does not own (the server would answer 404 anyway).
   */
  organizers: Record<string, OrganizerSlot>;
  /** Reads a trip's organizer (again: what is kept stays shown meanwhile). */
  loadOrganizer(tripId: number): Promise<void>;
  /**
   * Organizer edits show at once and reach the server one after the other, after the trip's own edits in flight;
   * a failed one is taken back and said in a toast. Items are named by `organizerKey`: an item added here keeps
   * the same key once the server has given it its id.
   */
  updateOrganizer(tripId: number, patch: Partial<OrganizerFields>): Promise<boolean>;
  /** Adds an item at once; returns its key (null: the organizer is not loaded). */
  addBooking(tripId: number, b: Pick<BookingFields, 'title'> & Partial<BookingFields>): number | null;
  updateBooking(tripId: number, key: number, patch: Partial<BookingFields>): Promise<boolean>;
  addExpense(tripId: number, b: Pick<ExpenseFields, 'label' | 'amount'> & Partial<ExpenseFields>): number | null;
  updateExpense(tripId: number, key: number, patch: Partial<ExpenseFields>): Promise<boolean>;
  addTodo(tripId: number, label: string): number | null;
  updateTodo(tripId: number, key: number, patch: Partial<Omit<Todo, 'id'>>): Promise<boolean>;
  /** `keys`: the todos in their new order. */
  reorderTodos(tripId: number, keys: number[]): Promise<boolean>;
  /**
   * Deletes go away at once but reach the server only when their undo toast (`undo`) goes, after `UNDO_MS`, or
   * when another delete comes; `message` is the toast's text, already in the member's language.
   */
  deleteOrganizerItem(tripId: number, kind: OrganizerList, key: number, message: string): void;
  /** the delete that can still be taken back */
  undo: { message: string; n: number } | null;
  undoDelete(): void;
  /** Sends the delete waiting for its undo now (the page is closing). */
  /** sends a delete held for its undo now; resolves once it is answered */
  flushDelete(): Promise<unknown>;
  /** The key an item is shown under: the one it was added with here, else its id. */
  organizerKey(id: number): number;

  /** Forgets everything loaded (signing out). */
  clear(): void;

  /** edits sent and not answered yet */
  saving: number;
  /** how the latest answered edit went (`null`: none yet) */
  lastSave: 'ok' | 'failed' | null;
  /** steps of this trip sent and not added yet (to number a new one) */
  pendingSteps(tripId: number): number;
  /** Each action below replaces the trip with the one the server answers; on failure it says why and returns null / false. */
  createTrip(b: Pick<TripFields, 'title'> & Partial<TripFields>): Promise<Trip | null>;
  /** A trip made by `request` joins one's own list; `null` (and a toast) when it failed. */
  addTrip(request: () => Promise<Trip>): Promise<Trip | null>;
  /** Copies a member's itinerary into one's own trips, as a planned trip; `null` (and a toast) when it failed. */
  copyTrip(id: number): Promise<Trip | null>;
  /** Edits show at once; a failed one is taken back (newer edits stay). */
  updateTrip(id: number, patch: Partial<TripFields>): Promise<boolean>;
  deleteTrip(id: number): Promise<boolean>;
  /** Takes a trip one was marked on (someone else's) off one's own globe. */
  leaveTrip(id: number): Promise<boolean>;
  addStep(tripId: number, b: Pick<StepFields, 'name' | 'lat' | 'lng'> & Partial<StepFields>): Promise<Trip | null>;
  updateStep(tripId: number, stepId: number, patch: Partial<StepFields>): Promise<boolean>;
  deleteStep(tripId: number, stepId: number): Promise<boolean>;
  reorderSteps(tripId: number, ids: number[]): Promise<boolean>;
  /**
   * Creates the trips chosen on the Import screen, then reads the trips again (and `userId`'s list seen as a member,
   * when loaded); the number created, or null (said why).
   */
  importTrips(items: AcceptItem[], userId?: number): Promise<number | null>;
};

type Deps = Pick<typeof api, 'photos' | 'trips' | 'members' | 'people' | 'leaveTrip' | 'config' | 'countries' | 'createTrip' | 'copyTrip' | 'updateTrip' | 'deleteTrip' | 'addStep' | 'updateStep' | 'deleteStep' | 'reorderSteps' | 'acceptImport'
  | 'organizer' | 'updateOrganizer' | 'addBooking' | 'updateBooking' | 'deleteBooking' | 'addExpense' | 'updateExpense' | 'deleteExpense'
  | 'addTodo' | 'updateTodo' | 'deleteTodo' | 'reorderTodos'>;

/** `organizer`: what is shown (`null` until the first answer); `failed`: it could not be read and nothing is kept. */
export type OrganizerSlot = { organizer: Organizer | null; loading: boolean; failed: boolean };
export type OrganizerList = 'bookings' | 'expenses' | 'todos';
/** A trip's organizer, `null` before it is first asked for. */
export const selectOrganizer = (tripId: number) => (s: AppState): OrganizerSlot | null => s.organizers[tripId] ?? null;
/** How long a delete can be taken back (its toast stays this long). */
export const UNDO_MS = 6000;
/** An organizer read this recently is not read again. */
const ORGANIZER_FRESH_MS = 30_000;
/** An organizer request that must not be sent (its item was never created): dropped without a toast. */
class Skipped extends Error {}

/**
 * An album as the photo routes reach it: whose link (a trip's or a step's), and the link itself (`null`: no link,
 * the photos come from the owner's Immich library). `tripId`: the trip it belongs to, whose edits in flight (a link just changed) are waited for before reading.
 */
export type AlbumSource = { kind: AlbumKind; id: number; url: string | null; tripId?: number };
/**
 * `album`: what is shown (`null` until the first answer); `loading`: a first page is being read (a first
 * read, or a fresh copy behind the one shown); `failed`: Globrr itself could not be reached and nothing is kept;
 * `more`: the next page is being read.
 */
export type AlbumSlot = { album: Album | null; loading: boolean; failed: boolean; more: boolean; at: number };
/** Per link and per trip or step: a changed link is another album; the images are asked for under the same trip or step. */
const EMPTY_SLOT: AlbumSlot = { album: null, loading: false, failed: false, more: false, at: 0 };
/** An album read this recently is shown as is, not read again. */
const ALBUM_FRESH_MS = 60_000;
/** Answers for another link (the old one, read before an edit was saved) are dropped, and the album read again this many times. */
const ALBUM_RETRIES = 2;
const albumKey = (s: AlbumSource) => `${s.kind}/${s.id} ${s.url ?? 'library'}`;
/** An album's slot, `null` before it is first asked for. */
export const selectAlbum = (source: AlbumSource) => (s: AppState): AlbumSlot | null => s.albums[albumKey(source)] ?? null;

const ownerKey = (owner: Owner): string => (owner === null ? 'me' : `u${owner}`);
const MINE = ownerKey(null);
/** An owner's trips, `null` until loaded. */
export const selectTrips = (owner: Owner) => (s: AppState): Trip[] | null => s.tripsBy[ownerKey(owner)] ?? null;
/** Whether an owner's trips could not be loaded (and none are here to show). */
export const selectTripsFailed = (owner: Owner) => (s: AppState): boolean => !!s.tripsFailedBy[ownerKey(owner)];

/** The server's order: dated trips by start date, newest first, then undated ones, newest first. */
const sortTrips = (trips: Trip[]): Trip[] => [...trips].sort((a, b) => {
  if (!a.startDate !== !b.startDate) return a.startDate ? -1 : 1;
  if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate < b.startDate ? 1 : -1;
  return b.id - a.id;
});

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * The edits of one trip in flight. They reach the server one after the other, so each answer is the trip with
 * every earlier edit applied; what is shown is the last answer plus the edits still waiting (`pending`).
 */
type Queue = { base: Trip; pending: { apply(t: Trip): Trip }[]; inFlight: number; adding: number; tail: Promise<unknown> };

/** The same for a trip's organizer: `base` is the last answer, `pending` the edits shown and not answered yet. */
type OrgQueue = { base: Organizer; pending: OrgEntry[]; inFlight: number; tail: Promise<unknown> };
type OrgEntry = { apply(o: Organizer): Organizer };
type Item = { id: number };
const upsert = <T extends Item>(list: T[], item: T): T[] => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);

export function createAppStore(deps: Partial<Deps> = {}, opts: { now?: () => number } = {}): StoreApi<AppState> {
  const d: Deps = { ...api, ...deps };
  const now = opts.now ?? Date.now;
  const queues = new Map<number, Queue>();
  /** trips whose deletion is on its way: a list read meanwhile must not bring them back */
  const deleting = new Set<number>();
  /** requests on their way, so the same list is never asked twice at once */
  const inFlight = new Map<string, Promise<void>>();
  /**
   * Bumped when a change to the viewer's trips is sent and again when it is answered (and by `clear`): a list
   * read across either moment may predate the change, so it is read again.
   */
  let changes = 0;
  /** the same for the members list (their stats follow my trips) */
  let memberChanges = 0;
  /** bumped by `clear`: answers to requests sent before are dropped */
  let session = 0;
  const orgQueues = new Map<number, OrgQueue>();
  /** when each organizer was last read */
  const orgReadAt = new Map<number, number>();
  /** Bumped when an organizer edit is sent and answered: an organizer read across it is read again. */
  let orgChanges = 0;
  /** Items added here get a negative key until the server answers with their id; both name the same item after. */
  let nextKey = -1;
  const idOfKey = new Map<number, number>();
  const keyOfId = new Map<number, number>();
  const keyOf = (id: number) => keyOfId.get(id) ?? id;
  const idOf = (key: number) => idOfKey.get(key) ?? key;
  /** The id to send for an item: none yet means its creation failed, and the request is dropped. */
  const sendId = (key: number) => { const id = idOf(key); if (id < 0) throw new Skipped(); return id; };
  const isKey = (key: number) => (x: Item) => keyOf(x.id) === keyOf(key);
  /** the delete held for its undo toast */
  let held: { tripId: number; entry: OrgEntry; request(): Promise<void>; commit(o: Organizer): Organizer; timer: ReturnType<typeof setTimeout> } | null = null;

  return createStore<AppState>((set, get) => {
    const mine = () => get().tripsBy[MINE] as Trip[] | undefined;
    const setMine = (trips: Trip[]) => set((s) => ({ tripsBy: { ...s.tripsBy, [MINE]: trips } }));
    const put = (trip: Trip) => {
      const trips = mine();
      if (trips?.some((t) => t.id === trip.id)) setMine(sortTrips(trips.map((t) => (t.id === trip.id ? trip : t))));
    };
    /** A list read from the server, with what is still on its way kept as shown: edits in flight, deletions. */
    const reconcile = (trips: Trip[]): Trip[] => {
      const kept = trips.filter((t) => !deleting.has(t.id));
      if (!queues.size) return kept;
      return sortTrips(kept.map((t) => { const q = queues.get(t.id); return q ? q.pending.reduce((x, p) => p.apply(x), q.base) : t; }));
    };

    /** One request per key at a time; a second caller waits for the same answer. */
    const once = (key: string, run: () => Promise<void>): Promise<void> => {
      const running = inFlight.get(key);
      if (running) return running;
      const p = run().finally(() => { if (inFlight.get(key) === p) inFlight.delete(key); });
      inFlight.set(key, p);
      return p;
    };

    /**
     * A change to my trips was answered: lists read meanwhile are stale, and so are the members' stats. A members
     * request on its way reads again; otherwise the next visit to a members screen refreshes them anyway
     * (not one request per saved field).
     */
    const settled = (ok: boolean) => {
      changes++;
      if (ok) memberChanges++;
    };

    /** Sends `request` after the trip's earlier edits; `apply` (if any) shows the edit before the answer. */
    async function edit(tripId: number, apply: ((t: Trip) => Trip) | null, request: () => Promise<Trip>): Promise<Trip | null> {
      const current = mine()?.find((t) => t.id === tripId);
      if (!current) return null;
      changes++;
      let q = queues.get(tripId);
      if (!q) { q = { base: current, pending: [], inFlight: 0, adding: 0, tail: Promise.resolve() }; queues.set(tripId, q); }
      const entry = apply ? { apply } : null;
      if (entry) { q.pending.push(entry); put(entry.apply(current)); }
      q.inFlight++;
      set((s) => ({ saving: s.saving + 1 }));
      const run = q.tail.then(request);
      q.tail = run.catch(() => {});
      let answer: Trip | null = null;
      try {
        answer = await run;
        q.base = answer;
        set({ lastSave: 'ok' });
      } catch (err) {
        get().notify(messageOf(err));
        set({ lastSave: 'failed' });
      }
      settled(answer !== null);
      if (entry) q.pending.splice(q.pending.indexOf(entry), 1);
      put(q.pending.reduce((t, p) => p.apply(t), q.base));
      if (--q.inFlight === 0) queues.delete(tripId);
      set((s) => ({ saving: s.saving - 1 }));
      return answer;
    }
    const mapSteps = (fn: (steps: Step[]) => Step[]) => (t: Trip): Trip => ({ ...t, steps: fn(t.steps) });

    const patchAlbum = (key: string, patch: Partial<AlbumSlot>) => set((s) => ({
      albums: { ...s.albums, [key]: { ...(s.albums[key] ?? EMPTY_SLOT), ...patch } },
    }));

    /** Reads again the trips of whoever holds this album's trip or step (the loaded lists that have it). */
    async function reloadOwnerOf(source: AlbumSource): Promise<void> {
      const holds = (t: Trip) => (source.tripId !== undefined
        ? t.id === source.tripId
        : source.kind === 'trips' ? t.id === source.id : t.steps.some((x) => x.id === source.id));
      const owners = Object.entries(get().tripsBy).filter(([, trips]) => trips.some(holds))
        .map(([key]): Owner => (key === MINE ? null : Number(key.slice(1))));
      await Promise.all(owners.map((o) => once(`trips:${ownerKey(o)}`, () => fetchTrips(o))));
    }

    async function fetchTrips(owner: Owner): Promise<void> {
      const key = ownerKey(owner);
      const own = owner === null;
      const at = session;
      // Asked again after a failure: the screen shows it loading rather than failed.
      if (get().tripsFailedBy[key]) set((s) => ({ tripsFailedBy: { ...s.tripsFailedBy, [key]: false } }));
      for (;;) {
        const before = changes;
        let trips: Trip[];
        try {
          trips = await d.trips(owner ?? undefined);
        } catch (err) {
          if (at !== session) return;
          // A refresh that fails keeps the list shown; without one, the screen says so.
          if (get().tripsBy[key]) return;
          set((s) => ({ tripsFailedBy: { ...s.tripsFailedBy, [key]: true } }));
          get().notify(messageOf(err));
          return;
        }
        if (at !== session) return;
        // The viewer changed their trips while this was being read (a trip created, say): read again.
        if (own && before !== changes) continue;
        set((s) => ({ tripsBy: { ...s.tripsBy, [key]: own ? reconcile(trips) : trips }, tripsFailedBy: { ...s.tripsFailedBy, [key]: false } }));
        return;
      }
    }

    const patchOrg = (tripId: number, patch: Partial<OrganizerSlot>) => set((s) => ({
      organizers: { ...s.organizers, [tripId]: { ...(s.organizers[tripId] ?? { organizer: null, loading: false, failed: false }), ...patch } },
    }));
    const showOrg = (tripId: number) => {
      const q = orgQueues.get(tripId);
      if (q) patchOrg(tripId, { organizer: q.pending.reduce((o, p) => p.apply(o), q.base) });
    };
    /** Shows an edit at once (null: the organizer is not loaded, nothing to edit). */
    const stage = (tripId: number, apply: (o: Organizer) => Organizer): OrgEntry | null => {
      const q = orgQueues.get(tripId);
      if (!q) return null;
      const entry = { apply };
      q.pending.push(entry);
      showOrg(tripId);
      return entry;
    };
    const unstage = (tripId: number, entry: OrgEntry) => {
      const q = orgQueues.get(tripId);
      if (!q) return;
      const at = q.pending.indexOf(entry);
      if (at >= 0) q.pending.splice(at, 1);
      showOrg(tripId);
    };
    /**
     * Sends an organizer edit after the trip's earlier edits (organizer and trip alike). `commit` folds the answer
     * into the kept organizer; it must give the same result if the answer is already there (a read may have it).
     */
    async function sendOrg<T>(tripId: number, entry: OrgEntry | null, request: () => Promise<T>, commit: (o: Organizer, answer: T) => Organizer): Promise<boolean> {
      const q = orgQueues.get(tripId);
      if (!q) return false;
      const at = session;
      orgChanges++;
      q.inFlight++;
      const run = Promise.all([q.tail, queues.get(tripId)?.tail]).then(request);
      q.tail = run.catch(() => {});
      let ok = false;
      try {
        const answer = await run;
        if (at !== session) return false;
        q.base = commit(q.base, answer);
        ok = true;
      } catch (err) {
        if (at !== session) return false;
        if (!(err instanceof Skipped)) get().notify(messageOf(err));
      }
      orgChanges++;
      q.inFlight--;
      if (entry) { const i = q.pending.indexOf(entry); if (i >= 0) q.pending.splice(i, 1); }
      showOrg(tripId);
      return ok;
    }
    /** An item added at once under a new key; the key names it for good once the server gives its id. */
    function addItem<L extends OrganizerList, T extends Item>(tripId: number, list: L, draft: Omit<T, 'id'>, request: () => Promise<T>): number | null {
      const key = nextKey--;
      const entry = stage(tripId, (o) => ({ ...o, [list]: [...(o[list] as unknown as T[]), { ...draft, id: key }] }));
      if (!entry) return null;
      void sendOrg(tripId, entry, () => request().then((item) => { idOfKey.set(key, item.id); keyOfId.set(item.id, key); return item; }),
        (o, item) => ({ ...o, [list]: upsert(o[list] as unknown as T[], item) }));
      return key;
    }
    function updateItem<L extends OrganizerList, T extends Item>(tripId: number, list: L, key: number, patch: Partial<T>, request: (id: number) => Promise<T>): Promise<boolean> {
      const entry = stage(tripId, (o) => ({ ...o, [list]: (o[list] as unknown as T[]).map((x) => (isKey(key)(x) ? { ...x, ...patch } : x)) }));
      if (!entry) return Promise.resolve(false);
      return sendOrg(tripId, entry, () => request(sendId(key)), (o, item) => ({ ...o, [list]: upsert(o[list] as unknown as T[], item) }));
    }
    let undoCount = 0;
    /** The held delete goes to the server now. */
    const release = (): Promise<unknown> => {
      const h = held;
      if (!h) return Promise.resolve();
      held = null;
      clearTimeout(h.timer);
      set({ undo: null });
      return sendOrg(h.tripId, h.entry, h.request, h.commit);
    };

    return {
      error: null,
      notify: (message) => set({ error: message }),
      clearError: () => set({ error: null }),

      tripsBy: {},
      tripsFailedBy: {},
      loadTrips: (userId) => once(`trips:${ownerKey(userId ?? null)}`, () => fetchTrips(userId ?? null)),

      members: null,
      membersFailed: false,
      membersRefreshing: false,
      loadMembers: () => once('members', async () => {
        const at = session;
        // asked again: loading, not failed
        set({ membersRefreshing: true, ...(get().membersFailed ? { membersFailed: false } : {}) });
        try {
          for (;;) {
            const before = memberChanges;
            const members = await d.members();
            if (at !== session) return;
            if (before !== memberChanges) continue; // my trips changed meanwhile: these stats are old
            set({ members, membersFailed: false });
            return;
          }
        } catch {
          if (at === session && !get().members) set({ membersFailed: true });
        } finally {
          if (at === session) set({ membersRefreshing: false });
        }
      }),

      people: null,
      loadPeople: () => once('people', async () => {
        const at = session;
        const people = await d.people().catch(() => null);
        if (at === session && people) set({ people });
      }),

      config: undefined,
      async loadConfig() {
        if (get().config) return;
        return once('config', async () => {
          const at = session;
          const config = await d.config().catch(() => null);
          if (at === session) set({ config: config && { tilesUrl: config.tilesUrl, glyphsUrl: config.glyphsUrl } });
        });
      },
      countries: null,
      async loadCountries() {
        if (get().countries) return;
        return once('countries', async () => {
          const at = session;
          // The globe still works without the outlines; the next request tries again.
          const countries = await d.countries().catch(() => null);
          if (at === session && countries) set({ countries });
        });
      },

      albums: {},
      loadAlbum: (source) => once(`album:${albumKey(source)}`, async () => {
        const at = session;
        const key = albumKey(source);
        const kept = get().albums[key];
        if (kept?.album && now() - kept.at < ALBUM_FRESH_MS) return;
        patchAlbum(key, { loading: true, failed: false });
        try {
          for (let tries = 0; tries <= ALBUM_RETRIES; tries++) {
            // A link just edited: the server knows it only once the trip's edits sent before are saved.
            if (source.tripId !== undefined) await queues.get(source.tripId)?.tail;
            const r = await d.photos(source.kind, source.id, 1);
            if (at !== session) return;
            if (r.openUrl !== source.url) continue;
            patchAlbum(key, { album: refreshPage(get().albums[key]?.album ?? null, r), failed: false, at: now() });
            return;
          }
          // Still another link: this copy of the trip is older than the server's (edited elsewhere). Its owner's
          // trips are read again, so the new link becomes the source and is read; this one ends with "try again".
          await reloadOwnerOf(source);
          if (at === session && !get().albums[key]?.album) patchAlbum(key, { failed: true });
        } catch {
          // Said in the photos section itself (the trip around it is fine): no toast.
          if (at === session) patchAlbum(key, { failed: !get().albums[key]?.album });
        } finally {
          if (at === session) patchAlbum(key, { loading: false });
        }
      }),
      loadMorePhotos: (source) => once(`albumMore:${albumKey(source)}`, async () => {
        const at = session;
        const key = albumKey(source);
        const kept = get().albums[key]?.album;
        if (!kept || !hasMore(kept)) return;
        patchAlbum(key, { more: true });
        try {
          const r = await d.photos(source.kind, source.id, kept.loaded + 1);
          if (at !== session) return;
          const shown = get().albums[key]?.album;
          if (r.openUrl !== source.url) await reloadOwnerOf(source); // the link changed elsewhere (see loadAlbum)
          else if (shown) patchAlbum(key, { album: appendPage(shown, r) });
        } catch (err) {
          if (at === session) get().notify(messageOf(err));
        } finally {
          if (at === session) patchAlbum(key, { more: false });
        }
      }),

      organizers: {},
      loadOrganizer: (tripId) => once(`organizer:${tripId}`, async () => {
        const at = session;
        // Only the owner changes it, from here: a copy read this recently is shown as is (tabs switched back and forth).
        if (get().organizers[tripId]?.organizer && now() - (orgReadAt.get(tripId) ?? 0) < ORGANIZER_FRESH_MS) return;
        patchOrg(tripId, { loading: true, failed: false });
        try {
          for (let tries = 0; ; tries++) {
            // Edits on their way first: a read across them would be older than what is shown.
            await orgQueues.get(tripId)?.tail;
            const before = orgChanges;
            const organizer = await d.organizer(tripId);
            if (at !== session) return;
            if (before !== orgChanges && tries < 2) continue;
            const q = orgQueues.get(tripId);
            orgReadAt.set(tripId, now());
            if (q) q.base = organizer;
            else orgQueues.set(tripId, { base: organizer, pending: [], inFlight: 0, tail: Promise.resolve() });
            showOrg(tripId);
            return;
          }
        } catch {
          // Said in the tab itself, with a way to try again: no toast.
          if (at === session) patchOrg(tripId, { failed: !get().organizers[tripId]?.organizer });
        } finally {
          if (at === session) patchOrg(tripId, { loading: false });
        }
      }),
      updateOrganizer(tripId, patch) {
        // A new currency keeps the numbers shown: amounts move to its decimals, as the server does.
        const entry = stage(tripId, (o) => ({ ...(patch.currency ? withCurrency(o, patch.currency) : o), ...patch }));
        if (!entry) return Promise.resolve(false);
        return sendOrg(tripId, entry, () => d.updateOrganizer(tripId, patch),
          (o, a) => ({ ...withCurrency(o, a.currency), budgetPlanned: a.budgetPlanned, notePrivate: a.notePrivate, shared: a.shared }));
      },
      addBooking: (tripId, b) => addItem<'bookings', Booking>(tripId, 'bookings',
        { stepId: null, type: 'other', url: null, startDate: null, endDate: null, price: null, paid: false, note: '', ...b }, () => d.addBooking(tripId, b)),
      updateBooking: (tripId, key, patch) => updateItem<'bookings', Booking>(tripId, 'bookings', key, patch, (id) => d.updateBooking(id, patch)),
      addExpense: (tripId, b) => addItem<'expenses', Expense>(tripId, 'expenses', { category: 'other', paid: false, ...b }, () => d.addExpense(tripId, b)),
      updateExpense: (tripId, key, patch) => updateItem<'expenses', Expense>(tripId, 'expenses', key, patch, (id) => d.updateExpense(id, patch)),
      addTodo: (tripId, label) => addItem<'todos', Todo>(tripId, 'todos', { label, done: false }, () => d.addTodo(tripId, label)),
      updateTodo: (tripId, key, patch) => updateItem<'todos', Todo>(tripId, 'todos', key, patch, (id) => d.updateTodo(id, patch)),
      reorderTodos(tripId, keys) {
        const rank = (x: Item) => { const i = keys.indexOf(keyOf(x.id)); return i < 0 ? keys.length : i; };
        const sorted = (todos: Todo[]) => [...todos].sort((a, b) => rank(a) - rank(b));
        const shown = selectOrganizer(tripId)(get())?.organizer?.todos;
        if (shown && sorted(shown).every((x, i) => x === shown[i])) return Promise.resolve(true);
        const entry = stage(tripId, (o) => ({ ...o, todos: sorted(o.todos) }));
        if (!entry) return Promise.resolve(false);
        // The server wants every todo of the trip, so those shown as deleted (held for undo) keep their place.
        return sendOrg(tripId, entry, () => d.reorderTodos(tripId, sorted(orgQueues.get(tripId)!.base.todos).map((x) => sendId(keyOf(x.id)))),
          (o, todos) => ({ ...o, todos }));
      },
      deleteOrganizerItem(tripId, kind, key, message) {
        release();
        const drop = (o: Organizer): Organizer => ({ ...o, [kind]: (o[kind] as Item[]).filter((x) => !isKey(key)(x)) });
        const entry = stage(tripId, drop);
        if (!entry) return;
        const send = { bookings: d.deleteBooking, expenses: d.deleteExpense, todos: d.deleteTodo }[kind];
        held = { tripId, entry, request: () => send(sendId(key)), commit: drop, timer: setTimeout(release, UNDO_MS) };
        // a new key every time: the toast's countdown starts over
        set({ undo: { message, n: ++undoCount } });
      },
      undo: null,
      undoDelete() {
        const h = held;
        if (!h) return;
        held = null;
        clearTimeout(h.timer);
        unstage(h.tripId, h.entry);
        set({ undo: null });
      },
      flushDelete: release,
      organizerKey: keyOf,

      clear() {
        // A delete held for its undo is sent now: the member saw it go.
        const h = held;
        held = null;
        if (h) { clearTimeout(h.timer); void Promise.resolve().then(h.request).catch(() => {}); }
        session++;
        changes++;
        inFlight.clear();
        orgQueues.clear();
        orgReadAt.clear();
        set({ albums: {}, tripsBy: {}, tripsFailedBy: {}, members: null, membersFailed: false, membersRefreshing: false, people: null, config: undefined, error: null, organizers: {}, undo: null });
      },

      saving: 0,
      lastSave: null,
      pendingSteps: (tripId) => queues.get(tripId)?.adding ?? 0,
      createTrip(b) { return get().addTrip(() => d.createTrip(b)); },
      copyTrip(id) { return get().addTrip(() => d.copyTrip(id)); },
      async addTrip(request) {
        try {
          const trip = await request();
          settled(true);
          const trips = mine();
          if (trips) setMine(sortTrips([...trips, trip]));
          else {
            // The list is not there (still loading, or failed): show the new trip alone for now
            // and load the real list, so the editor finds the trip it is asked to open.
            setMine([trip]);
            void get().loadTrips();
          }
          return trip;
        } catch (err) {
          get().notify(messageOf(err));
          return null;
        }
      },
      updateTrip: async (id, patch) => !!(await edit(id, (t) => ({ ...t, ...patch }), () => d.updateTrip(id, patch))),
      // The trip leaves the list at once (so edits made from now on are dropped), and the server is asked
      // only once the edits already sent have been answered; a failure brings it back.
      async deleteTrip(id) {
        const at = mine()?.findIndex((t) => t.id === id) ?? -1;
        const trip = at < 0 ? null : mine()![at];
        if (!trip) return false;
        changes++;
        deleting.add(id);
        setMine(mine()!.filter((t) => t.id !== id));
        let ok = false;
        try {
          await queues.get(id)?.tail;
          await d.deleteTrip(id);
          ok = true;
          // its organizer went with it on the server
          orgQueues.delete(id);
          if (held?.tripId === id) { clearTimeout(held.timer); held = null; set({ undo: null }); }
          set((s) => { const { [id]: _gone, ...organizers } = s.organizers; return { organizers }; });
          return true;
        } catch (err) {
          const back = queues.get(id)?.base ?? trip;
          const trips = mine();
          if (trips) setMine([...trips.slice(0, at), back, ...trips.slice(at)]);
          get().notify(messageOf(err));
          return false;
        } finally {
          deleting.delete(id);
          settled(ok);
        }
      },
      async leaveTrip(id) {
        const trips = mine();
        if (!trips?.some((t) => t.id === id)) return false;
        changes++;
        deleting.add(id);
        setMine(trips.filter((t) => t.id !== id));
        let ok = false;
        try {
          await d.leaveTrip(id);
          ok = true;
          return true;
        } catch (err) {
          get().notify(messageOf(err));
          void get().loadTrips();
          return false;
        } finally {
          deleting.delete(id);
          settled(ok);
        }
      },
      async addStep(tripId, b) {
        const result = edit(tripId, null, () => d.addStep(tripId, b));
        const q = queues.get(tripId); // set by `edit` unless the trip is unknown
        if (q) q.adding++;
        try { return await result; } finally { if (q) q.adding--; }
      },
      updateStep: async (tripId, stepId, patch) =>
        !!(await edit(tripId, mapSteps((steps) => steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s))), () => d.updateStep(stepId, patch))),
      async deleteStep(tripId, stepId) {
        const ok = !!(await edit(tripId, mapSteps((steps) => steps.filter((s) => s.id !== stepId)), () => d.deleteStep(stepId)));
        // The server has unhooked the step's bookings from it: so does the organizer kept here.
        const q = orgQueues.get(tripId);
        if (ok && q) {
          q.base = { ...q.base, bookings: q.base.bookings.map((b) => (b.stepId === stepId ? { ...b, stepId: null } : b)) };
          showOrg(tripId);
        }
        return ok;
      },
      reorderSteps: async (tripId, ids) => !!(await edit(
        tripId,
        mapSteps((steps) => [...steps].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))),
        () => d.reorderSteps(tripId, ids),
      )),
      async importTrips(items, userId) {
        // A list read across the import may predate it: `changes` makes it read again (see fetchTrips).
        changes++;
        let created: number | null = null;
        try {
          created = await d.acceptImport(items);
        } catch (err) {
          get().notify(messageOf(err));
        }
        settled(created !== null);
        if (created !== null) {
          // my own trips, and the same list seen from my profile if it was opened
          const asMember = userId !== undefined && get().tripsBy[ownerKey(userId)] ? get().loadTrips(userId) : null;
          await Promise.all([get().loadTrips(), asMember]);
        }
        return created;
      },
    };
  });
}

export const appStore = createAppStore();
export const useApp = <T,>(selector: (s: AppState) => T): T => useStore(appStore, selector);

export const MeContext = createContext<Me | null>(null);
export const useMe = (): Me => useContext(MeContext)!;
