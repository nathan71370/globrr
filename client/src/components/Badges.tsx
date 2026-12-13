import { useMemo } from 'react';
import { badgesOf, type Badge } from '../badges.ts';
import { CONTINENTS, useCountryList } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import type { Trip } from '../types.ts';

const M = msgs(
  {
    title: 'Badges', ten: '10 pays', beyond: 'Premier voyage hors d’Europe', continent: (name: string) => `${name} au complet`,
    progress: (have: number, of: number) => `${have} sur ${of}`, notYet: 'pas encore', earned: 'obtenu', locked: 'à obtenir',
  },
  {
    title: 'Badges', ten: '10 countries', beyond: 'First trip outside Europe', continent: (name) => `All of ${name}`,
    progress: (have, of) => `${have} of ${of}`, notYet: 'not yet', earned: 'earned', locked: 'to earn',
  },
);

const Medal = ({ earned }: { earned: boolean }) => (
  <svg className="badge-medal" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
    <circle cx="14" cy="14" r="12" fill={earned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeDasharray={earned ? undefined : '3 3.4'} />
    {earned && <path d="m8.6 14.4 3.6 3.6 7.2-7.6" fill="none" stroke="var(--paper)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
  </svg>
);

/** The badges of a globe: ten countries, a first trip outside Europe, each continent completed. Earned ones first. */
export function Badges({ trips }: { trips: Trip[] }) {
  const t = useT(M);
  const lang = useLang();
  const { list } = useCountryList();
  const badges = useMemo(() => (list ? badgesOf(trips, list) : null), [trips, list]);
  if (!badges) return null;
  const name = (b: Badge) => (b.kind === 'ten' ? t.ten : b.kind === 'beyond' ? t.beyond : t.continent(CONTINENTS[b.continent]?.[lang] ?? b.continent));
  const detail = (b: Badge) => (b.kind === 'beyond' ? (b.trip ? `${b.trip.title}${b.trip.year ? ` · ${b.trip.year}` : ''}` : t.notYet) : t.progress(b.have, b.of));
  const sorted = [...badges].sort((a, b) => Number(b.earned) - Number(a.earned));
  return (
    <section className="badges" aria-labelledby="badges-title">
      <h2 id="badges-title" className="member-wishes-title">{t.title}<span className="count">{badges.filter((b) => b.earned).length}</span></h2>
      <ul>
        {sorted.map((b) => (
          <li key={b.kind === 'continent' ? b.continent : b.kind} className="badge" data-earned={b.earned}>
            <Medal earned={b.earned} />
            <span className="badge-name">{name(b)}<span className="sr">, {b.earned ? t.earned : t.locked}</span></span>
            <span className="badge-detail">{detail(b)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
