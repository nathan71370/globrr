import type { Me as AccountMe, MeResponse } from '../../server/src/types.ts';

export type * from '../../server/src/types.ts';
/** The signed-in member plus how the app signs people in and out (what the screens read). */
export type Me = AccountMe & Pick<MeResponse, 'authMode' | 'logoutHref' | 'accountHref' | 'homeHref'>;
export type { TripState } from '../../server/src/dates.ts';
