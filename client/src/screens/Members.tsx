import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { nameOf, useCountryList } from '../countries.ts';
import { ago } from '../format.ts';
import { Avatar } from '../components/Avatar.tsx';
import { msgs, useLang, useT } from '../i18n.ts';
import { appStore, useApp, useMe } from '../store.ts';
import type { FeedItem, MemberEntry, MemberSummary } from '../types.ts';
import { usePeople } from '../components/Companions.tsx';

const M = msgs(
  {
    membersDown: 'La liste des membres est indisponible pour le moment.', retry: 'Réessayer', loadingMembers: 'Chargement des membres',
    alone: 'Tu es seul ici pour l’instant.', aloneHint: 'Les autres membres apparaîtront ici dès qu’ils auront rejoint Globrr et ajouté un voyage.',
    countries: (n: number) => `${n} pays`, trips: (n: number) => (n > 1 ? `${n} voyages` : `${n} voyage`),
    planned: (n: number) => `${n} prévu${n > 1 ? 's' : ''}`, you: 'toi', list: 'Membres',
    news: 'Dernières nouvelles', addedTrip: 'a ajouté un voyage :', addedTrips: (n: number) => `a ajouté ${n} voyages, dont`,
    wish: 'a une nouvelle envie :', wishes: (n: number) => `a ${n} nouvelles envies :`, more: (n: number) => `et ${n} autre${n > 1 ? 's' : ''} pays`,
  },
  {
    membersDown: 'The member list is unavailable right now.', retry: 'Try again', loadingMembers: 'Loading members',
    alone: 'You’re the only one here for now.', aloneHint: 'Other members will show up here once they have joined Globrr and added a trip.',
    countries: (n) => (n === 1 ? '1 country' : `${n} countries`), trips: (n) => (n === 1 ? '1 trip' : `${n} trips`),
    planned: (n) => `${n} planned`, you: 'you', list: 'Members',
    news: 'Latest news', addedTrip: 'added a trip:', addedTrips: (n) => `added ${n} trips, among them`,
    wish: 'dreams of', wishes: () => 'dreams of', more: (n) => `and ${n} more ${n === 1 ? 'country' : 'countries'}`,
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

/** Most countries named on one line of the feed. */
const NAMED = 3;

/** What the other members added lately: « Bob added a trip », « Alice dreams of Japan ». Nothing while there is no news. */
function Feed() {
  const t = useT(M);
  const lang = useLang();
  const people = usePeople();
  const { byCode } = useCountryList();
  const [feed, setFeed] = useState<FeedItem[] | null>(null);
  useEffect(() => {
    let on = true;
    api.feed().then((f) => { if (on) setFeed(f); }).catch(() => {});
    return () => { on = false; };
  }, []);
  if (!feed?.length || !people) return null;
  const who = new Map<number, MemberSummary>(people.map((p) => [p.userId, p]));
  const now = Date.now();
  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title">{t.news}</h2>
      <ul>
        {feed.map((f) => {
          const p = who.get(f.userId);
          if (!p) return null;
          const names = f.kind === 'wish' ? f.codes.map((c) => { const k = byCode.get(c); return k ? nameOf(k, lang) : c; }) : [];
          return (
            <li key={`${f.kind}:${f.userId}:${f.at}`}>
              <a className="feed-row" href={f.kind === 'trip' ? `#/u/${f.userId}/trip/${f.tripId}` : `#/u/${f.userId}`}>
                <Avatar m={p} />
                <span className="feed-text">
                  <b>{p.pseudo}</b>{' '}
                  {f.kind === 'trip'
                    ? <>{f.count > 1 ? t.addedTrips(f.count) : t.addedTrip} <b>{f.title}</b></>
                    : <>{names.length > 1 ? t.wishes(names.length) : t.wish} <b>{names.slice(0, NAMED).join(', ')}</b>{names.length > NAMED && <> {t.more(names.length - NAMED)}</>}</>}
                </span>
                <span className="feed-when muted">{ago(f.at, now, lang === 'fr' ? 'fr-FR' : 'en-GB')}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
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
      <Feed />
    </>
  );
}
