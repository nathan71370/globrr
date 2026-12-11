import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GROUPING, groupTrips, mergeProposals, type GroupOptions, type PhotoPoint, type TripProposal } from './group.ts';

const H = 3_600_000;
const DAY = 24 * H;
const T = (iso: string) => Date.parse(`${iso}Z`);
const PARIS = { lat: 48.8566, lng: 2.3522 };
const LYON = { lat: 45.764, lng: 4.8357 };
const ROME = { lat: 41.9028, lng: 12.4964 };
const FLORENCE = { lat: 43.7696, lng: 11.2558 };
const VENICE = { lat: 45.4408, lng: 12.3155 };
const opts = (o: Partial<GroupOptions> = {}): GroupOptions => ({ homes: [PARIS], ...DEFAULT_GROUPING, now: T('2026-12-11T12:00:00'), ...o });

/** `n` photos at `place`, one an hour from `start`. */
function burst(start: string, place: { lat: number; lng: number }, n: number, city: string | null = null, country: string | null = null): PhotoPoint[] {
  return Array.from({ length: n }, (_, i) => ({ t: T(start) + i * H, utc: T(start) + i * H, lat: place.lat + i * 0.001, lng: place.lng - i * 0.001, city, country }));
}

test('a week abroad with three cities: one trip, three steps in order, between home photos', () => {
  const points = [
    ...burst('2025-05-01T10:00:00', PARIS, 4, 'Paris', 'FR'),
    ...burst('2025-05-03T09:00:00', ROME, 10, 'Rome', 'IT'),
    ...burst('2025-05-04T09:00:00', ROME, 6, 'Rome', 'IT'),
    ...burst('2025-05-06T09:00:00', FLORENCE, 8, 'Florence', 'IT'),
    ...burst('2025-05-08T09:00:00', VENICE, 5, 'Venice', 'IT'),
    ...burst('2025-05-10T18:00:00', PARIS, 3, 'Paris', 'FR'),
  ];
  const trips = groupTrips(points, opts());
  assert.equal(trips.length, 1);
  const [t] = trips;
  assert.equal(t.start, '2025-05-03');
  assert.equal(t.end, '2025-05-08');
  assert.equal(t.photos, 29);
  assert.equal(t.days, 6);   // calendar length, 3 to 8 May
  assert.equal(t.minor, false);
  assert.deepEqual(t.steps.map((s) => [s.city, s.country, s.arrive, s.leave, s.photos]), [
    ['Rome', 'IT', '2025-05-03', '2025-05-04', 16],
    ['Florence', 'IT', '2025-05-06', '2025-05-06', 8],
    ['Venice', 'IT', '2025-05-08', '2025-05-08', 5],
  ]);
  // Median position: close to the city, not an average dragged by outliers.
  assert.ok(Math.abs(t.steps[0].lat - ROME.lat) < 0.02 && Math.abs(t.steps[0].lng - ROME.lng) < 0.02);
});

test('a day trip is proposed but minor; 10 photos or 2 days is not minor', () => {
  const day = groupTrips(burst('2025-06-01T08:00:00', LYON, 5, 'Lyon'), opts());
  assert.equal(day.length, 1);
  assert.equal(day[0].minor, true);
  assert.equal(day[0].days, 1);
  assert.equal(groupTrips(burst('2025-06-01T08:00:00', LYON, 10, 'Lyon'), opts())[0].minor, false);
  assert.equal(groupTrips([...burst('2025-06-01T20:00:00', LYON, 3, 'Lyon'), ...burst('2025-06-02T08:00:00', LYON, 3, 'Lyon')], opts())[0].minor, false);
});

test('a lone stray photo abroad between home photos makes no proposal; inside a trip it makes no step', () => {
  const stray = [...burst('2025-07-01T10:00:00', PARIS, 3), { t: T('2025-07-01T14:00:00'), utc: T('2025-07-01T14:00:00'), lat: 35.68, lng: 139.76, city: 'Tokyo', country: 'JP' }, ...burst('2025-07-01T15:00:00', PARIS, 3)];
  assert.deepEqual(groupTrips(stray, opts()), []);
  const inTrip = [...burst('2025-07-03T09:00:00', ROME, 5, 'Rome'), { t: T('2025-07-03T15:00:00'), utc: T('2025-07-03T15:00:00'), lat: 35.68, lng: 139.76, city: 'Tokyo', country: 'JP' }, ...burst('2025-07-03T16:00:00', ROME, 5, 'Rome')];
  const [t] = groupTrips(inTrip, opts());
  assert.equal(t.photos, 11);
  assert.deepEqual(t.steps.map((s) => [s.city, s.photos]), [['Rome', 10]]);
});

test('a trip always has a step, even when no place gathers enough photos', () => {
  const scattered = [
    ...burst('2025-08-01T09:00:00', ROME, 2, 'Rome'),
    ...burst('2025-08-01T15:00:00', FLORENCE, 1, 'Florence'),
    ...burst('2025-08-02T09:00:00', VENICE, 2, 'Venice'),
  ];
  const [t] = groupTrips(scattered, opts());
  assert.equal(t.steps.length, 1);
  assert.equal(t.steps[0].city, 'Rome');
});

test('more than four days without a photo splits a trip', () => {
  const points = [...burst('2025-09-01T09:00:00', ROME, 5, 'Rome'), ...burst('2025-09-06T10:00:00', ROME, 5, 'Rome')];
  assert.equal(groupTrips(points, opts()).length, 2);
  const close = [...burst('2025-09-01T09:00:00', ROME, 5, 'Rome'), ...burst('2025-09-04T09:00:00', ROME, 5, 'Rome')];
  assert.equal(groupTrips(close, opts()).length, 1);
});

test('two homes: photos near either one are at home', () => {
  const points = [...burst('2025-10-01T09:00:00', LYON, 6, 'Lyon'), ...burst('2025-10-03T09:00:00', ROME, 6, 'Rome')];
  assert.deepEqual(groupTrips(points, opts()).map((t) => t.steps.map((s) => s.city)), [['Lyon', 'Rome']]);
  const trips = groupTrips(points, opts({ homes: [PARIS, LYON] }));
  assert.equal(trips.length, 1);
  assert.equal(trips[0].steps[0].city, 'Rome');
});

test('the antimeridian: Fiji at 179.9 and -179.9 is one step, positioned on the line', () => {
  const fiji = (lng: number, t: number): PhotoPoint => ({ t, utc: t, lat: -16.5, lng, city: null, country: 'FJ' });
  const points = Array.from({ length: 8 }, (_, i) => fiji(i % 2 ? -179.9 : 179.9, T('2025-11-02T08:00:00') + i * H));
  const [t] = groupTrips(points, opts());
  assert.equal(t.steps.length, 1);
  assert.equal(t.steps[0].photos, 8);
  assert.ok(Math.abs(Math.abs(t.steps[0].lng) - 180) < 0.2, `lng ${t.steps[0].lng}`);
});

test('unsorted input is sorted; bad clocks and 0,0 are dropped', () => {
  const points = [...burst('2025-05-03T09:00:00', ROME, 6, 'Rome'), ...burst('2025-05-05T09:00:00', FLORENCE, 6, 'Florence')];
  const shuffled = [...points].reverse();
  shuffled.splice(3, 0,
    { t: T('1970-01-01T00:00:00'), utc: T('1970-01-01T00:00:00'), lat: 10, lng: 10, city: 'X', country: null },
    { t: T('1989-12-31T23:00:00'), utc: T('1989-12-31T23:00:00'), lat: 10, lng: 10, city: 'X', country: null },
    { t: T('2025-05-04T09:00:00'), utc: T('2025-05-04T09:00:00'), lat: 0.004, lng: -0.003, city: null, country: null },
    { t: T('2031-01-01T00:00:00'), utc: T('2031-01-01T00:00:00'), lat: 10, lng: 10, city: 'X', country: null },
    { t: T('2025-05-04T10:00:00'), utc: T('2025-05-04T10:00:00'), lat: Number.NaN, lng: 10, city: null, country: null },
  );
  const trips = groupTrips(shuffled, opts());
  assert.equal(trips.length, 1);
  assert.equal(trips[0].photos, 12);
  assert.deepEqual(trips[0].steps.map((s) => s.city), ['Rome', 'Florence']);
});

test('consecutive steps in the same city are merged', () => {
  const points = [
    ...burst('2025-05-03T09:00:00', ROME, 5, 'Rome'),
    ...burst('2025-05-03T15:00:00', { lat: ROME.lat + 0.4, lng: ROME.lng }, 4, 'Rome'),   // 44 km away, still "Rome"
  ];
  const [t] = groupTrips(points, opts());
  assert.equal(t.steps.length, 1);
  assert.equal(t.steps[0].photos, 9);
});

test('proposals come oldest first', () => {
  const points = [...burst('2025-09-10T09:00:00', VENICE, 5, 'Venice'), ...burst('2025-03-01T09:00:00', ROME, 5, 'Rome')];
  assert.deepEqual(groupTrips(points, opts()).map((t) => t.start), ['2025-03-01', '2025-09-10']);
});

test('100 000 random points are grouped in under 2 seconds', () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const start = T('2010-01-01T00:00:00');
  const points: PhotoPoint[] = Array.from({ length: 100_000 }, () => {
    const t = start + Math.floor(rnd() * 15 * 365 * DAY);
    return {
    t, utc: t,
    lat: rnd() < 0.6 ? PARIS.lat + rnd() * 0.2 : -60 + rnd() * 130,
    lng: rnd() < 0.6 ? PARIS.lng + rnd() * 0.2 : -180 + rnd() * 360,
    city: rnd() < 0.5 ? `City ${Math.floor(rnd() * 50)}` : null,
    country: null,
  };
  });
  const t0 = performance.now();
  const trips = groupTrips(points, opts());
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `${ms} ms`);
  assert.ok(trips.length > 0);
  for (const t of trips) assert.ok(t.steps.length >= 1 && t.start <= t.end);
});

test('mergeProposals keeps time order and recomputes totals', () => {
  const [a] = groupTrips(burst('2025-05-03T09:00:00', ROME, 6, 'Rome', 'IT'), opts());
  const [b] = groupTrips(burst('2025-05-12T09:00:00', VENICE, 4, 'Venice', 'IT'), opts());
  const check = (m: TripProposal) => {
    assert.equal(m.start, '2025-05-03');
    assert.equal(m.end, '2025-05-12');
    assert.equal(m.photos, 10);
    assert.equal(m.days, 10);   // calendar length, recomputed from the dates
    assert.equal(m.minor, false);
    assert.deepEqual(m.steps.map((s) => s.city), ['Rome', 'Venice']);
  };
  check(mergeProposals(a, b));
  check(mergeProposals(b, a));
  // Same city on both sides of the seam: one step.
  const [c] = groupTrips(burst('2025-05-14T09:00:00', VENICE, 3, 'Venice', 'IT'), opts());
  const m = mergeProposals(mergeProposals(a, b), c);
  assert.deepEqual(m.steps.map((s) => [s.city, s.arrive, s.leave, s.photos]), [['Rome', '2025-05-03', '2025-05-03', 6], ['Venice', '2025-05-12', '2025-05-14', 7]]);
  assert.equal(m.minor, false);
});

test('order and gaps follow the real instant: a flight home landing "earlier" in local time does not cut the trip', () => {
  const LA = { lat: 34.0522, lng: -118.2437 };
  const TOKYO = { lat: 35.6762, lng: 139.6503 };
  // Local wall time (t) and real instant (utc) differ by the offset: Tokyo +9, Los Angeles -7.
  const at = (local: string, offset: number, place: { lat: number; lng: number }, city: string): PhotoPoint => ({ t: T(local), utc: T(local) - offset * H, lat: place.lat, lng: place.lng, city, country: null });
  const points = [
    at('2025-04-08T12:00:00', 9, TOKYO, 'Tokyo'), at('2025-04-08T14:00:00', 9, TOKYO, 'Tokyo'), at('2025-04-08T16:00:00', 9, TOKYO, 'Tokyo'),
    at('2025-04-10T12:00:00', 9, TOKYO, 'Tokyo'), at('2025-04-10T14:00:00', 9, TOKYO, 'Tokyo'), at('2025-04-10T16:00:00', 9, TOKYO, 'Tokyo'),
    // Back home the same calendar day, at hours that come before in local time.
    at('2025-04-10T11:00:00', -7, LA, 'Los Angeles'), at('2025-04-10T13:00:00', -7, LA, 'Los Angeles'), at('2025-04-10T15:00:00', -7, LA, 'Los Angeles'),
  ];
  const trips = groupTrips(points, opts({ homes: [LA] }));
  assert.equal(trips.length, 1);
  assert.deepEqual([trips[0].start, trips[0].end, trips[0].photos, trips[0].days], ['2025-04-08', '2025-04-10', 6, 3]);
  assert.deepEqual(trips[0].steps.map((s) => [s.arrive, s.leave, s.photos]), [['2025-04-08', '2025-04-10', 6]]);
});

test('without city names, consecutive steps whose centres are close are merged', () => {
  const points = [
    ...burst('2025-05-03T09:00:00', ROME, 5),
    { t: T('2025-05-03T15:00:00'), utc: T('2025-05-03T15:00:00'), lat: 43.77, lng: 11.25, city: null, country: null },   // a lone photo elsewhere
    ...burst('2025-05-03T16:00:00', { lat: ROME.lat + 0.05, lng: ROME.lng }, 5),
  ];
  const [t] = groupTrips(points, opts());
  assert.deepEqual(t.steps.map((s) => s.photos), [10]);
  // Far apart, they stay two steps.
  const apart = [...burst('2025-05-03T09:00:00', ROME, 5), ...burst('2025-05-03T16:00:00', FLORENCE, 5)];
  assert.equal(groupTrips(apart, opts())[0].steps.length, 2);
});

test('fewer than three photos at home in the middle of a trip do not split it', () => {
  const two = [...burst('2025-05-03T09:00:00', ROME, 5, 'Rome'), ...burst('2025-05-04T12:00:00', PARIS, 2, 'Paris'), ...burst('2025-05-05T09:00:00', ROME, 5, 'Rome')];
  const trips = groupTrips(two, opts());
  assert.deepEqual(trips.map((t) => [t.start, t.end, t.photos]), [['2025-05-03', '2025-05-05', 10]]);
  assert.deepEqual(trips[0].steps.map((s) => [s.city, s.photos]), [['Rome', 10]]);
  const one = [...burst('2025-05-03T09:00:00', ROME, 5, 'Rome'), ...burst('2025-05-04T12:00:00', PARIS, 1, 'Paris'), ...burst('2025-05-05T09:00:00', ROME, 5, 'Rome')];
  assert.equal(groupTrips(one, opts()).length, 1);
});

test('three photos at home in the middle of a trip split it in two', () => {
  const points = [...burst('2025-05-03T09:00:00', ROME, 5, 'Rome'), ...burst('2025-05-04T12:00:00', PARIS, 3, 'Paris'), ...burst('2025-05-05T09:00:00', ROME, 5, 'Rome')];
  assert.deepEqual(groupTrips(points, opts()).map((t) => [t.start, t.end]), [['2025-05-03', '2025-05-03'], ['2025-05-05', '2025-05-05']]);
});

test('stray photos at home after a trip do not extend it', () => {
  const points = [...burst('2025-05-03T09:00:00', ROME, 5, 'Rome'), ...burst('2025-05-06T12:00:00', PARIS, 2, 'Paris')];
  assert.deepEqual(groupTrips(points, opts()).map((t) => [t.start, t.end, t.photos]), [['2025-05-03', '2025-05-03', 5]]);
  // Nor do they join a trip that starts too long after.
  const later = [...points, ...burst('2025-05-12T09:00:00', ROME, 5, 'Rome')];
  assert.deepEqual(groupTrips(later, opts()).map((t) => [t.start, t.end]), [['2025-05-03', '2025-05-03'], ['2025-05-12', '2025-05-12']]);
});

test('step positions are rounded to 0.01° (about 1 km): never a private address', () => {
  const [t] = groupTrips(burst('2025-05-03T09:00:00', { lat: 41.903456, lng: 12.496789 }, 5, 'Rome'), opts());
  for (const s of t.steps) {
    assert.equal(s.lat, Math.round(s.lat * 100) / 100);
    assert.equal(s.lng, Math.round(s.lng * 100) / 100);
  }
  assert.ok(Math.abs(t.steps[0].lat - 41.905) < 0.01 && Math.abs(t.steps[0].lng - 12.495) < 0.01);
});
