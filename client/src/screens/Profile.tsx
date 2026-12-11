import { useEffect } from 'react';
import { msgs, useT } from '../i18n.ts';
import { replace, useRoute } from '../nav.ts';
import { useMe } from '../store.ts';
import { Home } from './Home.tsx';
import { useMembers } from './Members.tsx';

const M = msgs(
  {
    loading: 'Chargement du profil', down: 'La liste des membres est indisponible pour le moment.', retry: 'Réessayer',
    notFound: 'Ce membre n’existe pas, ou n’a pas encore de voyage.', toMembers: 'Voir les membres',
  },
  {
    loading: 'Loading the profile', down: 'The member list is unavailable right now.', retry: 'Try again',
    notFound: 'This member does not exist, or has no trips yet.', toMembers: 'See the members',
  },
);

/** Another member's globe, read-only. Unknown members get a "not found" state; one's own entry goes to the home globe. */
export function Profile({ userId }: { userId: number }) {
  const t = useT(M);
  const me = useMe();
  const { members, refreshing, reload } = useMembers();
  const route = useRoute();
  const own = userId === me.userId;
  // One's own profile is the home globe; a trip opened under it keeps its id.
  const home = route.name === 'memberTrip' ? `#/trip/${route.id}` : '#/';
  useEffect(() => { if (own) replace(home); }, [own, home]);

  if (own) return null;
  if (members === 'error') return <div className="empty full"><p>{t.down}</p><button type="button" className="btn" onClick={reload}>{t.retry}</button></div>;
  if (!members) return <div className="empty full" aria-busy="true"><p className="muted">{t.loading}</p></div>;
  const member = members.find((m) => m.userId === userId);
  // Not in the list kept from before: a member who joined since may be in the fresh copy on its way.
  if (!member && refreshing) return <div className="empty full" aria-busy="true"><p className="muted">{t.loading}</p></div>;
  if (!member) return <div className="empty full"><p>{t.notFound}</p><a className="btn" href="#/members">{t.toMembers}</a></div>;
  // Keyed: switching members starts from a fresh screen and a fresh camera.
  return <Home key={userId} owner={member} />;
}
