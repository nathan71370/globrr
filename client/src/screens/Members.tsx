import { useEffect } from 'react';
import { Avatar } from '../components/Avatar.tsx';
import { msgs, useT } from '../i18n.ts';
import { appStore, useApp, useMe } from '../store.ts';
import type { MemberEntry } from '../types.ts';

const M = msgs(
  {
    membersDown: 'La liste des membres est indisponible pour le moment.', retry: 'Réessayer', loadingMembers: 'Chargement des membres',
    alone: 'Tu es seul ici pour l’instant.', aloneHint: 'Les autres membres apparaîtront ici dès qu’ils auront rejoint Globrr et ajouté un voyage.',
    countries: (n: number) => `${n} pays`, trips: (n: number) => (n > 1 ? `${n} voyages` : `${n} voyage`),
    planned: (n: number) => `${n} prévu${n > 1 ? 's' : ''}`, you: 'toi', list: 'Membres',
  },
  {
    membersDown: 'The member list is unavailable right now.', retry: 'Try again', loadingMembers: 'Loading members',
    alone: 'You’re the only one here for now.', aloneHint: 'Other members will show up here once they have joined Globrr and added a trip.',
    countries: (n) => (n === 1 ? '1 country' : `${n} countries`), trips: (n) => (n === 1 ? '1 trip' : `${n} trips`),
    planned: (n) => `${n} planned`, you: 'you', list: 'Members',
  },
);

/**
 * The members who have at least one trip, plus the viewer: `null` while loading, `'error'` when the list is unavailable.
 * Kept in the store: a second visit shows the list at once and refreshes it behind.
 */
export function useMembers(): { members: MemberEntry[] | null | 'error'; refreshing: boolean; reload(): void } {
  const members = useApp((s) => s.members);
  const failed = useApp((s) => s.membersFailed);
  const refreshing = useApp((s) => s.membersRefreshing);
  const reload = () => { void appStore.getState().loadMembers(); };
  useEffect(reload, []);
  return { members: members ?? (failed ? 'error' : null), refreshing, reload };
}

export function Members() {
  const t = useT(M);
  const me = useMe();
  const { members, reload } = useMembers();
  if (members === 'error') return <div className="empty"><p>{t.membersDown}</p><button type="button" className="btn" onClick={reload}>{t.retry}</button></div>;
  if (!members) return <p className="muted" aria-busy="true">{t.loadingMembers}</p>;
  return (
    <>
      {members.length < 2 && <div className="empty"><p>{t.alone}</p><p className="muted">{t.aloneHint}</p></div>}
      <ul className="members" aria-label={t.list}>
        {members.map((m) => (
          <li key={m.userId}>
            <a className="member-card" href={m.userId === me.userId ? '#/' : `#/u/${m.userId}`}>
              <Avatar m={m} />
              <span className="member-name">{m.pseudo}{m.userId === me.userId && <span className="member-you"> · {t.you}</span>}</span>
              <span className="member-stats muted">{t.countries(m.stats.countries.length)} · {t.trips(m.stats.trips)}</span>
              {m.planned > 0 && <span className="member-planned">{t.planned(m.planned)}</span>}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
