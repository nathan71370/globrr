// Photo points (time and place) turned into trip proposals: periods spent away from home, each cut
// into steps where photos gather. Pure: no clock (`now` is passed), no I/O.
import { haversineKm, type LatLng } from '../geo.ts';

export type PhotoPoint = {
  /** epoch ms of the local time of capture when known (read with UTC getters, it gives the local calendar day) */
  t: number;
  lat: number;
  lng: number;
  city: string | null;
  /** ISO2 when known */
  country: string | null;
};
export type GroupOptions = {
  homes: LatLng[];
  /** away = farther than this from every home */
  awayKm: number;
  /** a trip ends after more than this many days without a photo */
  gapDays: number;
  /** a step = consecutive photos within this distance */
  stepKm: number;
  /** a place needs this many photos to make a step */
  minStepPhotos: number;
  /** photos dated after this (epoch ms, plus a day of time-zone slack) are ignored; default: the current time */
  now?: number;
};
export const DEFAULT_GROUPING = { awayKm: 100, gapDays: 4, stepKm: 30, minStepPhotos: 3 };

export type StepProposal = { lat: number; lng: number; city: string | null; country: string | null; arrive: string /* YYYY-MM-DD */; leave: string; photos: number };
export type TripProposal = { start: string; end: string; photos: number; days: number; steps: StepProposal[]; minor: boolean /* <2 days and <10 photos */ };

const DAY_MS = 86_400_000;
/** Cameras without a set clock say 1970 or 2000-ish: before this, a date is not trusted. */
const OLDEST = Date.UTC(1990, 0, 1);
/** A trip shorter than this many days and with fewer photos than MINOR_PHOTOS is proposed unchecked. */
const MINOR_DAYS = 2;
const MINOR_PHOTOS = 10;

const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);
const rad = (deg: number) => (deg * Math.PI) / 180;
/** Longitude brought back into [-180, 180). */
const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

function usable(p: PhotoPoint, latest: number): boolean {
  return Number.isFinite(p.t) && p.t >= OLDEST && p.t <= latest
    && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
    // 0,0 is where a missing position lands.
    && !(Math.abs(p.lat) < 0.01 && Math.abs(p.lng) < 0.01);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Most frequent non-null value; the first seen wins a tie. */
function mostFrequent(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  let best: string | null = null;
  let bestN = 0;
  for (const v of values) {
    if (v === null) continue;
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (n > bestN) { best = v; bestN = n; }
  }
  return best;
}

function stepOf(points: PhotoPoint[]): StepProposal {
  // Longitudes are taken as offsets from the first one, so a group across the antimeridian stays together.
  const ref = points[0].lng;
  const lng = wrapLng(ref + median(points.map((p) => wrapLng(p.lng - ref))));
  return {
    lat: median(points.map((p) => p.lat)),
    lng,
    city: mostFrequent(points.map((p) => p.city)),
    country: mostFrequent(points.map((p) => p.country)),
    arrive: dayOf(points[0].t),
    leave: dayOf(points[points.length - 1].t),
    photos: points.length,
  };
}

/** Two consecutive steps of the same city as one. The position of the one with more photos is kept. */
function joinSteps(a: StepProposal, b: StepProposal): StepProposal {
  const main = b.photos > a.photos ? b : a;
  return { ...main, arrive: a.arrive, leave: b.leave, photos: a.photos + b.photos };
}

function pushStep(steps: StepProposal[], s: StepProposal): void {
  const last = steps[steps.length - 1];
  if (last && last.city !== null && last.city === s.city) steps[steps.length - 1] = joinSteps(last, s);
  else steps.push(s);
}

/** Consecutive photos within `stepKm` of their group's centre. */
function clusters(points: PhotoPoint[], stepKm: number): PhotoPoint[][] {
  const out: PhotoPoint[][] = [];
  let cur: PhotoPoint[] = [];
  // Running centre as a sum of unit vectors: no trouble at the antimeridian.
  let x = 0, y = 0, z = 0;
  for (const p of points) {
    if (cur.length > 0) {
      const centre = { lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, lng: (Math.atan2(y, x) * 180) / Math.PI };
      if (haversineKm(centre, p) > stepKm) {
        out.push(cur);
        cur = [];
        x = y = z = 0;
      }
    }
    cur.push(p);
    const la = rad(p.lat), lo = rad(p.lng);
    x += Math.cos(la) * Math.cos(lo);
    y += Math.cos(la) * Math.sin(lo);
    z += Math.sin(la);
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function tripOf(points: PhotoPoint[], opts: GroupOptions): TripProposal {
  const groups = clusters(points, opts.stepKm);
  const steps: StepProposal[] = [];
  for (const g of groups) if (g.length >= opts.minStepPhotos) pushStep(steps, stepOf(g));
  if (steps.length === 0) {
    // No place gathered enough photos: the busiest one stands for the trip.
    const biggest = groups.reduce((a, b) => (b.length > a.length ? b : a));
    steps.push(stepOf(biggest));
  }
  const days = new Set(points.map((p) => dayOf(p.t))).size;
  return {
    start: dayOf(points[0].t),
    end: dayOf(points[points.length - 1].t),
    photos: points.length,
    days,
    steps,
    minor: days < MINOR_DAYS && points.length < MINOR_PHOTOS,
  };
}

/** Trip proposals, oldest first. A run of fewer than `minStepPhotos` photos away (a stray position) is no trip. */
export function groupTrips(points: PhotoPoint[], opts: GroupOptions): TripProposal[] {
  const latest = (opts.now ?? Date.now()) + DAY_MS;
  const sorted = points.filter((p) => usable(p, latest)).sort((a, b) => a.t - b.t);
  const gapMs = opts.gapDays * DAY_MS;
  const away = (p: PhotoPoint) => opts.homes.every((h) => haversineKm(h, p) > opts.awayKm);
  const trips: TripProposal[] = [];
  let run: PhotoPoint[] = [];
  const close = () => {
    if (run.length >= opts.minStepPhotos) trips.push(tripOf(run, opts));
    run = [];
  };
  for (const p of sorted) {
    if (!away(p)) { close(); continue; }
    if (run.length > 0 && p.t - run[run.length - 1].t > gapMs) close();
    run.push(p);
  }
  close();
  return trips;
}

/** Two proposals as one trip: steps in time order, totals recomputed (days added up: two proposals rarely share one). */
export function mergeProposals(a: TripProposal, b: TripProposal): TripProposal {
  const [first, second] = b.start < a.start ? [b, a] : [a, b];
  const steps = [...first.steps];
  for (const s of second.steps) pushStep(steps, s);
  const photos = a.photos + b.photos;
  const days = a.days + b.days;
  return {
    start: first.start,
    end: second.end > first.end ? second.end : first.end,
    photos,
    days,
    steps,
    minor: days < MINOR_DAYS && photos < MINOR_PHOTOS,
  };
}
