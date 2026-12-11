import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePhone } from '../components/Sheet.tsx';
import { DieIcon } from '../components/DieIcon.tsx';
import { nameOf, useCountryList } from '../countries.ts';
import { candidates, cryptoInt, pickCountry, type DrawSource } from '../draw.ts';
import { count } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { runDraw, type DrawRun, type Pad } from '../map/drawRun.ts';
import { globeCamera, globeView, GlobeView, type CameraLease } from '../map/globeView.ts';
import { countryTints } from '../map/layers.ts';
import { replace } from '../nav.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { CountryInfo } from '../types.ts';
import { useWishes, wishedCodes, wishStore } from '../wishes.ts';
import { DrawReveal } from './DrawReveal.tsx';

const M = msgs(
  {
    back: 'Globe', kicker: 'Tirage au sort', title: 'Où partir ?', from: 'Piocher dans', mine: 'Mes envies', all: 'Tous les pays',
    withoutVisited: 'Sans les pays déjà visités', inPlay: (_n: number) => 'pays en lice', spin: 'Faire tourner le globe',
    emptyWishes: 'Ta liste d’envies est vide.', addWishes: 'Ajouter des pays', useAll: 'Piocher dans tous les pays',
    allVisited: 'Tu as déjà visité tous ces pays. Bravo !', includeVisited: 'Inclure les pays visités', loading: 'Chargement',
    skip: 'Passer l’animation', skipHint: (touch: boolean) => (touch ? 'Touche pour passer' : 'Clic ou Échap pour passer'),
    failed: 'La liste des pays n’a pas pu être chargée.', retry: 'Réessayer',
    announce: (name: string) => `Le hasard a choisi : ${name}`, noStep: (name: string) => `Le voyage « ${name} » est créé, mais sans sa première étape : ajoute-la dans l’éditeur.`,
  },
  {
    back: 'Globe', kicker: 'Random draw', title: 'Where to next?', from: 'Pick from', mine: 'My wishlist', all: 'All countries',
    withoutVisited: 'Leave out countries I have visited', inPlay: (n) => (n === 1 ? 'country in play' : 'countries in play'), spin: 'Spin the globe',
    emptyWishes: 'Your wishlist is empty.', addWishes: 'Add countries', useAll: 'Pick from all countries',
    allVisited: 'You have been to every one of them. Well done!', includeVisited: 'Include visited countries', loading: 'Loading',
    skip: 'Skip the animation', skipHint: (touch) => (touch ? 'Tap to skip' : 'Click or Esc to skip'),
    failed: 'The country list could not be loaded.', retry: 'Try again',
    announce: (name) => `Chance picked: ${name}`, noStep: (name) => `The trip “${name}” is created, without its first step: add it in the editor.`,
  },
);
type T = typeof M.fr;
type Phase = 'setup' | 'spinning' | 'result';

/** Dev builds only: `#/draw?force=VA&hold=3000` draws that country and stops the run on that moment (browser checks). */
function devParams(): { force: string | null; hold: number | null } {
  if (!import.meta.env.DEV) return { force: null, hold: null };
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const hold = q.get('hold');
  return { force: q.get('force'), hold: hold ? Number(hold) : null };
}

/** Room the name and the buttons take at the end; the country lands in what is left. */
function landPad(phone: boolean, inset: Pad): Pad {
  return phone
    ? { top: 64, right: 0, bottom: Math.max(inset.bottom, 292), left: 0 }
    : { top: 48, right: 40, bottom: 250, left: navWidth() + 40 };
}

/** Room the setup card takes on the left of a wide screen (= --panel-w). */
const SETUP_PX = 372;
/** On a wide screen the stage runs under the side menu (index.css), so the map's left padding counts it too. */
const navWidth = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-w')) || 0;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Setup({ t, source, setSource, withoutVisited, setWithoutVisited, wishCount, allCount, inPlay, ready, failed, onSpin }: {
  t: T; source: DrawSource; setSource(s: DrawSource): void; withoutVisited: boolean; setWithoutVisited(v: boolean): void;
  wishCount: number; allCount: number; inPlay: number; ready: boolean; failed: boolean; onSpin(): void;
}) {
  const emptyWishes = ready && source === 'wishlist' && wishCount === 0;
  return (
    <section className="draw-card" aria-labelledby="draw-title">
      <a className="back" href="#/"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>{t.back}</a>
      <p className="kicker">{t.kicker}</p>
      <h1 id="draw-title" className="draw-title">{t.title}</h1>
      <div className="draw-field">
        <span className="field-label" id="draw-from">{t.from}</span>
        <div className="draw-source" role="radiogroup" aria-labelledby="draw-from" data-at={source}>
          {(['wishlist', 'all'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={source === s} onClick={() => setSource(s)}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setSource(s === 'all' ? 'wishlist' : 'all'); (e.currentTarget.parentElement?.querySelector(`[aria-checked=false]`) as HTMLElement | null)?.focus(); } }}
              tabIndex={source === s ? 0 : -1}>
              <span>{s === 'wishlist' ? t.mine : t.all}</span>
              <span className="draw-source-n">{ready ? count(s === 'wishlist' ? wishCount : allCount) : '·'}</span>
            </button>
          ))}
        </div>
      </div>
      <label className="draw-check">
        <input type="checkbox" checked={withoutVisited} onChange={(e) => setWithoutVisited(e.target.checked)} />
        <span className="draw-check-box" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
        {t.withoutVisited}
      </label>
      {failed ? (
        <div className="draw-note"><p>{t.failed}</p><button type="button" className="btn btn-quiet btn-small" onClick={() => wishStore.getState().loadCountryList()}>{t.retry}</button></div>
      ) : emptyWishes ? (
        <div className="draw-note">
          <p>{t.emptyWishes}</p>
          <div className="draw-note-actions"><a className="btn btn-quiet btn-small" href="#/wishlist">{t.addWishes}</a><button type="button" className="link" onClick={() => setSource('all')}>{t.useAll}</button></div>
        </div>
      ) : ready && inPlay === 0 ? (
        <div className="draw-note">
          <p>{t.allVisited}</p>
          <button type="button" className="link" onClick={() => setWithoutVisited(false)}>{t.includeVisited}</button>
        </div>
      ) : (
        <p className="draw-count" aria-live="polite">{ready ? <><b>{count(inPlay)}</b> {t.inPlay(inPlay)}</> : <span className="muted">{t.loading}</span>}</p>
      )}
      <button type="button" className="btn draw-go" disabled={!ready || inPlay === 0} onClick={onSpin}><DieIcon size={20} />{t.spin}</button>
    </section>
  );
}

/**
 * The random draw (`#/draw`): pick where chance may go, then the planet spins, slows and the camera descends on the
 * country decided before the first frame. The globe is the session's one map, borrowed through `globeCamera`.
 */
export function Draw() {
  const t = useT(M);
  const lang = useLang();
  const phone = usePhone();
  const { list, byCode } = useCountryList();
  const countriesFailed = useWishes((s) => s.countriesFailed);
  const mine = useWishes((s) => s.mine);
  const trips = useApp(selectTrips(null));
  const [source, setSource] = useState<DrawSource>('wishlist');
  const [withoutVisited, setWithoutVisited] = useState(true);
  const [phase, setPhase] = useState<Phase>('setup');
  const [drawn, setDrawn] = useState<CountryInfo | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [veil, setVeil] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = useRef<DrawRun | null>(null);
  const lease = useRef<CameraLease | null>(null);
  /** leaving for the trip just planned: the camera stays (the editor flies to it) */
  const keepCamera = useRef(false);
  const alive = useRef(true);
  const skipBtn = useRef<HTMLButtonElement>(null);
  /** said by the screen reader once the name is in (the live region is always there, so it is heard) */
  const [said, setSaid] = useState('');

  useEffect(() => { void wishStore.getState().loadMine(); void appStore.getState().loadTrips(); }, []);
  const codes = useMemo(() => wishedCodes(mine), [mine]);
  const visited = useMemo(() => countryTints(trips ?? []).visited, [trips]);
  const ready = !!list && mine !== null && trips !== null;
  const pool = useMemo(() => (list ? candidates({ source, countries: list, wishes: codes, visited, withoutVisited }) : []), [list, source, codes, visited, withoutVisited]);
  const allCount = useMemo(() => (list ? candidates({ source: 'all', countries: list, wishes: [], visited: [], withoutVisited: false }).length : 0), [list]);
  const wishCount = useMemo(() => (list ? candidates({ source: 'wishlist', countries: list, wishes: codes, visited: [], withoutVisited: false }).length : 0), [list, codes]);

  // While the globe spins the interface melts away (nav and tools fade, see draw.css); it comes back for the result.
  useEffect(() => {
    const root = document.documentElement;
    if (phase === 'setup') delete root.dataset.draw; else root.dataset.draw = phase;
    // reduced motion: the globe fades out, the camera jumps under the veil, it fades back in
    if (veil) root.dataset.drawVeil = ''; else delete root.dataset.drawVeil;
    return () => { delete root.dataset.draw; delete root.dataset.drawVeil; };
  }, [phase, veil]);

  // Leaving the screen, mid-spin or not: the run stops, the camera and the input come back.
  useEffect(() => () => {
    alive.current = false;
    run.current?.cancel();
    run.current = null;
    lease.current?.release(keepCamera.current ? undefined : { restore: 'jump' });
    lease.current = null;
  }, []);

  const spin = useCallback(() => {
    if (!list) return;
    const dev = devParams();
    const previous = drawn?.code ?? null;
    const code = (dev.force && byCode.has(dev.force) ? dev.force : null) ?? pickCountry(pool, cryptoInt, previous);
    const country = code ? byCode.get(code) : undefined;
    if (!country) return;
    run.current?.cancel();
    lease.current ??= globeCamera.take?.() ?? null;
    const l = lease.current;
    l?.input(false);
    setDrawn(country);
    setRevealed(false);
    setSaid('');
    setPhase('spinning');
    // the previous country fades out while the globe turns away from it
    const old = previous ? byCode.get(previous) : undefined;
    globeView.setState({ quiet: true, highlight: old ? { code: old.code, lit: false, point: old.point, box: old.box } : null });
    const reduced = reducedMotion();
    const steps = {
      onLight: () => globeView.setState({ highlight: { code: country.code, lit: true, point: country.point, box: country.box } }),
      onReveal: () => { setRevealed(true); setSaid(t.announce(nameOf(country, lang))); },
      // landed: the result can be turned and zoomed around (the outline stays lit)
      onDone: () => { run.current = null; setPhase('result'); setVeil(false); lease.current?.input(true); },
    };
    if (!l) { steps.onLight(); steps.onReveal(); steps.onDone(); return; } // no map yet: the result alone
    if (reduced) setVeil(true);
    const box = l.map.getContainer();
    const view = { width: box.clientWidth, height: box.clientHeight };
    run.current = runDraw(l, view, country.box, landPad(phone, l.inset), reduced, steps, dev.hold);
  }, [list, byCode, pool, drawn, phone, t, lang]);

  const skip = useCallback(() => run.current?.skip(), []);
  // the keyboard follows the story: on the skip button while it spins (the reveal moves it to the main action)
  useEffect(() => { if (phase === 'spinning') skipBtn.current?.focus({ preventScroll: true }); }, [phase]);
  useEffect(() => {
    if (phase === 'result') {
      // Escape on the result goes back to the options
      const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); backToSetup(); } };
      window.addEventListener('keydown', esc);
      return () => window.removeEventListener('keydown', esc);
    }
    if (phase !== 'spinning') return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); skip(); } };
    // a hidden tab gets no frames: it comes back to the result rather than a frozen globe
    const hidden = () => { if (document.hidden) skip(); };
    window.addEventListener('keydown', esc);
    document.addEventListener('visibilitychange', hidden);
    return () => { window.removeEventListener('keydown', esc); document.removeEventListener('visibilitychange', hidden); };
  }, [phase, skip, drawn]);

  function backToSetup() {
    globeView.setState({ highlight: drawn ? { code: drawn.code, lit: false, point: drawn.point, box: drawn.box } : null, quiet: false });
    // the globe makes room for the card again
    const l = lease.current;
    if (l) l.map.easeTo({ padding: l.inset, duration: 700 });
    setPhase('setup');
  }

  const plan = async () => {
    if (!drawn || busy) return;
    setBusy(true);
    const name = nameOf(drawn, lang);
    const store = appStore.getState();
    const trip = await store.createTrip({ title: name });
    const step = trip ? await store.addStep(trip.id, { name, lat: drawn.point[1], lng: drawn.point[0] }) : null;
    if (!alive.current) return; // left meanwhile: the trip is in the list, nothing to open
    setBusy(false);
    if (!trip) return; // said in a toast by the store
    // the trip exists: open it even without its step (never an orphan), and say what is missing
    if (!step) store.notify(t.noStep(name));
    keepCamera.current = true;
    replace(`#/trip/${trip.id}/edit`);
  };

  return (
    <div className="draw" data-phase={phase}>
      {/* the whole main area, the globe kept clear of the setup card (on a wide screen) until it spins */}
      <GlobeView owner={null} trips={trips} selectedId={null} focus={null} wished={codes} full insetLeft={(phone ? 0 : navWidth()) + SETUP_PX} onSelectTrip={() => {}} onSelectStep={() => {}} />
      {phase !== 'result' && (
        <div className="draw-setup" data-gone={phase === 'spinning' || undefined} inert={phase === 'spinning'}><Setup t={t} source={source} setSource={setSource} withoutVisited={withoutVisited} setWithoutVisited={setWithoutVisited}
          wishCount={wishCount} allCount={allCount} inPlay={pool.length} ready={ready} failed={countriesFailed && !list} onSpin={spin} /></div>
      )}
      <div className="draw-scrim" aria-hidden="true" />
      <p className="sr" role="status" aria-live="polite">{said}</p>
      {phase === 'spinning' && (
        <button ref={skipBtn} type="button" className="draw-skip" onClick={skip} aria-label={t.skip}>
          <span className="draw-skip-hint" aria-hidden="true">{t.skipHint(phone)}</span>
        </button>
      )}
      {drawn && revealed && (
        <DrawReveal key={drawn.code} country={drawn} wished={codes.includes(drawn.code)} final={phase === 'result'} busy={busy}
          canAgain={pool.length > 1 || (pool.length === 1 && pool[0] !== drawn.code)}
          onPlan={plan} onAgain={spin} onWish={() => wishStore.getState().setWished(drawn.code, true)} onOptions={backToSetup} />
      )}
    </div>
  );
}
