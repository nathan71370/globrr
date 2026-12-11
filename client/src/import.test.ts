import { describe, expect, test } from 'vitest';
import {
  acceptPayload, entriesFrom, firstToShow, globeTrips, homeTrips, immichOrigin, mergeWithNext, mergedTitle, pollDelay, reconcile, rename,
  routeLine, scanShare, split, tickAll, toggle, viewOf, type Entry,
} from './import.ts';
import type { ImportProposal, ImportStep } from './types.ts';

const step = (name: string, country: string | null, arrive: string, leave = arrive, lat = 35, lng = 139): ImportStep =>
  ({ name, country, lat, lng, arrive, leave, photos: 5 });
const prop = (id: string, start: string, end: string, extra: Partial<ImportProposal> = {}): ImportProposal => ({
  id, title: `T${id}`, start, end, photos: 20, days: 3, minor: false, overlaps: false, steps: [step(`S${id}`, 'JP', start, end)], ...extra,
});

// newest first, as the server sends them
const P = [
  prop('1-4', '2025-09-10', '2025-09-12'),
  prop('1-3', '2025-06-01', '2025-06-03', { minor: true, photos: 4, days: 1 }),
  prop('1-2', '2025-05-20', '2025-05-27', { steps: [step('Lisbon', 'PT', '2025-05-20', '2025-05-23'), step('Porto', 'PT', '2025-05-24', '2025-05-27')] }),
  prop('1-1', '2024-12-01', '2024-12-05', { overlaps: true }),
];
const byId = new Map(P.map((p) => [p.id, p]));
const keys = (e: Entry[]) => e.map((x) => x.ids.join('+'));

describe('selection defaults', () => {
  test('one entry per proposal, in the server order; short outings and overlaps start unchecked', () => {
    const e = entriesFrom(P);
    expect(keys(e)).toEqual(['1-4', '1-3', '1-2', '1-1']);
    expect(e.map((x) => x.checked)).toEqual([true, false, true, false]);
    expect(e.every((x) => x.title === null && x.parts === null)).toBe(true);
  });
  test('toggle flips one entry, or sets it', () => {
    const e = entriesFrom(P);
    expect(toggle(e, e[0].key)[0].checked).toBe(false);
    expect(toggle(e, e[1].key, true)[1].checked).toBe(true);
    expect(toggle(e, 'nope')).toBe(e);
  });
});

describe('merge with next', () => {
  test('joins an entry with the one below it (the older trip), ids in time order', () => {
    const e = mergeWithNext(entriesFrom(P), 1);
    expect(keys(e)).toEqual(['1-4', '1-2+1-3', '1-1']);
    expect(e[1].checked).toBe(true);
    expect(e[1].parts?.map((p) => p.key)).toEqual(['1-3', '1-2']);
  });
  test('only adjacent entries: the last one has nothing below it', () => {
    const e = entriesFrom(P);
    expect(mergeWithNext(e, 3)).toBe(e);
    expect(mergeWithNext(e, -1)).toBe(e);
  });
  test('the merged row is checked when either row was', () => {
    const e = toggle(entriesFrom(P), '1-2', false);
    expect(mergeWithNext(e, 2)[2].checked).toBe(false);
    expect(mergeWithNext(entriesFrom(P), 2)[2].checked).toBe(true);
  });
  test('merges again: three trips in one, still in time order', () => {
    const e = mergeWithNext(mergeWithNext(entriesFrom(P), 1), 0);
    expect(keys(e)).toEqual(['1-2+1-3+1-4', '1-1']);
  });
  test('a title edit is kept across a merge (the upper one first), and a split gives each part its own back', () => {
    let e = rename(entriesFrom(P), '1-2', 'Portugal with Bob');
    e = mergeWithNext(e, 1);
    expect(e[1].title).toBe('Portugal with Bob');
    e = rename(e, e[1].key, 'Summer');
    expect(e[1].title).toBe('Summer');
    const back = split(e, 1);
    expect(keys(back)).toEqual(['1-4', '1-3', '1-2', '1-1']);
    expect(back[2].title).toBe('Portugal with Bob');
    expect(back[1].title).toBeNull();
  });
  test('split of a single entry changes nothing', () => {
    const e = entriesFrom(P);
    expect(split(e, 0)).toBe(e);
  });
  test('rename with blank text goes back to the built title', () => {
    const e = rename(rename(entriesFrom(P), '1-4', 'X'), '1-4', '   ');
    expect(e[0].title).toBeNull();
  });
});

describe('reconcile with a fresh answer', () => {
  test('keeps choices, merges and edits for proposals still there', () => {
    let e = rename(mergeWithNext(toggle(entriesFrom(P), '1-4'), 1), '1-1', 'Old');
    e = reconcile(e, P);
    expect(keys(e)).toEqual(['1-4', '1-2+1-3', '1-1']);
    expect(e[0].checked).toBe(false);
    expect(e[2].title).toBe('Old');
  });
  test('proposals gone (imported, or a new scan) leave; new ones arrive checked by default, in the server order', () => {
    const e = mergeWithNext(entriesFrom(P), 1);
    const fresh = [prop('2-9', '2026-01-01', '2026-01-04'), P[0], P[2]];
    const r = reconcile(e, fresh);
    expect(keys(r)).toEqual(['2-9', '1-4', '1-2']);
    expect(r[2].parts).toBeNull();
    expect(r[0].checked).toBe(true);
  });
});

describe('what a row shows', () => {
  test('a single proposal: its own figures and title', () => {
    const v = viewOf(entriesFrom(P)[2], byId, 'en');
    expect(v).toMatchObject({ title: 'T1-2', start: '2025-05-20', end: '2025-05-27', photos: 20, days: 3, minor: false, overlaps: false });
    expect(v.steps.map((s) => s.name)).toEqual(['Lisbon', 'Porto']);
  });
  test('a merged entry: totals added up, steps in time order, a title built like the server’s', () => {
    const e = mergeWithNext(mergeWithNext(entriesFrom(P), 2), 1);
    const v = viewOf(e[1], byId, 'en');
    // days: the calendar length, as the server counts a merge
    expect(v).toMatchObject({ start: '2024-12-01', end: '2025-06-03', photos: 44, days: 185, minor: false, overlaps: true });
    expect(v.steps.map((s) => s.name)).toEqual(['S1-1', 'Lisbon', 'Porto', 'S1-3']);
    expect(v.title).toBe('Japan, Portugal — December 2024');
    expect(viewOf(e[1], byId, 'fr').title).toBe('Japon, Portugal — décembre 2024');
  });
  test('a merge joins the same city on both sides of the seam into one step, as the server does', () => {
    const ps = [
      prop('b', '2025-05-26', '2025-05-28', { steps: [{ ...step('Lisbon', 'PT', '2025-05-26', '2025-05-27', 38.71, -9.14), photos: 8 }, step('Sintra', 'PT', '2025-05-28', '2025-05-28', 38.8, -9.39)] }),
      prop('a', '2025-05-20', '2025-05-23', { steps: [step('Porto', 'PT', '2025-05-20', '2025-05-21', 41.15, -8.61), step('Lisbon', 'PT', '2025-05-22', '2025-05-23', 38.72, -9.13)] }),
    ];
    const m = new Map(ps.map((p) => [p.id, p]));
    const v = viewOf(mergeWithNext(entriesFrom(ps), 0)[0], m, 'en');
    expect(v.steps.map((s) => [s.name, s.arrive, s.leave, s.photos])).toEqual([
      ['Porto', '2025-05-20', '2025-05-21', 5], ['Lisbon', '2025-05-22', '2025-05-27', 13], ['Sintra', '2025-05-28', '2025-05-28', 5],
    ]);
    // the position of the part with more photos
    expect([v.steps[1].lat, v.steps[1].lng]).toEqual([38.71, -9.14]);
    // the proposals themselves are left as they were
    expect(ps[0].steps[0].photos).toBe(8);
  });
  test('a user title wins', () => {
    const e = rename(entriesFrom(P), '1-4', '  Kyoto again ');
    expect(viewOf(e[0], byId, 'en').title).toBe('Kyoto again');
  });
});

describe('mergedTitle', () => {
  test('two countries, then +N', () => {
    const s = [step('a', 'US', '2025-07-01'), step('b', 'CA', '2025-07-02'), step('c', 'MX', '2025-07-03'), step('d', 'US', '2025-07-04'), step('e', 'GT', '2025-07-05')];
    expect(mergedTitle(s, '2025-07-01', 'en')).toBe('United States, Canada +2 — July 2025');
  });
  test('no country: the month, capitalised', () => {
    expect(mergedTitle([step('a', null, '2025-07-01')], '2025-07-01', 'fr')).toBe('Juillet 2025');
  });
});

describe('payload', () => {
  test('only checked entries; ids in time order; a title only when edited or merged', () => {
    let e = entriesFrom(P);
    e = mergeWithNext(e, 1); // 1-3 + 1-2, checked
    e = rename(e, '1-4', ' Kyoto ');
    expect(acceptPayload(e, byId, 'en')).toEqual({
      items: [
        { ids: ['1-4'], title: 'Kyoto' },
        { ids: ['1-2', '1-3'], title: 'Portugal, Japan — May 2025' },
      ],
    });
  });
  test('a long edit is cut to what the server takes', () => {
    const e = rename(entriesFrom(P), '1-4', 'x'.repeat(300));
    expect(acceptPayload(e, byId, 'en').items[0].title).toHaveLength(120);
  });
  test('nothing checked: no items', () => {
    const e = entriesFrom(P).map((x) => ({ ...x, checked: false }));
    expect(acceptPayload(e, byId, 'en').items).toEqual([]);
  });
});

describe('on the globe', () => {
  test('one trip per entry with unique ids; unchecked ones drawn as not kept (dashed)', () => {
    const e = mergeWithNext(entriesFrom(P), 1);
    const trips = globeTrips(e, byId, 'en', 7);
    expect(trips.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(trips.map((t) => t.state)).toEqual(['done', 'done', 'planned']);
    // the row looked at is always drawn solid, ticked or not
    expect(globeTrips(e, byId, 'en', 7, e[2].key)[2].state).toBe('done');
    expect(trips[1].steps.map((s) => s.name)).toEqual(['Lisbon', 'Porto', 'S1-3']);
    expect(trips[1].steps[0].countryCode).toBe('PT');
    const stepIds = trips.flatMap((t) => t.steps.map((s) => s.id));
    expect(new Set(stepIds).size).toBe(stepIds.length);
    expect(trips.every((t) => t.userId === 7)).toBe(true);
  });
  test('homes: one point each, never joined by a line', () => {
    const trips = homeTrips([{ name: 'Lyon', lat: 45.76, lng: 4.84 }, { name: 'Annecy', lat: 45.9, lng: 6.12 }], 7);
    expect(trips).toHaveLength(2);
    expect(trips.every((t) => t.steps.length === 1)).toBe(true);
  });
});

describe('merged days', () => {
  test('two proposals a few days apart: the calendar length, not the sum', () => {
    const ps = [prop('a', '2024-05-19', '2024-05-21'), prop('b', '2024-05-10', '2024-05-12')];
    const m = new Map(ps.map((p) => [p.id, p]));
    expect(viewOf(mergeWithNext(entriesFrom(ps), 0)[0], m, 'en').days).toBe(12);
  });
});

describe('tick all, the first row shown', () => {
  test('ticking all leaves rows overlapping a trip already on the globe unticked; unticking all unticks them all', () => {
    const e = tickAll(entriesFrom(P), byId, true);
    expect(e.map((x) => x.checked)).toEqual([true, true, true, false]);
    expect(tickAll(toggle(e, '1-1', true), byId, false).every((x) => !x.checked)).toBe(true);
  });
  test('only some rows (a year)', () => {
    const e = tickAll(entriesFrom(P), byId, false, ['1-4', '1-3']);
    expect(e.map((x) => x.checked)).toEqual([false, false, true, false]);
  });
  test('the newest ticked row is shown first, else the newest row', () => {
    expect(firstToShow(entriesFrom(P))).toBe('1-4');
    expect(firstToShow(toggle(entriesFrom(P), '1-4'))).toBe('1-2');
    expect(firstToShow(entriesFrom(P).map((x) => ({ ...x, checked: false })))).toBe('1-4');
    expect(firstToShow([])).toBeNull();
  });
});

describe('pollDelay', () => {
  test('1.5 s while it answers, then 3 s, 6 s, and no longer', () => {
    expect([0, 1, 2, 3, 10].map(pollDelay)).toEqual([1500, 3000, 6000, 6000, 6000]);
  });
});

describe('routeLine', () => {
  test('arrows between names; a long route keeps the ends', () => {
    expect(routeLine(['Tokyo'])).toBe('Tokyo');
    expect(routeLine(['Tokyo', 'Kyoto', 'Osaka'])).toBe('Tokyo → Kyoto → Osaka');
    expect(routeLine(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A → B → … → F');
  });
});

describe('immichOrigin', () => {
  test('an https address, with or without the scheme, reduced to its origin', () => {
    expect(immichOrigin('immich.example.com')).toBe('https://immich.example.com');
    expect(immichOrigin(' https://immich.example.com/photos ')).toBe('https://immich.example.com');
    expect(immichOrigin('https://immich.example.com:2283/')).toBe('https://immich.example.com:2283');
  });
  test('refused: http, other schemes, credentials, nonsense, empty', () => {
    expect(immichOrigin('http://immich.example.com')).toBeNull();
    expect(immichOrigin('ftp://immich.example.com')).toBeNull();
    expect(immichOrigin('https://bob:pw@immich.example.com')).toBeNull();
    expect(immichOrigin('not a host')).toBeNull();
    expect(immichOrigin('')).toBeNull();
  });
});

describe('scanShare', () => {
  test('a share of the library read, unknown before the total is', () => {
    expect(scanShare(0, null)).toBeNull();
    expect(scanShare(50, 200)).toBe(0.25);
    expect(scanShare(300, 200)).toBe(1);
    expect(scanShare(0, 0)).toBe(1);
  });
});
