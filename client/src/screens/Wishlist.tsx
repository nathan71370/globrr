import { memo, useEffect, useMemo, useState } from 'react';
import { Sheet, usePhone } from '../components/Sheet.tsx';
import { DieIcon } from '../components/DieIcon.tsx';
import { byContinent, CONTINENTS, nameOf, searchCountries, useCountryList } from '../countries.ts';
import { count } from '../format.ts';
import { msgs, useLang, useT, type Lang } from '../i18n.ts';
import { fitBox } from '../map/camera.ts';
import { GlobeView, type Focus } from '../map/globeView.ts';
import { countryTints } from '../map/layers.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { CountryInfo, Wish } from '../types.ts';
import { useWishes, wishedCodes, wishStore } from '../wishes.ts';

const M = msgs(
  {
    title: 'Mes envies', panel: 'Envies', draw: 'Au hasard', search: 'Chercher un pays', clear: 'Effacer la recherche',
    countries: (_n: number) => 'pays dans ta liste', none: 'Coche les pays qui te font rêver : ils se teintent sur ton globe.',
    myList: 'Ma liste', visited: 'déjà visité', notePlaceholder: 'Une note ? (facultatif)', noteLabel: (name: string) => `Note pour ${name}`,
    noMatch: (q: string) => `Aucun pays ne correspond à « ${q} ».`, loading: 'Chargement des pays', failed: 'La liste n’a pas pu être chargée.', retry: 'Réessayer',
    wishedIn: (n: number) => (n > 1 ? `${n} cochés` : `${n} coché`),
  },
  {
    title: 'My wishlist', panel: 'Wishlist', draw: 'Pick for me', search: 'Search a country', clear: 'Clear the search',
    countries: (n) => (n === 1 ? 'country on your list' : 'countries on your list'), none: 'Tick the countries you dream of: they light up on your globe.',
    myList: 'My list', visited: 'visited', notePlaceholder: 'A note? (optional)', noteLabel: (name) => `Note for ${name}`,
    noMatch: (q) => `No country matches “${q}”.`, loading: 'Loading countries', failed: 'The list could not be loaded.', retry: 'Try again',
    wishedIn: (n) => `${n} ticked`,
  },
);
type T = typeof M.fr;

const NOTE_MAX = 200;
const LOOK_MAX_ZOOM = 5;

/** A wish's note, edited in place: saved on leaving the field or Enter, Escape puts it back. */
function NoteField({ wish, name, t }: { wish: Wish; name: string; t: T }) {
  const [draft, setDraft] = useState(wish.note);
  useEffect(() => { setDraft(wish.note); }, [wish.note]);
  const save = () => { const v = draft.trim(); if (v !== wish.note) wishStore.getState().setNote(wish.code, v); };
  return (
    <input
      className="wish-note" value={draft} maxLength={NOTE_MAX} placeholder={t.notePlaceholder} aria-label={t.noteLabel(name)} enterKeyHint="done"
      onChange={(e) => setDraft(e.target.value)} onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setDraft(wish.note); e.stopPropagation(); }
      }}
    />
  );
}

type RowProps = { c: CountryInfo; lang: Lang; wished: boolean; visited: boolean; wish?: Wish; t: T; onAdd(c: CountryInfo): void };
const Row = memo(function Row({ c, lang, wished, visited, wish, t, onAdd }: RowProps) {
  const name = nameOf(c, lang);
  return (
    <li className="wish-item" data-wished={wished || undefined}>
      <label className="wish-row">
        <input type="checkbox" className="wish-box" checked={wished} onChange={(e) => {
          wishStore.getState().setWished(c.code, e.target.checked);
          if (e.target.checked) onAdd(c);
        }} />
        <span className="wish-tick" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
        <span className="wish-name">{name}</span>
        {visited && <span className="wish-visited">{t.visited}</span>}
      </label>
      {wish && <NoteField wish={wish} name={name} t={t} />}
    </li>
  );
});

/**
 * The wishlist: every country of the bundled list to tick, by continent, with a search; the ticked ones on top
 * with an optional note, and lightly tinted on the globe beside. The way to the draw sits in the header.
 */
export function Wishlist() {
  const t = useT(M);
  const lang = useLang();
  const phone = usePhone();
  const { list } = useCountryList();
  const failedList = useWishes((s) => s.countriesFailed);
  const mine = useWishes((s) => s.mine);
  const trips = useApp(selectTrips(null));
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState<Focus>(null);

  useEffect(() => { void wishStore.getState().loadMine(); void appStore.getState().loadTrips(); }, []);
  const codes = useMemo(() => wishedCodes(mine), [mine]);
  const wishedSet = useMemo(() => new Set(codes), [codes]);
  const visited = useMemo(() => new Set(countryTints(trips ?? []).visited), [trips]);
  const groups = useMemo(() => (list ? byContinent(list, lang) : []), [list, lang]);
  const found = useMemo(() => (list && q.trim() ? searchCountries(list, q, lang) : null), [list, q, lang]);
  const byCode = useMemo(() => new Map((list ?? []).map((c) => [c.code, c])), [list]);
  const myList = useMemo(() => (mine ?? []).map((w) => ({ w, c: byCode.get(w.code) })).filter((x): x is { w: Wish; c: CountryInfo } => !!x.c), [mine, byCode]);

  // Adding a country: the globe turns to it, so the tint can be seen arriving.
  const onAdd = useMemo(() => (c: CountryInfo) => {
    const v = fitBox(c.box, 520, 520, LOOK_MAX_ZOOM);
    setFocus({ lat: v.center[1], lng: v.center[0], zoom: v.zoom });
  }, []);
  const row = (c: CountryInfo, withNote = false) => (
    <Row key={c.code} c={c} lang={lang} wished={wishedSet.has(c.code)} visited={visited.has(c.code)} wish={withNote ? mine?.find((w) => w.code === c.code) : undefined} t={t} onAdd={onAdd} />
  );

  let content;
  if (!list) {
    content = failedList
      ? <div className="panel-empty"><p>{t.failed}</p><button type="button" className="btn btn-quiet" onClick={() => wishStore.getState().loadCountryList()}>{t.retry}</button></div>
      : <p className="muted panel-loading" aria-busy="true">{t.loading}</p>;
  } else if (found) {
    content = found.length
      ? <ul className="wish-list">{found.map((c) => row(c))}</ul>
      : <p className="muted wish-empty">{t.noMatch(q.trim())}</p>;
  } else {
    content = (
      <>
        {myList.length > 0 && (
          <section className="wish-group wish-mine" aria-label={t.myList}>
            <h2 className="wish-group-title">{t.myList}</h2>
            <ul className="wish-list">{myList.map(({ c }) => row(c, true))}</ul>
          </section>
        )}
        {groups.map((g) => {
          const ticked = g.countries.filter((c) => wishedSet.has(c.code)).length;
          return (
            <section key={g.continent} className="wish-group" aria-label={CONTINENTS[g.continent]?.[lang] ?? g.continent}>
              <h2 className="wish-group-title">
                {CONTINENTS[g.continent]?.[lang] ?? g.continent}
                {ticked > 0 && <span className="count">{t.wishedIn(ticked)}</span>}
              </h2>
              <ul className="wish-list">{g.countries.map((c) => row(c))}</ul>
            </section>
          );
        })}
      </>
    );
  }

  return (
    <div className="home wishlist">
      {/* ticking never lowers the sheet on a phone: the list stays under the thumb while the globe turns behind */}
      <Sheet phone={phone} lowerKey={null} label={t.panel} keepScroll>
        <header className="panel-head">
          <h1>{t.title}</h1>
          <a className="btn btn-small draw-entry" href="#/draw"><DieIcon />{t.draw}</a>
        </header>
        <p className="stats wish-stats">
          {codes.length ? <span><b>{count(codes.length)}</b> {t.countries(codes.length)}</span> : <span className="wish-hint">{t.none}</span>}
        </p>
        <div className="search-box wish-search">
          <svg className="search-icon" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="m13.2 13.2 3.8 3.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          <input type="search" className="field search-input" value={q} placeholder={t.search} aria-label={t.search} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && q) { setQ(''); e.stopPropagation(); } }} />
          {q && <button type="button" className="wish-search-clear" aria-label={t.clear} onClick={() => setQ('')}><svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></button>}
        </div>
        {content}
      </Sheet>
      <GlobeView owner={null} trips={trips} selectedId={null} focus={focus} wished={codes} onSelectTrip={() => {}} onSelectStep={() => {}} />
      <div className="globe-slot" />
    </div>
  );
}
