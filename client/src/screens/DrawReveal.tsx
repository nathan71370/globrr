import { Fragment, useEffect, useRef } from 'react';
import { DieIcon } from '../components/DieIcon.tsx';
import { CONTINENTS, nameOf } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import type { CountryInfo } from '../types.ts';

const M = msgs(
  {
    picked: 'Le hasard a choisi', plan: 'Planifier ce voyage', planning: 'Création…', again: 'Relancer', wish: 'Ajouter aux envies', options: 'Changer les options', announce: (name: string) => `Le hasard a choisi : ${name}`,
  },
  {
    picked: 'Chance picked', plan: 'Plan this trip', planning: 'Creating…', again: 'Draw again', wish: 'Add to wishlist', options: 'Change the options', announce: (name) => `Chance picked: ${name}`,
  },
);

/** The name, one letter at a time (each rises in turn); words never break inside. */
function Letters({ text }: { text: string }) {
  let i = 0;
  return (
    <>
      {text.split(' ').map((word, w) => (
        <Fragment key={w}>
          {w > 0 && ' '}
          <span className="reveal-word">
            {Array.from(word).map((ch, k) => <span key={k} className="reveal-letter" style={{ '--i': i++ } as React.CSSProperties}>{ch}</span>)}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * The drawn country's name arriving in the display type, then what to do with it. `final`: the camera has landed
 * (the buttons come in); before that only the name shows.
 */
export function DrawReveal({ country, wished, final, busy, canAgain, onPlan, onAgain, onWish, onOptions }: {
  country: CountryInfo; wished: boolean; final: boolean; busy: boolean; canAgain: boolean;
  onPlan(): void; onAgain(): void; onWish(): void; onOptions(): void;
}) {
  const t = useT(M);
  const lang = useLang();
  const name = nameOf(country, lang);
  const planBtn = useRef<HTMLButtonElement>(null);
  // Once landed, the keyboard is on the main action.
  useEffect(() => { if (final) planBtn.current?.focus({ preventScroll: true }); }, [final]);
  const long = name.length > 16 ? 'long' : name.length > 11 ? 'mid' : undefined;
  return (
    <section className="reveal" data-final={final || undefined} aria-label={t.announce(name)}>
      <p className="sr" role="status">{t.announce(name)}</p>
      <p className="reveal-kicker" aria-hidden="true">{t.picked}</p>
      <h1 className="reveal-name" data-long={long} aria-hidden="true"><Letters text={name} /></h1>
      <p className="reveal-where" aria-hidden="true">{CONTINENTS[country.continent]?.[lang] ?? country.continent}</p>
      {final && (
        <div className="reveal-actions">
          <button ref={planBtn} type="button" className="btn reveal-plan" disabled={busy} onClick={onPlan}>{busy ? t.planning : t.plan}</button>
          {canAgain && <button type="button" className="btn btn-quiet" onClick={onAgain}><DieIcon />{t.again}</button>}
          {!wished && <button type="button" className="btn btn-quiet" onClick={onWish}>{t.wish}</button>}
          <button type="button" className="link reveal-options" onClick={onOptions}>{t.options}</button>
        </div>
      )}
    </section>
  );
}
