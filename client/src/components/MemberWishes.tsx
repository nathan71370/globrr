import { useEffect, useMemo } from 'react';
import { nameOf, useCountryList } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { useWishes, wishStore } from '../wishes.ts';

const M = msgs(
  { title: 'Envies', none: (pseudo: string) => `${pseudo} n’a pas encore d’envies.` },
  { title: 'Wishlist', none: (pseudo) => `${pseudo} has no wishes yet.` },
);

/** Another member's wishes, read-only, on their profile: the countries as quiet tags, notes in a tooltip. */
export function MemberWishes({ userId, pseudo }: { userId: number; pseudo: string }) {
  const t = useT(M);
  const lang = useLang();
  const wishes = useWishes((s) => s.of[userId]);
  const { byCode } = useCountryList();
  useEffect(() => { void wishStore.getState().loadOf(userId); }, [userId]);
  const shown = useMemo(() => (wishes ?? []).map((w) => ({ w, c: byCode.get(w.code) })).filter((x) => x.c), [wishes, byCode]);
  if (!wishes) return null;
  return (
    <section className="member-wishes">
      <h2 className="member-wishes-title">{t.title}{shown.length > 0 && <span className="count">{shown.length}</span>}</h2>
      {shown.length ? (
        <ul className="wish-tags">
          {shown.map(({ w, c }) => (
            <li key={w.code} className="wish-tag" title={w.note || undefined}>
              <span>{nameOf(c!, lang)}</span>
              {w.note && <small className="wish-tag-note">{w.note}</small>}
            </li>
          ))}
        </ul>
      ) : <p className="muted wish-none">{t.none(pseudo)}</p>}
    </section>
  );
}
