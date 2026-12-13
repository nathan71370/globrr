import { useEffect } from 'react';
import { msgs, useT } from '../i18n.ts';
import { appStore, useApp, useMe } from '../store.ts';
import type { MemberSummary, Trip } from '../types.ts';
import { Avatar } from './Avatar.tsx';

const M = msgs(
  {
    with: 'Avec', withHint: 'le voyage apparaît aussi sur leur globe', tripOf: (pseudo: string) => `Voyage de ${pseudo}`, you: 'toi',
    and: 'et', leave: 'Retirer de mon globe', leaving: 'Retrait…',
  },
  {
    with: 'With', withHint: 'the trip shows on their globe too', tripOf: (pseudo) => `${pseudo}’s trip`, you: 'you',
    and: 'and', leave: 'Remove from my globe', leaving: 'Removing…',
  },
);

/** Everyone in the app, read once per session. */
export function usePeople(): MemberSummary[] | null {
  const people = useApp((s) => s.people);
  useEffect(() => { void appStore.getState().loadPeople(); }, []);
  return people;
}

/** In the editor: who was on the trip, one toggle per other member. Nothing when one is alone in the app. */
export function CompanionsField({ trip }: { trip: Trip }) {
  const t = useT(M);
  const me = useMe();
  const people = usePeople();
  const others = people?.filter((p) => p.userId !== me.userId) ?? [];
  if (!others.length) return null;
  const toggle = (id: number) => {
    const companions = trip.companions.includes(id) ? trip.companions.filter((x) => x !== id) : [...trip.companions, id].sort((a, b) => a - b);
    void appStore.getState().updateTrip(trip.id, { companions });
  };
  return (
    <div className="companions-field" role="group" aria-labelledby="companions-label">
      <span id="companions-label" className="field-label">{t.with} <small>· {t.withHint}</small></span>
      <div className="chips">
        {others.map((p) => (
          <button key={p.userId} type="button" className="chip" aria-pressed={trip.companions.includes(p.userId)} onClick={() => toggle(p.userId)}><Avatar m={p} />{p.pseudo}</button>
        ))}
      </div>
    </div>
  );
}

/** On a trip's page: whose trip it is when it is not the globe's owner's, and who else was on it. */
export function CompanionsLine({ trip, globeOf }: { trip: Trip; globeOf: number }) {
  const t = useT(M);
  const me = useMe();
  const people = usePeople();
  if (!trip.companions.length || !people) return null;
  const byId = new Map(people.map((p) => [p.userId, p]));
  const owner = trip.userId !== globeOf ? byId.get(trip.userId) : undefined;
  const others = trip.companions.filter((id) => id !== globeOf).map((id) => byId.get(id)).filter((p): p is MemberSummary => !!p);
  if (!owner && !others.length) return null;
  const name = (p: MemberSummary) => (p.userId === me.userId ? t.you : p.pseudo);
  return (
    <p className="trip-with">
      {owner && <span className="trip-with-owner"><Avatar m={owner} />{t.tripOf(owner.pseudo)}</span>}
      {others.length > 0 && <span className="trip-with-others">{t.with.toLowerCase()} {others.map((p, i) => <span key={p.userId}>{i > 0 && (i === others.length - 1 ? ` ${t.and} ` : ', ')}<b>{name(p)}</b></span>)}</span>}
    </p>
  );
}

export const companionTexts = M;
