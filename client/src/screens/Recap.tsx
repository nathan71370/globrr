import { useEffect, useMemo, useRef, useState } from 'react';
import { nameOf, useCountryList } from '../countries.ts';
import { count } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { replace } from '../nav.ts';
import { recapOf, recapYears } from '../recap.ts';
import { drawRecap, RECAP_H, RECAP_W, type RecapTexts } from '../recapImage.ts';
import { appStore, selectTrips, selectTripsFailed, useApp, useMe } from '../store.ts';

const M = msgs(
  {
    back: 'Mon globe', loading: 'Chargement des voyages', failed: 'Les voyages n’ont pas pu être chargés.', retry: 'Réessayer',
    empty: 'Rien à raconter pour l’instant : la rétrospective se remplit avec tes voyages datés, faits ou en cours.',
    years: 'Année', heading: 'Mon année en voyages', countries: (_n: number) => 'pays', trips: (n: number) => (n > 1 ? 'voyages' : 'voyage'),
    longest: 'Plus long voyage', days: (n: number) => (n > 1 ? `${n} jours` : '1 jour'), more: (n: number) => `+${n}`,
    share: 'Partager l’image', download: 'Télécharger l’image', file: (year: number) => `globrr-retrospective-${year}.png`,
    alt: (year: number, c: number, tr: number, km: string) => `Rétrospective ${year} : ${c} pays, ${tr} voyage${tr > 1 ? 's' : ''}, ${km} km.`,
    altLongest: (title: string, detail: string) => ` Plus long voyage : ${title}, ${detail}.`,
  },
  {
    back: 'My globe', loading: 'Loading trips', failed: 'The trips could not be loaded.', retry: 'Try again',
    empty: 'Nothing to tell yet: the year in review fills up with your dated trips, made or under way.',
    years: 'Year', heading: 'My year of travel', countries: (n) => (n === 1 ? 'country' : 'countries'), trips: (n) => (n === 1 ? 'trip' : 'trips'),
    longest: 'Longest trip', days: (n) => (n === 1 ? '1 day' : `${n} days`), more: (n) => `+${n}`,
    share: 'Share the picture', download: 'Download the picture', file: (year) => `globrr-year-in-review-${year}.png`,
    alt: (year, c, tr, km) => `${year} in review: ${c} ${c === 1 ? 'country' : 'countries'}, ${tr} ${tr === 1 ? 'trip' : 'trips'}, ${km} km.`,
    altLongest: (title, detail) => ` Longest trip: ${title}, ${detail}.`,
  },
);

const pngOf = (canvas: HTMLCanvasElement): Promise<Blob | null> => new Promise((done) => canvas.toBlob(done, 'image/png'));

/** One's year in review: countries, kilometres and the longest trip of a year, as a picture to share. */
export function Recap({ year: asked }: { year: number | null }) {
  const t = useT(M);
  const lang = useLang();
  const me = useMe();
  const trips = useApp(selectTrips(null));
  const failed = useApp(selectTripsFailed(null));
  const { byCode } = useCountryList();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [canShare, setCanShare] = useState(false);
  useEffect(() => { void appStore.getState().loadTrips(); }, []);

  const years = useMemo(() => (trips ? recapYears(trips) : []), [trips]);
  const year = asked !== null && years.includes(asked) ? asked : years[0] ?? null;
  const recap = useMemo(() => (trips && year !== null ? recapOf(trips, year) : null), [trips, year]);
  const texts = useMemo((): RecapTexts | null => {
    if (!recap) return null;
    const l = recap.longest;
    return {
      pseudo: me.pseudo, heading: t.heading,
      figures: [[count(recap.countries.length), t.countries(recap.countries.length)], [count(recap.trips), t.trips(recap.trips)], [count(recap.km), 'km']],
      longestLabel: t.longest, longestTitle: l?.title ?? null, longestDetail: l ? `${t.days(l.days)} · ${count(l.km)} km` : null,
      countries: recap.countries.map((code) => { const k = byCode.get(code); return k ? nameOf(k, lang) : code; }).sort((a, b) => a.localeCompare(b, lang)),
      more: t.more,
    };
  }, [recap, t, lang, byCode, me.pseudo]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !recap || !texts) return;
    let live = true;
    const css = getComputedStyle(document.documentElement);
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    const style = { display: v('--display', 'sans-serif'), body: v('--body', 'sans-serif'), accent: v('--score', '#f5b921'), accentInk: v('--score-ink', '#111111') };
    const paint = () => { const g = el.getContext('2d'); if (live && g) drawRecap(g, recap, texts, style); };
    paint(); // at once with what is loaded, again when the fonts of the picture are in
    void Promise.all([document.fonts.load(`800 100px ${style.display}`), document.fonts.load(`700 100px ${style.display}`), document.fonts.load(`600 40px ${style.body}`), document.fonts.load(`500 40px ${style.body}`)]).then(paint, () => {});
    // sharing a file is offered where the device can do it (phones mostly)
    void pngOf(el).then((blob) => {
      if (!live || !blob) return;
      try { setCanShare(!!navigator.canShare?.({ files: [new File([blob], t.file(recap.year), { type: 'image/png' })] })); } catch { setCanShare(false); }
    });
    return () => { live = false; };
  }, [recap, texts]);

  const share = async () => {
    const el = canvas.current;
    const blob = el && recap ? await pngOf(el) : null;
    if (!blob || !recap) return;
    // a share sheet closed by the person is not an error
    try { await navigator.share({ files: [new File([blob], t.file(recap.year), { type: 'image/png' })], title: `Globrr ${recap.year}` }); } catch { /* cancelled */ }
  };
  const download = async () => {
    const el = canvas.current;
    const blob = el && recap ? await pngOf(el) : null;
    if (!blob || !recap) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = t.file(recap.year);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const back = <a className="back" href="#/"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>;
  if (failed && !trips) return <div className="recap">{back}<div className="panel-empty"><p>{t.failed}</p><button type="button" className="btn btn-quiet" onClick={() => appStore.getState().loadTrips()}>{t.retry}</button></div></div>;
  if (!trips) return <div className="recap">{back}<p className="muted" aria-busy="true">{t.loading}</p></div>;
  if (!recap || !texts) return <div className="recap">{back}<p className="muted recap-empty">{t.empty}</p></div>;

  const l = recap.longest;
  const alt = t.alt(recap.year, recap.countries.length, recap.trips, count(recap.km)) + (l && texts.longestDetail ? t.altLongest(l.title, texts.longestDetail) : '');
  return (
    <div className="recap">
      {back}
      {years.length > 1 && (
        <div className="chips recap-years" role="group" aria-label={t.years}>
          {years.map((y) => <button key={y} type="button" className="chip" aria-pressed={y === recap.year} onClick={() => replace(`#/recap/${y}`)}>{y}</button>)}
        </div>
      )}
      <canvas ref={canvas} className="recap-picture" width={RECAP_W} height={RECAP_H} role="img" aria-label={alt} />
      <div className="recap-actions">
        {canShare && <button type="button" className="btn" onClick={share}>{t.share}</button>}
        <button type="button" className={canShare ? 'btn btn-quiet' : 'btn'} onClick={download}>{t.download}</button>
      </div>
    </div>
  );
}
