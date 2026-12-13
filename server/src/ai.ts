// AI ideas: a member describes a trip in a sentence, their own AI service suggests destinations.
//
// The key is set per account (Settings → AI), kept encrypted (ai/keyBox.ts) and never sent back: the API only says
// that one is set and how it ends. It is opened for one request at a time and handed to that request's client only.
// The model gets the wish, the interface language, today's date and country codes (visited, wished): nothing else
// of the member's trips. The last answer of each member is kept (with its wish) so it is still there when the app is
// opened again; the next answer replaces it.
import type { Context, Hono } from 'hono';
import { body, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { todayOf } from './dates.ts';
import { langOf, m, say, type Msg } from './i18n.ts';
import { rateLimit } from './rateLimit.ts';
import { statsOf } from './stats.ts';
import { bad, guard, has, tripsOf } from './trips.ts';
import type { SafeFetch } from './albums/safeFetch.ts';
import { anthropicProvider, type AnthropicFactory } from './ai/anthropic.ts';
import type { KeyBox } from './ai/keyBox.ts';
import { openAiProvider } from './ai/openai.ts';
import { AiFailure, providerOfKey, type Provider } from './ai/provider.ts';
import { MAX_ITINERARY_DAYS } from './ai/prompt.ts';
import { cleanIdeas, cleanItinerary } from './ai/validate.ts';
import { countryByCode } from './countries.ts';
import type { AiError, AiProvider, AiSettings, IdeasAnswer, ItineraryAnswer, LastIdeas } from './types.ts';

/** How the server keeps the keys and reaches the services. `providers` replaces a provider outright (tests). */
export type AiOptions = { box: KeyBox; fetch: SafeFetch; anthropic?: AnthropicFactory; providers?: Partial<Record<AiProvider, Provider>> };

const REQUESTS_PER_HOUR = 30;
const HOUR_MS = 60 * 60_000;
/** A key is printable ASCII without spaces (anything that can go in a header), 20 to 300 characters. */
const KEY_SHAPE = /^[\x21-\x7e]{20,300}$/;
const MODEL_SHAPE = /^[\x21-\x7e]{1,100}$/;
const MAX_URL = 300;
const PROMPT = { min: 3, max: 500 };
/** Refused before reaching any service (a private address): the request is given back. Anything the service saw counts. */
const REFUNDED = new Set<AiError>(['blocked']);

const ERRORS: Record<AiError, Msg> = {
  no_key: m('Ajoute la clé de ton service d’IA dans Réglages → IA pour recevoir des idées.', 'Add your AI service key in Settings → AI to get ideas.'),
  bad_key: m('Ton service d’IA refuse cette clé : vérifie-la, ou colles-en une nouvelle dans Réglages → IA.', 'Your AI service refuses this key: check it, or paste a new one in Settings → AI.'),
  bad_model: m('Le service a refusé ce modèle ou cette demande : vérifie le nom du modèle dans Réglages → IA.', 'The service refused this model or request: check the model name in Settings → AI.'),
  quota: m('Ton service d’IA dit que le quota de cette clé est atteint : réessaie plus tard.', 'Your AI service says this key has reached its quota: try again later.'),
  refused: m('Le modèle a refusé de répondre à cette demande : formule-la autrement.', 'The model declined this request: try wording it differently.'),
  unreachable: m('Ton service d’IA n’a pas répondu (panne ou adresse erronée) : réessaie dans un moment.', 'Your AI service did not answer (outage or wrong address): try again in a moment.'),
  blocked: m('Cette adresse de service est sur un réseau privé : l’administrateur de Globrr doit l’autoriser (PHOTO_ALLOWED_HOSTS).', 'This service address is on a private network: the Globrr administrator must allow it (PHOTO_ALLOWED_HOSTS).'),
  invalid_answer: m('Le modèle a répondu dans un format inattendu : réessaie, ou choisis un autre modèle.', 'The model answered in an unexpected format: try again, or pick another model.'),
};
const UNREADABLE = m('Ta clé enregistrée ne peut plus être lue (le secret du serveur a changé) : colle-la à nouveau dans Réglages → IA.', 'Your saved key can no longer be read (the server’s secret changed): paste it again in Settings → AI.');
const STATUS: Record<AiError, 409 | 502> = { no_key: 409, bad_key: 502, bad_model: 502, quota: 502, refused: 502, unreachable: 502, blocked: 502, invalid_answer: 502 };

type Row = { user_id: number; provider: AiProvider; key_cipher: Uint8Array; key_last4: string; base_url: string | null; model: string | null };

const aiFail = (c: Context, code: AiError, message: Msg = ERRORS[code]) => c.json({ error: code, message: say(message, langOf(c)) }, STATUS[code]);

/** An https:// address without credentials, query or fragment, trailing slashes dropped; null for empty. */
function baseUrlOf(v: unknown): string | null {
  if (v === null || v === '') return null;
  const BAD = m('L’adresse du service doit être une adresse https:// complète (300 caractères au plus).', 'The service address must be a full https:// address (300 characters at most).');
  if (typeof v !== 'string' || v.trim().length > MAX_URL) return bad(BAD);
  let url: URL;
  try { url = new URL(v.trim()); } catch { return bad(BAD); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return bad(BAD);
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}
function modelOf(v: unknown): string | null {
  if (v === null || v === '') return null;
  const s = typeof v === 'string' ? v.trim() : '';
  if (!MODEL_SHAPE.test(s)) return bad(m('Le nom du modèle fait 100 caractères au plus, sans espace.', 'The model name is 100 characters at most, without spaces.'));
  return s;
}

export function registerAi(app: Hono, ctx: Ctx): void {
  const { db, now, ai } = ctx;
  const allowed = rateLimit(now, REQUESTS_PER_HOUR, HOUR_MS);
  const providers: Record<AiProvider, Provider> | null = ai
    ? { anthropic: ai.providers?.anthropic ?? anthropicProvider({ fetch: ai.fetch, client: ai.anthropic }), openai: ai.providers?.openai ?? openAiProvider({ fetch: ai.fetch }) }
    : null;

  const rowOf = (userId: number) => db.prepare('SELECT * FROM ai_settings WHERE user_id = ?').get(userId) as Row | undefined;
  const view = (r: Row | undefined): AiSettings => (r
    ? { configured: true, readable: ai!.box.open(r.key_cipher, r.user_id) !== null, provider: r.provider, last4: r.key_last4, baseUrl: r.base_url, model: r.model }
    : { configured: false, readable: false, provider: null, last4: null, baseUrl: null, model: null });

  // Nothing of these answers is kept by the browser or a proxy.
  app.use('/api/ai/*', async (c, next) => {
    await next();
    c.res.headers.set('Cache-Control', 'private, no-store');
  });
  app.use('/api/ai/*', async (c, next) => {
    if (!ai) return c.json({ error: 'indisponible', message: say(m('Les idées par l’IA ne sont pas disponibles sur ce serveur.', 'AI ideas are not available on this server.'), langOf(c)) }, 503);
    return next();
  });

  app.get('/api/ai/settings', (c) => c.json(view(rowOf(viewerOf(c).userId))));

  app.put('/api/ai/settings', (c) => guard(c, async () => {
    const me = viewerOf(c).userId;
    const b = await body(c);
    let apiKey: string | undefined;
    if (has(b, 'apiKey') && b.apiKey !== null && b.apiKey !== '') {
      const k = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
      if (!KEY_SHAPE.test(k)) bad(m('Colle la clé telle que ton service la donne (20 à 300 caractères, sans espace).', 'Paste the key as your service gives it (20 to 300 characters, no spaces).'));
      apiKey = k;
    }
    let provider: AiProvider | undefined;
    if (has(b, 'provider') && b.provider !== null) {
      if (b.provider !== 'anthropic' && b.provider !== 'openai') bad(m('Fournisseur inconnu : anthropic ou openai.', 'Unknown provider: anthropic or openai.'));
      provider = b.provider as AiProvider;
    }
    const baseUrl = has(b, 'baseUrl') ? baseUrlOf(b.baseUrl) : undefined;
    const model = has(b, 'model') ? modelOf(b.model) : undefined;
    const cur = rowOf(me);
    if (!apiKey && !cur) return aiFail(c, 'no_key', m('Colle d’abord une clé.', 'Paste a key first.'));
    const next = provider ?? (apiKey ? providerOfKey(apiKey) : cur!.provider);
    // Another provider: its address and model from before make no sense any more, unless given now.
    const changed = !!cur && next !== cur.provider;
    const row = {
      provider: next,
      cipher: apiKey ? ai!.box.seal(apiKey, me) : cur!.key_cipher,
      last4: apiKey ? apiKey.slice(-4) : cur!.key_last4,
      baseUrl: baseUrl !== undefined ? baseUrl : changed ? null : (cur?.base_url ?? null),
      model: model !== undefined ? model : changed ? null : (cur?.model ?? null),
    };
    db.prepare(`INSERT INTO ai_settings (user_id, provider, key_cipher, key_last4, base_url, model, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET provider = excluded.provider, key_cipher = excluded.key_cipher, key_last4 = excluded.key_last4,
      base_url = excluded.base_url, model = excluded.model, updated_at = excluded.updated_at`).run(me, row.provider, row.cipher, row.last4, row.baseUrl, row.model, now());
    return c.json(view(rowOf(me)));
  }));

  app.delete('/api/ai/settings', (c) => {
    db.prepare('DELETE FROM ai_settings WHERE user_id = ?').run(viewerOf(c).userId);
    return c.json(view(undefined));
  });

  // The last answer, or null: read when the Ideas screen opens with nothing to show.
  app.get('/api/ai/ideas', (c) => {
    const r = db.prepare('SELECT prompt, exclude_visited, answer, created_at FROM ai_ideas WHERE user_id = ?').get(viewerOf(c).userId) as { prompt: string; exclude_visited: number; answer: string; created_at: number } | undefined;
    let last: LastIdeas | null = null;
    if (r) {
      try { last = { prompt: r.prompt, excludeVisited: !!r.exclude_visited, answer: JSON.parse(r.answer) as IdeasAnswer, at: r.created_at }; } catch { /* unreadable: as if none */ }
    }
    return c.json({ last });
  });

  app.post('/api/ai/ideas', (c) => guard(c, async () => {
    const me = viewerOf(c).userId;
    const b = await body(c);
    const prompt = typeof b.prompt === 'string' ? b.prompt.trim() : '';
    if (prompt.length < PROMPT.min || prompt.length > PROMPT.max) bad(m('Décris ton envie en 3 à 500 caractères.', 'Describe your wish in 3 to 500 characters.'));
    if (typeof b.excludeVisited !== 'boolean') bad(m('Précise s’il faut écarter les pays déjà visités.', 'Say whether to leave out the countries already visited.'));
    const excludeVisited = b.excludeVisited as boolean;
    const row = rowOf(me);
    if (!row) return aiFail(c, 'no_key');
    const apiKey = ai!.box.open(row.key_cipher, me);
    if (apiKey === null) return aiFail(c, 'no_key', UNREADABLE);
    if (!allowed(me)) return c.json({ error: 'trop_de_requetes', message: say(m('30 demandes par heure au plus : réessaie plus tard.', '30 requests an hour at most: try again later.'), langOf(c)) }, 429);
    const today = todayOf(now());
    const visited = statsOf(tripsOf(db, me, today)).countries;
    const wished = (db.prepare('SELECT country_code AS code FROM wishlist WHERE user_id = ? ORDER BY created_at, country_code').all(me) as { code: string }[]).map((w) => w.code);
    let raw: unknown;
    try {
      raw = await providers![row.provider]({ apiKey, baseUrl: row.base_url, model: row.model, request: { prompt, lang: langOf(c), today, visited, wished, excludeVisited } });
    } catch (err) {
      const code: AiError = err instanceof AiFailure ? err.code : 'unreachable';
      if (REFUNDED.has(code)) allowed.refund(me);
      // Never the error itself: nothing of the key or the service's answer goes to the logs.
      if (!(err instanceof AiFailure)) console.error('ai ideas: provider failed');
      return aiFail(c, code);
    }
    const answer: IdeasAnswer | null = cleanIdeas(raw, { excludeVisited, visited });
    if (!answer) return aiFail(c, 'invalid_answer');
    db.prepare(`INSERT INTO ai_ideas (user_id, prompt, exclude_visited, answer, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET prompt = excluded.prompt, exclude_visited = excluded.exclude_visited, answer = excluded.answer, created_at = excluded.created_at`)
      .run(me, prompt, excludeVisited ? 1 : 0, JSON.stringify(answer), now());
    return c.json(answer);
  }));

  // An itinerary: a country and a number of days in, the steps of a trip there out. Nothing is kept: the member
  // turns the answer into a trip or asks again. The model gets the country, the days, the language and today's date only.
  app.post('/api/ai/itinerary', (c) => guard(c, async () => {
    const me = viewerOf(c).userId;
    const b = await body(c);
    const code = typeof b.countryCode === 'string' ? b.countryCode.trim().toUpperCase() : '';
    const country = /^[A-Z0-9]{2}$/.test(code) ? countryByCode(code) : undefined;
    if (!country) return bad(m('Ce pays n’existe pas dans la liste.', 'This country is not in the list.'));
    if (!Number.isInteger(b.days) || (b.days as number) < 1 || (b.days as number) > MAX_ITINERARY_DAYS) bad(m(`La durée va de 1 à ${MAX_ITINERARY_DAYS} jours.`, `The length goes from 1 to ${MAX_ITINERARY_DAYS} days.`));
    const days = b.days as number;
    const row = rowOf(me);
    if (!row) return aiFail(c, 'no_key');
    const apiKey = ai!.box.open(row.key_cipher, me);
    if (apiKey === null) return aiFail(c, 'no_key', UNREADABLE);
    if (!allowed(me)) return c.json({ error: 'trop_de_requetes', message: say(m('30 demandes par heure au plus : réessaie plus tard.', '30 requests an hour at most: try again later.'), langOf(c)) }, 429);
    let raw: unknown;
    try {
      raw = await providers![row.provider]({ apiKey, baseUrl: row.base_url, model: row.model, request: { kind: 'itinerary', countryCode: code, countryName: country.nameEn, days, lang: langOf(c), today: todayOf(now()) } });
    } catch (err) {
      const failure: AiError = err instanceof AiFailure ? err.code : 'unreachable';
      if (REFUNDED.has(failure)) allowed.refund(me);
      if (!(err instanceof AiFailure)) console.error('ai itinerary: provider failed');
      return aiFail(c, failure);
    }
    const answer: ItineraryAnswer | null = cleanItinerary(raw, { countryCode: code, days });
    if (!answer) return aiFail(c, 'invalid_answer');
    return c.json(answer);
  }));
}
