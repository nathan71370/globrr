// Types shared between the server and the client (the client only imports types from here).
import type { TripState } from './dates.ts';

export type Me = { userId: number; pseudo: string; isAdmin: boolean; avatarUrl: string | null };
export type MeResponse = { me: Me; authMode: 'oidc' | 'local' | 'none'; logoutHref: string | null };
export type MemberSummary = { userId: number; pseudo: string; avatarUrl: string | null };
export type Stats = { trips: number; countries: string[]; km: number };
export type MemberEntry = MemberSummary & { stats: Stats; planned: number };
export type AppConfig = { tilesUrl: string; glyphsUrl: string };

/** A place found by name. `label` is the context line (region, country). */
export type Place = { name: string; label: string; lat: number; lng: number; countryCode: string | null };
export type Geocoder = (q: string, lang: 'fr' | 'en') => Promise<Place[]>;

export type Step = { id: number; name: string; lat: number; lng: number; countryCode: string | null; arriveDate: string | null; leaveDate: string | null; note: string; albumUrl: string | null };
export type Trip = { id: number; userId: number; title: string; startDate: string | null; endDate: string | null; state: TripState; notePublic: string; albumUrl: string | null; steps: Step[] };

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
