// Types shared between the server and the client (the client only imports types from here).
import type { TripState } from './dates.ts';

export type Me = { userId: number; pseudo: string; isAdmin: boolean; avatarUrl: string | null };
export type MeResponse = { me: Me; authMode: 'oidc' | 'local' | 'none'; logoutHref: string | null; accountHref: string | null; homeHref: string | null };
export type MemberSummary = { userId: number; pseudo: string; avatarUrl: string | null };
export type Stats = { trips: number; countries: string[]; km: number };
export type MemberEntry = MemberSummary & { stats: Stats; planned: number };
export type AppConfig = { tilesUrl: string; glyphsUrl: string };
/** A country a member wishes to visit (ISO code of the bundled list). Public between members. */
export type Wish = { code: string; note: string; createdAt: number };
/** GET /api/countries: a country of the bundled list, `point` [lng, lat] inside its main landmass, `box` [[w, s], [e, n]] around it (e may exceed 180). */
export type CountryInfo = { code: string; nameFr: string; nameEn: string; sovereign: boolean; continent: string; point: [number, number]; box: [[number, number], [number, number]] };

/** A place found by name. `label` is the context line (region, country). */
export type Place = { name: string; label: string; lat: number; lng: number; countryCode: string | null };
export type Geocoder = (q: string, lang: 'fr' | 'en') => Promise<Place[]>;
/** The town (else the region) a position is in; `null` when nothing is known there. */
export type PlaceNamer = (lat: number, lng: number, lang: 'fr' | 'en') => Promise<string | null>;

/** How one gets to a step from the one before. */
export type TransportMode = 'plane' | 'train' | 'car' | 'bus' | 'boat' | 'walk';
/**
 * `transport` and `transportMinutes`: how one arrives from the step before, and how long it takes (null: not said).
 * `route`: the real line of that leg as [lng, lat] points when it is travelled by road and the router knows it.
 */
export type Step = { id: number; name: string; lat: number; lng: number; countryCode: string | null; arriveDate: string | null; leaveDate: string | null; note: string; albumUrl: string | null; transport: TransportMode | null; transportMinutes: number | null; route: [number, number][] | null; /** a favourite of the trip's owner: a place to recommend or to go back to */ favorite: boolean };
/** `userId`: the owner, the only one who edits it. `companions`: the other members who were on the trip (it shows on their globe too). */
export type Trip = { id: number; userId: number; companions: number[]; title: string; startDate: string | null; endDate: string | null; state: TripState; notePublic: string; albumUrl: string | null; /** its owner's Immich library can show the photos taken during it (see ImmichLink) */ library: boolean; steps: Step[] };

/**
 * GET /api/feed: one line of news about another member. `trip`: the newest trip added that day (`count` trips in all);
 * `wish`: the countries added to the wishlist that day.
 */
export type FeedItem =
  | { kind: 'trip'; userId: number; at: number; tripId: number; title: string; count: number }
  | { kind: 'wish'; userId: number; at: number; codes: string[] };

/** A comment on a trip (`stepId` null) or on one of its steps. Public between members. */
export type TripComment = { id: number; tripId: number; stepId: number | null; userId: number; body: string; at: number };

/** One photo of an album (no image: the image is asked for by id). */
export type Photo = { id: string; width: number | null; height: number | null; takenAt: string | null; video: boolean };
export type AlbumError = 'gone' | 'protected' | 'unreachable' | 'blocked';
/** GET /api/trips/:id/photos and /api/steps/:id/photos. `photos` is null when there is nothing to show inside Globrr. */
export type PhotosResponse = {
  provider: 'immich' | 'icloud' | 'google' | 'link' | null;
  openUrl: string | null;
  title: string | null;
  total: number;
  page: number;
  pages: number;
  photos: Photo[] | null;
  error: AlbumError | null;
};

/**
 * GET /api/immich: the member's link to their own Immich library, whose photos then show on their trips.
 * `available`: the server can keep keys; `readable`: the kept key still opens; `failed`: Immich refused it since.
 */
export type ImmichLink = { available: boolean; linked: boolean; host: string | null; last4: string | null; readable: boolean; failed: boolean };

/** Why an Immich library could not be read. */
export type ImportError = 'unauthorized' | 'forbidden' | 'not_immich' | 'unreachable' | 'blocked' | 'proxy' | 'timeout' | 'too_large';
/** A step of a proposed trip. `name`: city, else country name, else coordinates; `country`: ISO code or null. */
export type ImportStep = { name: string; country: string | null; lat: number; lng: number; arrive: string; leave: string; photos: number };
/** A trip found in the photos, to keep or not. `minor`: a short outing; `overlaps`: dates shared with an existing trip. */
export type ImportProposal = { id: string; title: string; start: string; end: string; photos: number; days: number; minor: boolean; overlaps: boolean; steps: ImportStep[] };
/** GET /api/import/immich. `done`/`total`: photos read so far / in the library (total null until known). */
export type ImportState = {
  status: 'none' | 'running' | 'done' | 'failed';
  done: number;
  total: number | null;
  error: ImportError | null;
  /** the error as one sentence in the viewer's language */
  message: string | null;
  /** months left out because too large to read (their photos are not in the proposals) */
  skippedMonths: number;
  /** newest first */
  proposals: ImportProposal[];
};

// The organizer: a trip's private planning data, served to its owner only (never part of `Trip`). Amounts are integer minor units (cents).
export type BookingType = 'lodging' | 'transport' | 'activity' | 'other';
export type ExpenseCategory = 'lodging' | 'transport' | 'food' | 'activity' | 'other';
export type Booking = { id: number; stepId: number | null; type: BookingType; title: string; url: string | null; startDate: string | null; endDate: string | null; price: number | null; paid: boolean; note: string };
export type Expense = { id: number; label: string; category: ExpenseCategory; amount: number; paid: boolean };
export type Todo = { id: number; label: string; done: boolean };
/** GET /api/trips/:id/organizer. `bookings` by start date (undated last), `expenses` in entry order, `todos` in their order. */
/** `shared`: the members marked on the trip read its budget, bookings and expenses (never the todos or the private note). */
export type Organizer = { tripId: number; currency: string; budgetPlanned: number | null; notePrivate: string; shared: boolean; bookings: Booking[]; expenses: Expense[]; todos: Todo[] };
/** GET /api/trips/:id/organizer/shared: what a member marked on a trip reads of its organizer, once its owner opened it. */
export type SharedOrganizer = Pick<Organizer, 'tripId' | 'currency' | 'budgetPlanned' | 'bookings' | 'expenses'>;

// AI ideas: destinations suggested by the member's own AI service. The key itself never leaves the server.
export type AiProvider = 'anthropic' | 'openai';
/** GET /api/ai/settings. `readable: false`: a key is stored but the server's secret changed, it must be pasted again. */
export type AiSettings = { configured: boolean; readable: boolean; provider: AiProvider | null; last4: string | null; baseUrl: string | null; model: string | null };
/** One suggested destination, checked by the server: a known country, coordinates in it (or its own point). */
export type Idea = { place: string; countryCode: string; lat: number; lng: number; why: string; when: string };
/** POST /api/ai/ideas. `note`: the model's word when it has no idea to give (the wish was not about travel). */
export type IdeasAnswer = { ideas: Idea[]; note?: string };
/** GET /api/ai/ideas: the member's last answer and the wish that gave it, kept until the next one. */
export type LastIdeas = { prompt: string; excludeVisited: boolean; answer: IdeasAnswer; at: number };
/** One step of an itinerary proposed by the member's AI service, checked by the server: a place in the country asked for. */
export type ItineraryStep = { name: string; lat: number; lng: number; days: number; why: string };
/** POST /api/ai/itinerary. `note`: the model's word when it has no trip to propose. */
export type ItineraryAnswer = { steps: ItineraryStep[]; note?: string };
/** Why no ideas came back (the `error` field of the failed answer). */
export type AiError = 'no_key' | 'bad_key' | 'bad_model' | 'quota' | 'refused' | 'unreachable' | 'blocked' | 'invalid_answer';
