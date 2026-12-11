import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { msgs, tr } from '../i18n.ts';
import type { MemberSummary } from '../types.ts';

const M = msgs(
  {
    membersDown: 'La liste des membres est indisponible pour le moment.', retry: 'Réessayer', loadingMembers: 'Chargement des membres',
    alone: 'Tu es seul ici pour l’instant.', aloneHint: 'Les autres membres apparaîtront ici dès qu’ils auront rejoint Globrr.',
  },
  {
    membersDown: 'The member list is unavailable right now.', retry: 'Try again', loadingMembers: 'Loading members',
    alone: 'You’re the only one here for now.', aloneHint: 'Other members will show up here as soon as they have joined Globrr.',
  },
);

export const Avatar = ({ m }: { m: Pick<MemberSummary, 'pseudo' | 'avatarUrl'> }) =>
  m.avatarUrl ? <img className="avatar" src={m.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{m.pseudo.slice(0, 1).toUpperCase()}</span>;

export function Members() {
  const t = tr(M);
  const [members, setMembers] = useState<MemberSummary[] | null | 'error'>(null);
  useEffect(() => { api.members().then(setMembers).catch(() => setMembers('error')); }, []);
  if (members === 'error') return <div className="empty"><p>{t.membersDown}</p><button type="button" className="btn" onClick={() => location.reload()}>{t.retry}</button></div>;
  if (!members) return <p className="muted" aria-busy="true">{t.loadingMembers}</p>;
  return (
    <>
      {members.length < 2 && <div className="empty"><p>{t.alone}</p><p className="muted">{t.aloneHint}</p></div>}
      <ul className="members">
        {members.map((m) => <li key={m.userId}><Avatar m={m} /><span className="member-name">{m.pseudo}</span></li>)}
      </ul>
    </>
  );
}
