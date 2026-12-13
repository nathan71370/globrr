import { useEffect, useMemo } from 'react';
import { compareGlobes } from '../compare.ts';
import { nameOf, useCountryList } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { Trip } from '../types.ts';

const M = msgs(
  {
    title: 'Vos deux globes', mine: (pseudo: string) => `Toi, pas ${pseudo}`, theirs: (pseudo: string) => `${pseudo}, pas toi`, both: 'Tous les deux',
    none: 'aucun pays',
  },
  {
    title: 'Your two globes', mine: (pseudo) => `You, not ${pseudo}`, theirs: (pseudo) => `${pseudo}, not you`, both: 'Both of you',
    none: 'no country',
  },
);

/** On a member's profile: the countries I have been to and they have not, the other way round, and those we share. */
export function Compare({ pseudo, trips }: { pseudo: string; trips: Trip[] }) {
  const t = useT(M);
  const lang = useLang();
  const mine = useApp(selectTrips(null));
  const { byCode } = useCountryList();
  useEffect(() => { void appStore.getState().loadTrips(); }, []);
  const c = useMemo(() => (mine ? compareGlobes(mine, trips) : null), [mine, trips]);
  if (!c || !(c.mine.length + c.theirs.length + c.both.length)) return null;
  const names = (codes: string[]) => codes.map((code) => { const k = byCode.get(code); return k ? nameOf(k, lang) : code; }).sort((a, b) => a.localeCompare(b, lang));
  const row = (label: string, codes: string[]) => (
    <div className="compare-row">
      <dt>{label}<span className="count">{codes.length}</span></dt>
      <dd>{codes.length ? <ul className="wish-tags">{names(codes).map((n) => <li key={n} className="wish-tag"><span>{n}</span></li>)}</ul> : <span className="muted">{t.none}</span>}</dd>
    </div>
  );
  return (
    <section className="compare">
      <h2 className="member-wishes-title">{t.title}</h2>
      <dl>
        {row(t.mine(pseudo), c.mine)}
        {row(t.theirs(pseudo), c.theirs)}
        {row(t.both, c.both)}
      </dl>
    </section>
  );
}
