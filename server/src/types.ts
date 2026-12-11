// Types shared between the server and the client (the client only imports types from here).

export type Me = { userId: number; pseudo: string; isAdmin: boolean; avatarUrl: string | null; logoutHref: string | null; authMode: 'oidc' | 'local' | 'none' };
export type MemberSummary = { userId: number; pseudo: string; avatarUrl: string | null };
export type AppConfig = { tilesUrl: string };

/** A place found by name. */
export type GeoPlace = { name: string; lat: number; lon: number };
/** Turns a place name into coordinates; wired in with the trip editor. */
export interface Geocoder {
  search(q: string): Promise<GeoPlace[]>;
}
