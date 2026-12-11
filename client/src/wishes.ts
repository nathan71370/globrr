// The wishlist side of the app: my wishes (edited here, shown at once, sent one after the other per country),
// other members' wishes (read-only), and the country list with where to look at each country.
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api } from './api.ts';
import { appStore } from './store.ts';
import type { CountryInfo, Wish } from './types.ts';

export type WishState = {
  /** the bundled countries with their point and box; `null` until loaded */
  countries: CountryInfo[] | null;
  /** the list could not be read (asked again by `loadCountryList`) */
  countriesFailed: boolean;
  loadCountryList(): Promise<void>;
  /** my wishes in the order added; `null` until loaded */
  mine: Wish[] | null;
  /** my list could not be read and nothing is here */
  mineFailed: boolean;
  loadMine(): Promise<void>;
  /** other members' wishes by member id, read-only */
  of: Record<number, Wish[]>;
  loadOf(userId: number): Promise<void>;
  /** Adds or removes a country at once; a failure is said and the server's list is read again. */
  setWished(code: string, on: boolean): void;
  setNote(code: string, note: string): void;
  /** Forgets everything (signing out). */
  clear(): void;
};

type Deps = { wishlist(): Promise<Wish[]>; userWishlist(id: number): Promise<Wish[]>; putWish(code: string, note?: string): Promise<Wish>; deleteWish(code: string): Promise<void>; countryList(): Promise<CountryInfo[]>; notify(message: string): void };

/** The codes of a list of wishes (empty when not loaded). */
export const wishedCodes = (wishes: Wish[] | null | undefined): string[] => (wishes ?? []).map((w) => w.code);

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createWishStore(deps: Partial<Deps> = {}): StoreApi<WishState> {
  const d: Deps = {
    wishlist: api.wishlist, userWishlist: api.userWishlist, putWish: api.putWish, deleteWish: api.deleteWish, countryList: api.countryList,
    notify: (message) => appStore.getState().notify(message),
    ...deps,
  };
  /** per country, the tail of its requests: they reach the server in the order made */
  const tails = new Map<string, Promise<unknown>>();
  /** changes shown and not answered yet, by country, applied over any list read meanwhile */
  const pending = new Map<string, { on: boolean; note?: string }>();
  /** bumped on every write sent and answered: a list read across one is read again */
  let writes = 0;
  let session = 0;
  const once = new Map<string, Promise<void>>();
  const single = (key: string, run: () => Promise<void>) => {
    const p = once.get(key) ?? run().finally(() => once.delete(key));
    once.set(key, p);
    return p;
  };

  return createStore<WishState>((set, get) => {
    /** A list from the server with the changes still on their way laid over it. */
    const overlay = (list: Wish[]): Wish[] => {
      let out = list;
      for (const [code, p] of pending) {
        const had = out.find((w) => w.code === code);
        if (!p.on) out = out.filter((w) => w.code !== code);
        else if (!had) out = [...out, { code, note: p.note ?? '', createdAt: Date.now() }];
        else if (p.note !== undefined) out = out.map((w) => (w.code === code ? { ...w, note: p.note! } : w));
      }
      return out;
    };
    const show = (fn: (list: Wish[]) => Wish[]) => set((s) => ({ mine: fn(s.mine ?? []) }));

    function send(code: string, change: { on: boolean; note?: string }, request: () => Promise<Wish | void>) {
      const at = session;
      const prev = pending.get(code);
      // a note typed on a wish being added stays with it
      pending.set(code, change.on && prev?.on && change.note === undefined ? { ...change, note: prev.note } : change);
      const mark = pending.get(code);
      writes++;
      const run = (tails.get(code) ?? Promise.resolve()).then(request);
      const tail = run.then((answer) => {
        if (at !== session) return;
        writes++;
        if (pending.get(code) === mark) pending.delete(code);
        if (answer && !pending.has(code)) show((l) => (l.some((w) => w.code === code) ? l.map((w) => (w.code === code ? answer : w)) : l));
      }, (err) => {
        if (at !== session) return;
        writes++;
        if (pending.get(code) === mark) pending.delete(code);
        d.notify(messageOf(err));
        void get().loadMine();
      });
      tails.set(code, tail);
      void tail.finally(() => { if (tails.get(code) === tail) tails.delete(code); });
    }

    return {
      countries: null,
      countriesFailed: false,
      loadCountryList: () => (get().countries ? Promise.resolve() : single('countries', async () => {
        const at = session;
        if (get().countriesFailed) set({ countriesFailed: false });
        try {
          const list = await d.countryList();
          if (at === session) set({ countries: list });
        } catch {
          if (at === session) set({ countriesFailed: true });
        }
      })),

      mine: null,
      mineFailed: false,
      loadMine: () => single('mine', async () => {
        const at = session;
        if (get().mineFailed) set({ mineFailed: false });
        try {
          for (;;) {
            await Promise.all([...tails.values()]);
            const before = writes;
            const list = await d.wishlist();
            if (at !== session) return;
            if (before !== writes || tails.size) continue;
            set({ mine: overlay(list), mineFailed: false });
            return;
          }
        } catch {
          if (at === session && !get().mine) set({ mineFailed: true });
        }
      }),

      of: {},
      loadOf: (userId) => single(`of:${userId}`, async () => {
        const at = session;
        try {
          const list = await d.userWishlist(userId);
          if (at === session) set((s) => ({ of: { ...s.of, [userId]: list } }));
        } catch { /* the profile simply shows no wishes */ }
      }),

      setWished(code, on) {
        const has = (get().mine ?? []).some((w) => w.code === code);
        if (on === has && !pending.has(code)) return;
        if (on) show((l) => (l.some((w) => w.code === code) ? l : [...l, { code, note: '', createdAt: Date.now() }]));
        else show((l) => l.filter((w) => w.code !== code));
        send(code, { on }, on ? () => d.putWish(code) : () => d.deleteWish(code));
      },
      setNote(code, note) {
        show((l) => l.map((w) => (w.code === code ? { ...w, note } : w)));
        send(code, { on: true, note }, () => d.putWish(code, note));
      },

      clear() {
        session++;
        tails.clear();
        pending.clear();
        once.clear();
        set({ mine: null, mineFailed: false, of: {} });
      },
    };
  });
}

export const wishStore = createWishStore();
export const useWishes = <T,>(selector: (s: WishState) => T): T => useStore(wishStore, selector);
