// Import from Immich: a member gives their Immich address, an API key and their homes; the server
// reads the time and place of their photos (import/immichLibrary.ts), groups them into trip
// proposals (import/group.ts) and creates the ones the member keeps.
//
// One scan per member, in memory only: progress while it runs, then the proposals for an hour. The
// API key is never stored: it is handed to the reader and dropped with it when reading ends.
import { randomUUID } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { body, fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { countryAt } from './countries.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import { rateLimit } from './rateLimit.ts';
import { atomically, insertStep, insertTrip, MAX_NAME } from './trips.ts';
import type { SafeFetch } from './albums/safeFetch.ts';
import { DEFAULT_GROUPING, groupTrips, mergeProposals, type TripProposal } from './import/group.ts';
import { LibraryFailure, readLibrary } from './import/immichLibrary.ts';
import { present, stepName, titleOf } from './import/present.ts';
import type { LatLng } from './geo.ts';
import type { ImportError, ImportState } from './types.ts';

/** How the server reaches Immich (the guarded fetch); the scan's deadline and the reader's limits (tests shorten them). */
export type Importer = { fetch: SafeFetch; deadlineMs?: number; limits?: { bucketBytes?: number; budgetBytes?: number } };

const KEEP_MS = 60 * 60_000;
const DEADLINE_MS = 5 * 60_000;
const SCANS_PER_HOUR = 6;
const HOUR_MS = 60 * 60_000;
/** Scans running at once on the server, all members together (each holds up to a few hundred thousand points). */
const MAX_RUNNING = 2;
const MAX_HOMES = 5;
const AWAY_KM = { min: 20, max: 1000 };
const MAX_URL = 500;
/** An Immich key is 43 characters; anything that can go in a header is let through. */
const KEY_SHAPE = /^[\x21-\x7e]{16,512}$/;
const MAX_ITEMS = 500;
const MAX_IDS = 100;
/** Failures the member fixes on their side (key, permission, address, proxy): they give their scan back. */
const REFUNDED = new Set<ImportError>(['unauthorized', 'forbidden', 'not_immich', 'blocked', 'proxy']);

type Job = {
  /** random, so ids of an earlier scan (an old tab, a restart) never name this scan's proposals */
  prefix: string;
  skippedMonths: number;
  status: 'running' | 'done' | 'failed';
  done: number;
  total: number | null;
  error: ImportError | null;
  /** oldest first, by id */
  proposals: Map<string, TripProposal>;
  endedAt: number | null;
  stop: AbortController;
};

const ERRORS: Record<ImportError, Msg> = {
  unauthorized: m('Immich refuse cette clé d’API : vérifie-la, ou crée-en une nouvelle.', 'Immich refuses this API key: check it, or create a new one.'),
  forbidden: m('Cette clé d’API n’a pas la permission « asset.read » : coche-la dans Immich.', 'This API key lacks the “asset.read” permission: tick it in Immich.'),
  not_immich: m('Cette adresse ne répond pas comme un serveur Immich (version 2 ou plus récente).', 'This address does not answer like an Immich server (version 2 or later).'),
  unreachable: m('Le serveur Immich ne répond pas : vérifie l’adresse et qu’il est joignable depuis Internet.', 'The Immich server does not answer: check the address and that it can be reached from the Internet.'),
  proxy: m('Un proxy placé devant cet Immich a refusé Globrr (protection anti-robots, pare-feu ou CDN) : autorise les requêtes vers /api, ou essaie une autre adresse de ton serveur.', 'A proxy in front of this Immich refused Globrr (bot protection, firewall or CDN): let requests to /api through, or try another address of your server.'),
  blocked: m('Cette adresse est sur un réseau privé : l’administrateur de Globrr doit l’autoriser (PHOTO_ALLOWED_HOSTS).', 'This address is on a private network: the Globrr administrator must allow it (PHOTO_ALLOWED_HOSTS).'),
  timeout: m('La lecture de la photothèque a pris trop de temps (5 minutes au plus).', 'Reading the library took too long (5 minutes at most).'),
  too_large: m('La photothèque est trop volumineuse pour être lue en une fois.', 'The library is too large to be read in one go.'),
};
const NONE: ImportState = { status: 'none', done: 0, total: null, error: null, message: null, skippedMonths: 0, proposals: [] };
/** The scans of each mounted app, for tests. */
const JOBS = new WeakMap<Ctx, Map<number, unknown>>();
/** How many scans (running or kept) an app holds in memory. */
export const importJobs = (ctx: Ctx): number => JOBS.get(ctx)?.size ?? 0;

type Scan = { origin: string; apiKey: string; homes: LatLng[]; awayKm: number };

/** The scan request, or the message saying what is wrong with it. */
function scanOf(b: Record<string, unknown>): Scan | Msg {
  let url: URL | null = null;
  try {
    if (typeof b.url === 'string' && b.url.length <= MAX_URL) url = new URL(b.url.trim());
  } catch { /* not an address */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    return m('L’adresse d’Immich doit être une adresse https:// complète (500 caractères au plus).', 'The Immich address must be a full https:// address (500 characters at most).');
  }
  if (typeof b.apiKey !== 'string' || !KEY_SHAPE.test(b.apiKey)) {
    return m('Colle la clé d’API créée dans Immich (16 à 512 caractères, sans espace).', 'Paste the API key created in Immich (16 to 512 characters, no spaces).');
  }
  const coord = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
  const homes = Array.isArray(b.homes) ? b.homes : [];
  if (homes.length < 1 || homes.length > MAX_HOMES || !homes.every((h) => h && coord(h.lat, 90) && coord(h.lng, 180))) {
    return m('Indique de 1 à 5 lieux de résidence.', 'Give 1 to 5 home places.');
  }
  const awayKm = b.awayKm === undefined ? DEFAULT_GROUPING.awayKm : b.awayKm;
  if (typeof awayKm !== 'number' || !Number.isFinite(awayKm) || awayKm < AWAY_KM.min || awayKm > AWAY_KM.max) {
    return m('La distance « loin de chez soi » doit être comprise entre 20 et 1000 km.', 'The “away from home” distance must be between 20 and 1000 km.');
  }
  return { origin: url.origin, apiKey: b.apiKey, homes: homes.map((h) => ({ lat: h.lat, lng: h.lng })), awayKm };
}

type Item = { ids: string[]; title: string | null };
/** The accepted proposals, or the message saying what is wrong with the request. */
function itemsOf(b: Record<string, unknown>): Item[] | Msg {
  const raw = Array.isArray(b.items) ? b.items : [];
  const none = m('Choisis au moins un voyage à importer.', 'Choose at least one trip to import.');
  if (raw.length > MAX_ITEMS) return m('500 voyages au plus par import : importe-les en plusieurs fois.', '500 trips at most per import: import them in several goes.');
  if (raw.length < 1) return none;
  const items: Item[] = [];
  for (const it of raw) {
    const ids = it && Array.isArray(it.ids) ? it.ids : [];
    if (ids.length < 1 || ids.length > MAX_IDS || !ids.every((x: unknown) => typeof x === 'string' && x.length <= 40)) return none;
    let title: string | null = null;
    if (it.title !== undefined) {
      const t = typeof it.title === 'string' ? it.title.trim() : '';
      if (t.length < 1 || t.length > MAX_NAME) return m('Le titre doit faire entre 1 et 120 caractères.', 'The title must be 1 to 120 characters long.');
      title = t;
    }
    items.push({ ids, title });
  }
  return items;
}

const isMsg = (v: unknown): v is Msg => !!v && typeof v === 'object' && 'fr' in v && 'en' in v;

export function registerImport(app: Hono, ctx: Ctx): void {
  const { db, now, importer } = ctx;
  const scanAllowed = rateLimit(now, SCANS_PER_HOUR, HOUR_MS);
  const jobs = new Map<number, Job>();
  JOBS.set(ctx, jobs);

  /** Drops every scan that ended more than an hour ago (run on each request to these routes). */
  const sweep = () => {
    for (const [id, job] of jobs) if (job.endedAt !== null && now() - job.endedAt >= KEEP_MS) jobs.delete(id);
  };
  /** The member's scan, unless it ended more than an hour ago. */
  const current = (userId: number): Job | undefined => {
    sweep();
    return jobs.get(userId);
  };
  const drop = (userId: number) => {
    jobs.get(userId)?.stop.abort();
    jobs.delete(userId);
  };

  /** Waits for the reading, then turns the points into proposals; a scan replaced meanwhile is left alone. */
  async function finish(userId: number, job: Job, reading: ReturnType<typeof readLibrary>, scan: Omit<Scan, 'apiKey' | 'origin'>) {
    try {
      const { points, skippedMonths } = await reading;
      if (jobs.get(userId) !== job) return;
      const trips = groupTrips(points, { ...DEFAULT_GROUPING, homes: scan.homes, awayKm: scan.awayKm, now: now() });
      // Immich's own country when it named a known one, else the country of the step's position.
      for (const t of trips) for (const s of t.steps) s.country ??= countryAt(s.lat, s.lng);
      job.proposals = new Map(trips.map((t, i) => [`${job.prefix}-${i}`, t]));
      job.skippedMonths = skippedMonths;
      job.status = 'done';
    } catch (err) {
      if (jobs.get(userId) !== job) return;
      job.status = 'failed';
      job.error = err instanceof LibraryFailure ? err.code : 'unreachable';
      // Refused for a reason to fix: trying again with the fix does not eat into the six scans an hour.
      if (REFUNDED.has(job.error)) scanAllowed.refund(userId);
      // Never the error itself: nothing of the member's address or key goes to the logs.
      if (!(err instanceof LibraryFailure)) console.error('immich import: scan failed');
    } finally {
      job.endedAt = now();
      // Gone an hour later even if nobody asks again (the sweep catches it sooner when someone does).
      setTimeout(() => { if (jobs.get(userId) === job) jobs.delete(userId); }, KEEP_MS).unref();
    }
  }

  app.post('/api/import/immich/scan', async (c) => {
    if (!importer) return fail(c, 503, 'indisponible', m('L’import depuis Immich n’est pas disponible sur ce serveur.', 'Import from Immich is not available on this server.'));
    const userId = viewerOf(c).userId;
    const scan = scanOf(await body(c));
    if (isMsg(scan)) return fail(c, 400, 'invalid', scan);
    sweep();
    // One's own running scan is replaced, so it does not count.
    const others = [...jobs].filter(([id, j]) => id !== userId && j.status === 'running').length;
    if (others >= MAX_RUNNING) return fail(c, 429, 'occupe', m('Un autre import est en cours : réessaie dans quelques minutes.', 'Another import is running: try again in a few minutes.'));
    if (!scanAllowed(userId)) return fail(c, 429, 'trop_de_requetes', m('Six analyses par heure au plus : réessaie plus tard.', 'Six scans an hour at most: try again later.'));
    drop(userId);
    const job: Job = { prefix: randomUUID().slice(0, 8), skippedMonths: 0, status: 'running', done: 0, total: null, error: null, proposals: new Map(), endedAt: null, stop: new AbortController() };
    jobs.set(userId, job);
    const signal = AbortSignal.any([job.stop.signal, AbortSignal.timeout(importer.deadlineMs ?? DEADLINE_MS)]);
    // The key goes to the reader only; this handler returns and lets go of it.
    const reading = readLibrary({
      origin: scan.origin, apiKey: scan.apiKey, fetch: importer.fetch, signal, limits: importer.limits,
      onProgress: (done, total) => { job.done = done; job.total = total; },
    });
    void finish(userId, job, reading, { homes: scan.homes, awayKm: scan.awayKm });
    return c.json({ ok: true }, 202);
  });

  app.get('/api/import/immich', (c: Context) => {
    const userId = viewerOf(c).userId;
    const job = current(userId);
    if (!job) return c.json(NONE);
    const lang = langOf(c);
    const ranges = db.prepare('SELECT start_date AS s, end_date AS e FROM trips WHERE user_id = ? AND (start_date IS NOT NULL OR end_date IS NOT NULL)').all(userId) as { s: string | null; e: string | null }[];
    const overlaps = (p: TripProposal) => ranges.some((r) => (r.s ?? r.e)! <= p.end && (r.e ?? r.s)! >= p.start);
    const state: ImportState = {
      status: job.status,
      done: job.done,
      total: job.total,
      error: job.error,
      message: job.error ? say(ERRORS[job.error], lang) : null,
      skippedMonths: job.skippedMonths,
      proposals: [...job.proposals].map(([id, p]) => present(id, p, lang, overlaps(p))).reverse(),
    };
    return c.json(state);
  });

  app.post('/api/import/immich/accept', async (c) => {
    const userId = viewerOf(c).userId;
    const items = itemsOf(await body(c));
    if (isMsg(items)) return fail(c, 400, 'invalid', items);
    // From here on nothing waits: no other request can slip in between the check and the writes.
    const job = current(userId);
    const used = new Set<string>();
    for (const id of items.flatMap((it) => it.ids)) {
      if (!job || job.status !== 'done' || !job.proposals.has(id) || used.has(id)) {
        return fail(c, 409, 'perime', m('Ces propositions n’existent plus : relance l’analyse.', 'These proposals no longer exist: run the scan again.'));
      }
      used.add(id);
    }
    const lang = langOf(c);
    const at = now();
    atomically(db, () => {
      for (const it of items) {
        // Merged in time order, whatever order the ids came in.
        const trip = it.ids.map((id) => job!.proposals.get(id)!).sort((a, b) => a.start.localeCompare(b.start)).reduce((a, b) => mergeProposals(a, b));
        const tid = insertTrip(db, userId, { title: it.title ?? titleOf(trip, lang), startDate: trip.start, endDate: trip.end, notePublic: '', albumUrl: null }, at);
        trip.steps.forEach((s, i) => insertStep(db, tid, i, { name: stepName(s, lang), lat: s.lat, lng: s.lng, countryCode: s.country, arriveDate: s.arrive, leaveDate: s.leave, note: '', albumUrl: null }));
      }
    });
    for (const id of used) job!.proposals.delete(id);
    return c.json({ created: items.length });
  });

  app.delete('/api/import/immich', (c) => {
    sweep();
    drop(viewerOf(c).userId);
    return c.json({ ok: true });
  });
}
