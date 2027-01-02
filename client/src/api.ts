import { signInUrl, type AuthInfo } from './auth.ts';
import { getLang, msgs, tr } from './i18n.ts';

const M = msgs(
  { network: 'Connexion impossible. Vérifie ton réseau.', error: (status: number) => `Erreur ${status}` },
  { network: 'Could not connect. Check your network.', error: (status) => `Error ${status}` },
);
import type { FeatureCollection } from 'geojson';
import type { AcceptItem } from './import.ts';
import type { AiSettings, FeedItem, ItineraryAnswer, IdeasAnswer, LastIdeas, AppConfig, Booking, CountryInfo, Wish, Expense, ImmichLink, ImportState, MemberEntry, MeResponse, Me, MemberSummary, Organizer, PhotosResponse, Place, SharedOrganizer, Step, Todo, Trip, TripComment } from './types.ts';

/** What a trip is made with; a date sent as `null` clears it. */
export type TripFields = Pick<Trip, 'title' | 'startDate' | 'endDate' | 'notePublic' | 'albumUrl' | 'companions'>;
export type StepFields = Pick<Step, 'name' | 'lat' | 'lng' | 'arriveDate' | 'leaveDate' | 'note' | 'albumUrl' | 'transport' | 'transportMinutes' | 'favorite'>;
/** The trip-wide part of a trip's organizer (owner only); `budgetPlanned: null` clears the budget. */
export type OrganizerFields = Pick<Organizer, 'currency' | 'budgetPlanned' | 'notePrivate' | 'shared'>;
export type BookingFields = Omit<Booking, 'id'>;
export type ExpenseFields = Omit<Expense, 'id'>;
/** Whose album: a trip's or a step's (the photo routes live under each). */
export type AlbumKind = 'trips' | 'steps';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      keepalive,
      // The chosen language: the server writes its messages in it.
      headers: { 'accept-language': getLang(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'reseau', tr(M).network);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && data?.loginUrl) {
    // session expired: go back through sign-in
    location.href = signInUrl(data.loginUrl, location);
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'erreur', data?.message ?? tr(M).error(res.status));
  return data as T;
}

export const api = {
  me: async (): Promise<Me> => { const r = await call<MeResponse>('GET', '/api/me'); return { ...r.me, authMode: r.authMode, logoutHref: r.logoutHref, accountHref: r.accountHref, homeHref: r.homeHref }; },
  config: () => call<AppConfig>('GET', '/api/config'),
  authState: (invite?: string | null) => call<AuthInfo>('GET', `/api/auth/state${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`),
  signup: (b: { pseudo?: string; password: string; invite?: string | null }) => call<{ ok: true }>('POST', '/api/auth/signup', b),
  login: (pseudo: string, password: string) => call<{ ok: true }>('POST', '/api/auth/login', { pseudo, password }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout', {}),
  createInvite: (userId?: number) => call<{ token: string; expiresAt: number }>('POST', '/api/auth/invites', userId ? { userId } : {}),
  changePassword: (current: string, next: string) => call<{ ok: true }>('POST', '/api/auth/password', { current, next }),
  accounts: async (): Promise<MemberSummary[]> => (await call<{ accounts: { userId: number; pseudo: string }[] }>('GET', '/api/local/accounts')).accounts.map((a) => ({ ...a, avatarUrl: null })),
  members: async (): Promise<MemberEntry[]> => (await call<{ members: MemberEntry[] }>('GET', '/api/members')).members,
  /** Everyone in the app, oneself included (the members screen only lists those with a trip). */
  people: async (): Promise<MemberSummary[]> => (await call<{ people: MemberSummary[] }>('GET', '/api/people')).people,
  /** What the other members added lately (trips, wishes), newest first. */
  feed: async (): Promise<FeedItem[]> => (await call<{ feed: FeedItem[] }>('GET', '/api/feed')).feed,
  /** The comments of a trip (and of its steps), oldest first. */
  comments: async (tripId: number): Promise<TripComment[]> => (await call<{ comments: TripComment[] }>('GET', `/api/trips/${tripId}/comments`)).comments,
  addComment: async (tripId: number, body: string, stepId: number | null): Promise<TripComment> => (await call<{ comment: TripComment }>('POST', `/api/trips/${tripId}/comments`, { body, stepId })).comment,
  deleteComment: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/comments/${id}`); },
  /** The public link of one's own trip: whether the server allows them, and the link's token when there is one. */
  share: (tripId: number): Promise<{ enabled: boolean; token: string | null }> => call('GET', `/api/trips/${tripId}/share`),
  makeShare: (tripId: number): Promise<{ enabled: boolean; token: string | null }> => call('POST', `/api/trips/${tripId}/share`, {}),
  removeShare: (tripId: number): Promise<{ enabled: boolean; token: string | null }> => call('DELETE', `/api/trips/${tripId}/share`),
  /** Takes a trip one was marked on off one's own globe. */
  leaveTrip: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/trips/${id}/companions/me`); },
  trips: async (userId?: number): Promise<Trip[]> => (await call<{ trips: Trip[] }>('GET', `/api/trips${userId ? `?user=${userId}` : ''}`)).trips,
  createTrip: async (b: Pick<TripFields, 'title'> & Partial<TripFields>): Promise<Trip> => (await call<{ trip: Trip }>('POST', '/api/trips', b)).trip,
  /** A planned trip of one's own made from a member's itinerary: its title and places, nothing else. */
  copyTrip: async (id: number): Promise<Trip> => (await call<{ trip: Trip }>('POST', `/api/trips/${id}/copy`, {})).trip,
  updateTrip: async (id: number, b: Partial<TripFields>): Promise<Trip> => (await call<{ trip: Trip }>('PATCH', `/api/trips/${id}`, b)).trip,
  deleteTrip: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/trips/${id}`); },
  addStep: async (tripId: number, b: Pick<StepFields, 'name' | 'lat' | 'lng'> & Partial<StepFields>): Promise<Trip> => (await call<{ trip: Trip }>('POST', `/api/trips/${tripId}/steps`, b)).trip,
  updateStep: async (id: number, b: Partial<StepFields>): Promise<Trip> => (await call<{ trip: Trip }>('PATCH', `/api/steps/${id}`, b)).trip,
  deleteStep: async (id: number): Promise<Trip> => (await call<{ trip: Trip }>('DELETE', `/api/steps/${id}`)).trip,
  reorderSteps: async (tripId: number, ids: number[]): Promise<Trip> => (await call<{ trip: Trip }>('PUT', `/api/trips/${tripId}/steps/order`, { ids })).trip,
  countries: async (): Promise<FeatureCollection> => {
    const r = await fetch(COUNTRIES_URL, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`countries ${r.status}`);
    return r.json();
  },
  /** One page (120) of the photo listing of a trip's or a step's album. */
  photos: (kind: AlbumKind, id: number, page: number) => call<PhotosResponse>('GET', `/api/${kind}/${id}/photos?page=${page}`),
  /** The Immich import (one per member, kept an hour by the server). The key goes in this one request only. */
  importState: () => call<ImportState>('GET', '/api/import/immich'),
  startImport: (b: { url: string; apiKey: string; homes: { lat: number; lng: number }[]; awayKm?: number }) => call<{ ok: true }>('POST', '/api/import/immich/scan', b),
  acceptImport: async (items: AcceptItem[]): Promise<number> => (await call<{ created: number }>('POST', '/api/import/immich/accept', { items })).created,
  dropImport: async (): Promise<void> => { await call<{ ok: true }>('DELETE', '/api/import/immich'); },
  // The organizer: private, answered to the trip's owner only. Deletes go out with `keepalive`: one held for its
  // undo toast may be sent while the page is closing.
  organizer: async (tripId: number): Promise<Organizer> => (await call<{ organizer: Organizer }>('GET', `/api/trips/${tripId}/organizer`)).organizer,
  /** What the owner of a trip one is marked on opened of its organizer; `null` when it is not opened. */
  sharedOrganizer: async (tripId: number): Promise<SharedOrganizer | null> => {
    try { return (await call<{ shared: SharedOrganizer }>('GET', `/api/trips/${tripId}/organizer/shared`)).shared; } catch (err) { if (err instanceof ApiError && err.status === 404) return null; throw err; }
  },
  updateOrganizer: async (tripId: number, b: Partial<OrganizerFields>): Promise<Organizer> => (await call<{ organizer: Organizer }>('PATCH', `/api/trips/${tripId}/organizer`, b)).organizer,
  addBooking: async (tripId: number, b: Pick<BookingFields, 'title'> & Partial<BookingFields>): Promise<Booking> => (await call<{ booking: Booking }>('POST', `/api/trips/${tripId}/bookings`, b)).booking,
  updateBooking: async (id: number, b: Partial<BookingFields>): Promise<Booking> => (await call<{ booking: Booking }>('PATCH', `/api/bookings/${id}`, b)).booking,
  deleteBooking: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/bookings/${id}`, undefined, true); },
  addExpense: async (tripId: number, b: Pick<ExpenseFields, 'label' | 'amount'> & Partial<ExpenseFields>): Promise<Expense> => (await call<{ expense: Expense }>('POST', `/api/trips/${tripId}/expenses`, b)).expense,
  updateExpense: async (id: number, b: Partial<ExpenseFields>): Promise<Expense> => (await call<{ expense: Expense }>('PATCH', `/api/expenses/${id}`, b)).expense,
  deleteExpense: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/expenses/${id}`, undefined, true); },
  addTodo: async (tripId: number, label: string): Promise<Todo> => (await call<{ todo: Todo }>('POST', `/api/trips/${tripId}/todos`, { label })).todo,
  updateTodo: async (id: number, b: Partial<Omit<Todo, 'id'>>): Promise<Todo> => (await call<{ todo: Todo }>('PATCH', `/api/todos/${id}`, b)).todo,
  deleteTodo: async (id: number): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/todos/${id}`, undefined, true); },
  reorderTodos: async (tripId: number, ids: number[]): Promise<Todo[]> => (await call<{ todos: Todo[] }>('PUT', `/api/trips/${tripId}/todos/order`, { ids })).todos,
  // The wishlist: mine (edited), another member's (read-only), and the countries with where to look at them.
  wishlist: async (): Promise<Wish[]> => (await call<{ wishes: Wish[] }>('GET', '/api/wishlist')).wishes,
  userWishlist: async (userId: number): Promise<Wish[]> => (await call<{ wishes: Wish[] }>('GET', `/api/users/${userId}/wishlist`)).wishes,
  putWish: async (code: string, note?: string): Promise<Wish> => (await call<{ wish: Wish }>('PUT', `/api/wishlist/${encodeURIComponent(code)}`, note === undefined ? {} : { note })).wish,
  deleteWish: async (code: string): Promise<void> => { await call<{ ok: true }>('DELETE', `/api/wishlist/${encodeURIComponent(code)}`); },
  countryList: async (): Promise<CountryInfo[]> => (await call<{ countries: CountryInfo[] }>('GET', '/api/countries')).countries,
  // Photos from Immich: the member's link to their own library (never the key).
  immichLink: () => call<ImmichLink>('GET', '/api/immich'),
  saveImmichLink: (b: { url: string; apiKey: string }) => call<ImmichLink>('PUT', '/api/immich', b),
  deleteImmichLink: () => call<ImmichLink>('DELETE', '/api/immich'),
  // AI ideas: the member's settings (never the key) and one request for ideas.
  aiSettings: () => call<AiSettings>('GET', '/api/ai/settings'),
  saveAiSettings: (b: { apiKey?: string; baseUrl?: string | null; model?: string | null }) => call<AiSettings>('PUT', '/api/ai/settings', b),
  deleteAiSettings: () => call<AiSettings>('DELETE', '/api/ai/settings'),
  ideas: (b: { prompt: string; excludeVisited: boolean }) => call<IdeasAnswer>('POST', '/api/ai/ideas', b),
  /** The steps of a trip in a country, for a number of days, proposed by the member's own AI service. */
  itinerary: (countryCode: string, days: number) => call<ItineraryAnswer>('POST', '/api/ai/itinerary', { countryCode, days }),
  lastIdeas: async (): Promise<LastIdeas | null> => (await call<{ last: LastIdeas | null }>('GET', '/api/ai/ideas')).last,
  /** The town of each position, in order; `null` where it is not known (or the service did not answer). */
  placeNames: async (points: { lat: number; lng: number }[]): Promise<(string | null)[]> => (await call<{ names: (string | null)[] }>('POST', '/api/geocode/names', { points })).names,
  geocode: async (q: string): Promise<Place[]> => (await call<{ places: Place[] }>('GET', `/api/geocode?q=${encodeURIComponent(q)}`)).places,
};
/** One photo's image, through Globrr (same origin: the session cookie goes with it; the browser caches it). */
export const photoUrl = (kind: AlbumKind, id: number, photoId: string, size: 'thumb' | 'full'): string =>
  `/api/${kind}/${id}/photos/${encodeURIComponent(photoId)}?size=${size}`;
/** The bundled country outlines (GeoJSON). */
export const COUNTRIES_URL = '/api/countries.geojson';
export type Api = typeof api;
