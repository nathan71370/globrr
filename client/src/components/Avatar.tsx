import type { MemberSummary } from '../types.ts';

export const Avatar = ({ m }: { m: Pick<MemberSummary, 'pseudo' | 'avatarUrl'> }) =>
  m.avatarUrl ? <img className="avatar" src={m.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{m.pseudo.slice(0, 1).toUpperCase()}</span>;
