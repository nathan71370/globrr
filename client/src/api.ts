import { signInUrl, type AuthInfo } from './auth.ts';
import { getLang, msgs, tr } from './i18n.ts';

const M = msgs(
  { network: 'Connexion impossible. Vérifie ton réseau.', error: (status: number) => `Erreur ${status}` },
  { network: 'Could not connect. Check your network.', error: (status) => `Error ${status}` },
);
import type { FeatureCollection } from 'geojson';
import type { AcceptItem } from './import.ts';
import type { AppConfig, ImportState, MemberEntry, MeResponse, Me, MemberSummary, PhotosResponse, Place, Step, Trip } from './types.ts';

/** What a trip is made with; a date sent as `null` clears it. */
export type TripFields = Pick<Trip, 'title' | 'startDate' | 'endDate' | 'notePublic' | 'albumUrl'>;
export type StepFields = Pick<Step, 'name' | 'lat' | 'lng' | 'arriveDate' | 'leaveDate' | 'note' | 'albumUrl'>;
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

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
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
  me: async (): Promise<Me> => { const r = await call<MeResponse>('GET', '/api/me'); return { ...r.me, authMode: r.authMode, logoutHref: r.logoutHref }; },
  config: () => call<AppConfig>('GET', '/api/config'),
  authState: (invite?: string | null) => call<AuthInfo>('GET', `/api/auth/state${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`),
  signup: (b: { pseudo?: string; password: string; invite?: string | null }) => call<{ ok: true }>('POST', '/api/auth/signup', b),
  login: (pseudo: string, password: string) => call<{ ok: true }>('POST', '/api/auth/login', { pseudo, password }),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout', {}),
  createInvite: (userId?: number) => call<{ token: string; expiresAt: number }>('POST', '/api/auth/invites', userId ? { userId } : {}),
  changePassword: (current: string, next: string) => call<{ ok: true }>('POST', '/api/auth/password', { current, next }),
  accounts: async (): Promise<MemberSummary[]> => (await call<{ accounts: { userId: number; pseudo: string }[] }>('GET', '/api/local/accounts')).accounts.map((a) => ({ ...a, avatarUrl: null })),
  members: async (): Promise<MemberEntry[]> => (await call<{ members: MemberEntry[] }>('GET', '/api/members')).members,
  trips: async (userId?: number): Promise<Trip[]> => (await call<{ trips: Trip[] }>('GET', `/api/trips${userId ? `?user=${userId}` : ''}`)).trips,
  createTrip: async (b: Pick<TripFields, 'title'> & Partial<TripFields>): Promise<Trip> => (await call<{ trip: Trip }>('POST', '/api/trips', b)).trip,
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
  geocode: async (q: string): Promise<Place[]> => (await call<{ places: Place[] }>('GET', `/api/geocode?q=${encodeURIComponent(q)}`)).places,
};
/** One photo's image, through Globrr (same origin: the session cookie goes with it; the browser caches it). */
export const photoUrl = (kind: AlbumKind, id: number, photoId: string, size: 'thumb' | 'full'): string =>
  `/api/${kind}/${id}/photos/${encodeURIComponent(photoId)}?size=${size}`;
/** The bundled country outlines (GeoJSON). */
export const COUNTRIES_URL = '/api/countries.geojson';
export type Api = typeof api;
