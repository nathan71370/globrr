import { describe, expect, test, vi } from 'vitest';
import { createWishStore, wishedCodes } from './wishes.ts';
import type { Wish } from './types.ts';

const wish = (code: string, note = '', createdAt = 1): Wish => ({ code, note, createdAt });
const deferred = <T,>() => {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('my wishlist', () => {
  test('loads, then a tick shows at once and the server’s answer replaces it', async () => {
    const put = deferred<Wish>();
    const s = createWishStore({ wishlist: async () => [wish('JP')], putWish: () => put.promise, notify: vi.fn() });
    await s.getState().loadMine();
    expect(wishedCodes(s.getState().mine)).toEqual(['JP']);
    s.getState().setWished('PE', true);
    expect(wishedCodes(s.getState().mine)).toEqual(['JP', 'PE']);
    put.resolve(wish('PE', '', 99));
    await flush();
    expect(s.getState().mine!.find((w) => w.code === 'PE')!.createdAt).toBe(99);
  });

  test('untick removes at once; a failure is said and the server’s list comes back', async () => {
    const notify = vi.fn();
    let server = [wish('JP'), wish('PE')];
    const s = createWishStore({ wishlist: async () => server, deleteWish: async () => { throw new Error('offline'); }, notify });
    await s.getState().loadMine();
    s.getState().setWished('PE', false);
    expect(wishedCodes(s.getState().mine)).toEqual(['JP']);
    await flush(); await flush();
    expect(notify).toHaveBeenCalledWith('offline');
    expect(wishedCodes(s.getState().mine)).toEqual(['JP', 'PE']);
    server = [wish('JP')];
  });

  test('quick ticks on one country reach the server in order', async () => {
    const calls: string[] = [];
    const s = createWishStore({
      wishlist: async () => [],
      putWish: async (code) => { calls.push(`put ${code}`); await flush(); return wish(code); },
      deleteWish: async (code) => { calls.push(`delete ${code}`); await flush(); },
      notify: vi.fn(),
    });
    await s.getState().loadMine();
    s.getState().setWished('IS', true);
    s.getState().setWished('IS', false);
    s.getState().setWished('IS', true);
    expect(wishedCodes(s.getState().mine)).toEqual(['IS']);
    for (let i = 0; i < 10; i++) await flush();
    expect(calls).toEqual(['put IS', 'delete IS', 'put IS']);
    expect(wishedCodes(s.getState().mine)).toEqual(['IS']);
  });

  test('a note shows at once and is sent with the wish', async () => {
    const putWish = vi.fn(async (code: string, note?: string) => wish(code, note ?? ''));
    const s = createWishStore({ wishlist: async () => [wish('JP')], putWish, notify: vi.fn() });
    await s.getState().loadMine();
    s.getState().setNote('JP', 'spring');
    expect(s.getState().mine![0].note).toBe('spring');
    await flush();
    expect(putWish).toHaveBeenCalledWith('JP', 'spring');
  });

  test('a list read while a tick is on its way does not undo the tick', async () => {
    const put = deferred<Wish>();
    let reads = 0;
    const s = createWishStore({ wishlist: async () => (reads++ === 0 ? [] : [wish('PE')]), putWish: () => put.promise, notify: vi.fn() });
    await s.getState().loadMine();
    s.getState().setWished('PE', true);
    const reading = s.getState().loadMine();
    put.resolve(wish('PE'));
    await reading;
    expect(wishedCodes(s.getState().mine)).toEqual(['PE']);
  });

  test('ticks before the list has loaded are kept', async () => {
    const list = deferred<Wish[]>();
    const s = createWishStore({ wishlist: () => list.promise, putWish: async (c) => wish(c), notify: vi.fn() });
    const loading = s.getState().loadMine();
    s.getState().setWished('NO', true);
    list.resolve([wish('NO')]);
    await loading;
    expect(wishedCodes(s.getState().mine)).toEqual(['NO']);
  });
});

describe('others’ wishlists and the country list', () => {
  test('each member has their own slot', async () => {
    const userWishlist = vi.fn(async (id: number) => (id === 2 ? [wish('AR')] : []));
    const s = createWishStore({ userWishlist, notify: vi.fn() });
    await s.getState().loadOf(2);
    await s.getState().loadOf(3);
    expect(wishedCodes(s.getState().of[2])).toEqual(['AR']);
    expect(s.getState().of[3]).toEqual([]);
  });
  test('the country list is read once', async () => {
    const countryList = vi.fn(async () => [{ code: 'FR', nameFr: 'France', nameEn: 'France', sovereign: true, continent: 'Europe', point: [2, 46] as [number, number], box: [[-4, 42], [8, 51]] as [[number, number], [number, number]] }]);
    const s = createWishStore({ countryList, notify: vi.fn() });
    await Promise.all([s.getState().loadCountryList(), s.getState().loadCountryList()]);
    await s.getState().loadCountryList();
    expect(countryList).toHaveBeenCalledTimes(1);
    expect(s.getState().countries).toHaveLength(1);
  });
  test('wishedCodes of nothing is empty', () => {
    expect(wishedCodes(null)).toEqual([]);
    expect(wishedCodes(undefined)).toEqual([]);
  });
});
