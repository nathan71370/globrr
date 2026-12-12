import { useEffect, useMemo, useRef, useState } from 'react';
import { Sheet, usePhone } from '../components/Sheet.tsx';
import { nameOf, useCountryList } from '../countries.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { EXAMPLES, IDEA_ZOOM, IDEA_ZOOM_PHONE, ideaPins, ideasStore, ideaWished, PROMPT_MAX, promptOk, useIdeas, wishNoteWith } from '../ideas.ts';
import { fitBox, tripBounds } from '../map/camera.ts';
import { reducedMotion, worldZoom } from '../map/createGlobe.ts';
import { globeCamera, GlobeView, type CameraLease, type Focus } from '../map/globeView.ts';
import { replace } from '../nav.ts';
import { appStore, selectTrips, useApp } from '../store.ts';
import type { Idea } from '../types.ts';
import { useWishes, wishedCodes, wishStore } from '../wishes.ts';

const M = msgs(
  {
    title: 'Idées', panel: 'Idées', label: 'Ton envie', placeholder: 'Décris le voyage dont tu as envie : la saison, le climat, ce que tu veux faire…',
    examples: 'Exemples', excludeVisited: 'Écarter les pays déjà visités', suggest: 'Proposer', count: (n: number, max: number) => `${n} / ${max}`,
    loading: 'Je cherche des endroits qui collent à ton envie…', loadingHint: 'Ça peut prendre jusqu’à une minute.',
    results: (n: number) => (n > 1 ? `${n} idées` : `${n} idée`), forWish: (w: string) => `Pour « ${w} »`,
    when: 'Quand', plan: 'Prévoir ce voyage', wish: 'Ajouter aux envies', wished: 'Dans tes envies', planning: 'Création…',
    noIdeas: 'Aucune idée cette fois : reformule ton envie.',
    noKeyTitle: 'Une clé, et c’est parti',
    noKeyText: 'Les idées viennent d’un service d’IA, avec ta propre clé : colle-la une fois dans les réglages, elle y reste chiffrée.',
    unreadableText: 'Ta clé enregistrée ne peut plus être lue : colle-la à nouveau dans les réglages.',
    toSettings: 'Ouvrir Réglages → IA', noStep: (name: string) => `Le voyage est créé, mais l’étape « ${name} » n’a pas pu être ajoutée.`,
    retry: 'Réessayer', unavailable: 'Les idées par l’IA ne sont pas disponibles sur ce serveur.',
  },
  {
    title: 'Ideas', panel: 'Ideas', label: 'Your wish', placeholder: 'Describe the trip you feel like: the season, the weather, what you want to do…',
    examples: 'Examples', excludeVisited: 'Leave out countries already visited', suggest: 'Suggest', count: (n, max) => `${n} / ${max}`,
    loading: 'Looking for places that fit your wish…', loadingHint: 'This can take up to a minute.',
    results: (n) => (n === 1 ? '1 idea' : `${n} ideas`), forWish: (w) => `For “${w}”`,
    when: 'When', plan: 'Plan this trip', wish: 'Add to wishlist', wished: 'On your wishlist', planning: 'Creating…',
    noIdeas: 'No ideas this time: try wording your wish differently.',
    noKeyTitle: 'One key and you are set',
    noKeyText: 'Ideas come from an AI service, with your own key: paste it once in the settings, where it stays encrypted.',
    unreadableText: 'Your saved key can no longer be read: paste it again in the settings.',
    toSettings: 'Open Settings → AI', noStep: (name) => `The trip is created, but the step “${name}” could not be added.`,
    retry: 'Try again', unavailable: 'AI ideas are not available on this server.',
  },
);
type T = typeof M.fr;

/** The calm wait: the globe turns slowly under the panel, a few degrees a second. */
const TURN_DEG_PER_S = 6;
const FIT_PX = 560;
const FIT_MARGIN = 0.75;
/** The phone's sheet opens on the form (the wish comes first), and again for each answer. */
const START = {};
const FIT_MAX_ZOOM = 3.6;

/** One suggestion: what, where, why and when, with its two ways forward. */
function IdeaCard({ idea, n, country, selected, wished, busy, t, onSelect, onHover, onPlan, onWish }: {
  idea: Idea; n: number; country: string; selected: boolean; wished: boolean; busy: boolean; t: T;
  onSelect(): void; onHover(on: boolean): void; onPlan(): void; onWish(): void;
}) {
  return (
    // a mouse over the card, or the keyboard on it, colours its pin (a finger's tap chooses it instead)
    <li className="idea" data-selected={selected || undefined}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') onHover(true); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') onHover(false); }}>
      <button type="button" className="idea-main" aria-pressed={selected} onClick={onSelect}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) onHover(true); }} onBlur={() => onHover(false)}>
        <span className="idea-n" aria-hidden="true">{n}</span>
        <span className="idea-head">
          <span className="idea-place">{idea.place}</span>
          <span className="idea-country">{country}</span>
        </span>
      </button>
      <p className="idea-why">{idea.why}</p>
      {idea.when && <p className="idea-when"><span className="idea-when-label">{t.when}</span> {idea.when}</p>}
      <div className="idea-actions">
        <button type="button" className={selected ? 'btn btn-small idea-plan' : 'btn btn-quiet btn-small idea-plan'} disabled={busy} onClick={onPlan}>{busy ? t.planning : t.plan}</button>
        {wished
          ? <span className="idea-wished">{t.wished}</span>
          : <button type="button" className="btn btn-quiet btn-small idea-wish" onClick={onWish}>{t.wish}</button>}
      </div>
    </li>
  );
}

/**
 * Ideas (`#/ideas`): the member writes a wish, the AI service of their own key suggests destinations, numbered on the
 * globe beside. Hovering or choosing one colours its pin (the only coloured thing) and choosing flies to it.
 */
export function Ideas() {
  const t = useT(M);
  const lang = useLang();
  const phone = usePhone();
  const { list } = useCountryList();
  const trips = useApp(selectTrips(null));
  const mine = useWishes((s) => s.mine);
  const prompt = useIdeas((s) => s.prompt);
  const excludeVisited = useIdeas((s) => s.excludeVisited);
  const status = useIdeas((s) => s.status);
  const answer = useIdeas((s) => s.answer);
  const asked = useIdeas((s) => s.asked);
  const error = useIdeas((s) => s.error);
  const settings = useIdeas((s) => s.settings);
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const [planning, setPlanning] = useState<number | null>(null);
  const alive = useRef(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const listEl = useRef<HTMLOListElement>(null);
  const slot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    alive.current = true;
    void ideasStore.getState().loadSettings();
    void ideasStore.getState().loadLast();
    void wishStore.getState().loadMine();
    void appStore.getState().loadTrips();
    return () => { alive.current = false; };
  }, []);

  const byCode = useMemo(() => new Map((list ?? []).map((c) => [c.code, c])), [list]);
  const wishOf = useMemo(() => new Map((mine ?? []).map((w) => [w.code, w])), [mine]);
  const codes = useMemo(() => wishedCodes(mine), [mine]);
  const ideas = answer?.ideas ?? [];
  const pins = useMemo(() => ideaPins(ideas), [ideas]);
  const unreadable = !!settings?.configured && !settings.readable;
  const noKey = (!!settings && (!settings.configured || unreadable)) || error?.code === 'no_key';
  const unavailable = error?.code === 'indisponible';

  // A new answer: nothing chosen yet, and the globe frames all the ideas.
  useEffect(() => {
    setSelected(null);
    setHovered(null);
    const box = tripBounds(answer?.ideas ?? []);
    if (!box) return;
    // framed in the globe's own room, never smaller than the whole globe
    const w = slot.current?.clientWidth || FIT_PX;
    const h = slot.current?.clientHeight || FIT_PX;
    const v = fitBox(box, w * FIT_MARGIN, h * FIT_MARGIN, FIT_MAX_ZOOM);
    setFocus({ lat: v.center[1], lng: v.center[0], zoom: Math.max(v.zoom, worldZoom(w, h)) });
  }, [answer]);

  // While the service thinks, the globe turns slowly (still under reduced motion).
  useEffect(() => {
    if (status !== 'loading' || reducedMotion()) return;
    const lease: CameraLease | null = globeCamera.take?.() ?? null;
    if (!lease) return;
    lease.input(false);
    let frame = 0;
    let last = performance.now();
    const turn = (now: number) => {
      const c = lease.map.getCenter();
      lease.map.jumpTo({ center: [c.lng + ((now - last) / 1000) * TURN_DEG_PER_S, c.lat] });
      last = now;
      frame = requestAnimationFrame(turn);
    };
    frame = requestAnimationFrame(turn);
    return () => { cancelAnimationFrame(frame); lease.release(); };
  }, [status]);

  const select = (i: number) => {
    const idea = ideas[i];
    if (!idea) return;
    setSelected(i);
    setFocus({ lat: idea.lat, lng: idea.lng, zoom: phone ? IDEA_ZOOM_PHONE : IDEA_ZOOM });
  };
  // a pin clicked on the globe: its card is chosen and brought into view
  const onSelectPin = (i: number) => {
    select(i);
    listEl.current?.children[i]?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  const plan = async (i: number) => {
    const idea = ideas[i];
    if (!idea || planning !== null) return;
    setPlanning(i);
    const store = appStore.getState();
    const trip = await store.createTrip({ title: idea.place });
    const step = trip ? await store.addStep(trip.id, { name: idea.place, lat: idea.lat, lng: idea.lng }) : null;
    if (!alive.current) return;
    setPlanning(null);
    if (!trip) return; // said in a toast by the store
    if (!step) store.notify(t.noStep(idea.place));
    replace(`#/trip/${trip.id}/edit`);
  };

  // The country goes on the wishlist with the place in its note, so the list says what was wanted there.
  const wish = (idea: Idea) => {
    const store = wishStore.getState();
    const had = wishOf.get(idea.countryCode);
    if (!had) store.setWished(idea.countryCode, true);
    const note = wishNoteWith(had?.note ?? '', idea.place);
    if (note !== (had?.note ?? '')) store.setNote(idea.countryCode, note);
  };

  const ask = () => { if (promptOk(prompt) && !noKey) void ideasStore.getState().ask(); };

  let below;
  if (noKey) {
    below = (
      <div className="ideas-nokey">
        <h2>{t.noKeyTitle}</h2>
        <p>{unreadable ? t.unreadableText : t.noKeyText}</p>
        <a className="btn btn-small" href="#/settings">{t.toSettings}</a>
      </div>
    );
  } else if (status === 'loading') {
    below = (
      <div className="ideas-wait" role="status" aria-live="polite">
        <p>{t.loading}</p>
        <p className="muted">{t.loadingHint}</p>
      </div>
    );
  } else if (status === 'failed' && error) {
    below = (
      <div className="ideas-error" role="alert">
        <p>{unavailable ? t.unavailable : error.message}</p>
        {!unavailable && error.code !== 'blocked' && <button type="button" className="btn btn-quiet btn-small" onClick={ask}>{t.retry}</button>}
      </div>
    );
  } else if (answer) {
    below = (
      <section className="ideas-results" aria-label={t.results(ideas.length)}>
        <p className="ideas-for">
          {ideas.length > 0 && <b>{t.results(ideas.length)}</b>}
          {asked && <span className="muted">{t.forWish(asked)}</span>}
        </p>
        {answer.note && <p className="ideas-note">{answer.note}</p>}
        {ideas.length === 0 && !answer.note && <p className="muted">{t.noIdeas}</p>}
        <ol ref={listEl} className="ideas-list">
          {ideas.map((idea, i) => {
            const c = byCode.get(idea.countryCode);
            return (
              <IdeaCard key={`${idea.countryCode}|${idea.place}`} idea={idea} n={i + 1} country={c ? nameOf(c, lang) : idea.countryCode}
                selected={selected === i} wished={ideaWished(wishOf.get(idea.countryCode), idea.place) || (wishOf.has(idea.countryCode) && wishNoteWith(wishOf.get(idea.countryCode)!.note, idea.place) === wishOf.get(idea.countryCode)!.note.trim())} busy={planning === i} t={t}
                onSelect={() => select(i)} onHover={(on) => setHovered((h) => (on ? i : h === i ? null : h))}
                onPlan={() => void plan(i)} onWish={() => wish(idea)} />
            );
          })}
        </ol>
      </section>
    );
  }

  const chosen = selected !== null ? ideas[selected] : undefined;
  const chosenCountry = chosen ? (byCode.get(chosen.countryCode) ? nameOf(byCode.get(chosen.countryCode)!, lang) : chosen.countryCode) : '';
  const tooLong = prompt.trim().length > PROMPT_MAX;
  return (
    <div className="home ideas" data-status={status}>
      <Sheet phone={phone} lowerKey={selected} raiseKey={answer ?? START} label={t.panel}>
        {/* phone: the lowered sheet shows the idea on the globe above everything else */}
        {phone && chosen && (
          <p className="ideas-chosen"><span className="idea-n" aria-hidden="true">{(selected ?? 0) + 1}</span><b>{chosen.place}</b><span className="muted">{chosenCountry}</span></p>
        )}
        <header className="panel-head">
          <h1>{t.title}</h1>
        </header>
        {noKey ? below : <div className="ideas-ask">
          <label className="field-label" htmlFor="ideas-prompt">{t.label}</label>
          <textarea
            ref={field} id="ideas-prompt" className="field ideas-prompt" rows={4} maxLength={PROMPT_MAX + 50} value={prompt} placeholder={t.placeholder}
            aria-invalid={tooLong || undefined} disabled={status === 'loading'}
            onChange={(e) => ideasStore.getState().setPrompt(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ask(); } }}
          />
          {!answer && status !== 'loading' && <div className="ideas-chips" role="group" aria-label={t.examples}>
            {EXAMPLES[lang].map((ex) => (
              <button key={ex} type="button" className="ideas-chip" onClick={() => { ideasStore.getState().setPrompt(ex); field.current?.focus(); }}>{ex}</button>
            ))}
          </div>}
          <div className="ideas-go-row">
            <label className="draw-check">
              <input type="checkbox" checked={excludeVisited} disabled={status === 'loading'} onChange={(e) => ideasStore.getState().setExcludeVisited(e.target.checked)} />
              <span className="draw-check-box" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
              {t.excludeVisited}
            </label>
            {tooLong && <span className="imp-problem">{t.count(prompt.trim().length, PROMPT_MAX)}</span>}
          </div>
          <button type="button" className="btn ideas-go" disabled={!promptOk(prompt) || status === 'loading'} onClick={ask}>{t.suggest}</button>
        </div>}
        {!noKey && below}
      </Sheet>
      <GlobeView owner={null} trips={trips} selectedId={null} focus={focus} wished={codes} pins={pins} pinSelected={hovered ?? selected}
        onSelectTrip={() => {}} onSelectStep={() => {}} onSelectPin={onSelectPin} />
      <div ref={slot} className="globe-slot" />
    </div>
  );
}
