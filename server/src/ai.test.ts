import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rig, type Rig } from './apptest.ts';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { createLocalAuth } from './local.ts';
import { createSafeFetch } from './albums/safeFetch.ts';
import { keyBoxFromSecret } from './ai/keyBox.ts';
import { AiFailure, type ProviderCall } from './ai/provider.ts';
import type { AiOptions } from './ai.ts';

const ANT_KEY = 'sk-ant-api03-FAKE-CAMILLE-0123456789-wxyz';
const GROQ_KEY = 'gsk_FAKE_GROQ_KEY_0123456789abcd';
const ZANZIBAR = { place: 'Zanzibar', countryCode: 'TZ', lat: -6.16, lng: 39.2, why: 'White sand and about 30 °C in October.', when: 'June to October' };

/** A rig whose providers are fakes: they record each call and answer `answer` (or throw it when it is an Error). */
function setup(answer: unknown = { ideas: [ZANZIBAR], note: '' }, secret = 'test secret') {
  const calls: (ProviderCall & { provider: string })[] = [];
  let next: unknown = answer;
  const fake = (provider: string) => async (call: ProviderCall) => {
    calls.push({ ...call, provider });
    if (next instanceof Error) throw next;
    return next;
  };
  const ai: AiOptions = {
    box: keyBoxFromSecret(secret),
    fetch: createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => { throw new Error('no network in tests'); }) as any }),
    providers: { anthropic: fake('anthropic'), openai: fake('openai') },
  };
  const r = rig({ ai });
  return { r, calls, ai, answer: (a: unknown) => { next = a; } };
}
const ask = (r: Rig, prompt = 'white sand beach, 30 °C in October', excludeVisited = true) => r.post('/api/ai/ideas', { prompt, excludeVisited });

test('settings: none at first; a key is stored, never returned, the provider guessed from it', async () => {
  const { r } = setup();
  const none = await r.get('/api/ai/settings');
  assert.deepEqual(none.body, { configured: false, readable: false, provider: null, last4: null, baseUrl: null, model: null });
  assert.equal(none.headers.get('cache-control'), 'private, no-store');
  const put = await r.put('/api/ai/settings', { apiKey: `  ${ANT_KEY}  ` });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body, { configured: true, readable: true, provider: 'anthropic', last4: 'wxyz', baseUrl: null, model: null });
  assert.equal(put.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await r.get('/api/ai/settings')).body, put.body);
  assert.equal((await r.put('/api/ai/settings', { apiKey: GROQ_KEY })).body.provider, 'openai');
});

test('settings: advanced address and model; omitting the key keeps it; another provider resets them', async () => {
  const { r, calls } = setup();
  await r.put('/api/ai/settings', { apiKey: GROQ_KEY, baseUrl: 'https://api.example.com/openai/v1/', model: 'llama-3.3-70b' });
  assert.deepEqual((await r.get('/api/ai/settings')).body, { configured: true, readable: true, provider: 'openai', last4: 'abcd', baseUrl: 'https://api.example.com/openai/v1', model: 'llama-3.3-70b' });
  // only the model changes: the key stays
  await r.put('/api/ai/settings', { model: 'other-model' });
  await ask(r);
  assert.deepEqual([calls[0].apiKey, calls[0].model, calls[0].baseUrl, calls[0].provider], [GROQ_KEY, 'other-model', 'https://api.example.com/openai/v1', 'openai']);
  // cleared with null or ''
  assert.equal((await r.put('/api/ai/settings', { model: '' })).body.model, null);
  // a key of another provider: the old address and model go
  const ant = await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  assert.deepEqual([ant.body.provider, ant.body.baseUrl, ant.body.model], ['anthropic', null, null]);
  // the provider forced against the guess
  assert.equal((await r.put('/api/ai/settings', { apiKey: ANT_KEY, provider: 'openai' })).body.provider, 'openai');
});

test('settings: what is refused', async () => {
  const { r } = setup();
  assert.equal((await r.put('/api/ai/settings', { model: 'x' })).body.error, 'no_key', 'nothing to keep yet');
  for (const bad of [
    { apiKey: 'short' }, { apiKey: 'a'.repeat(301) }, { apiKey: 'has a space inside the key 12345' }, { apiKey: 42 }, { apiKey: 'clé-avec-accent-0123456789' },
    { apiKey: GROQ_KEY, provider: 'gemini' },
    { apiKey: GROQ_KEY, baseUrl: 'http://api.example.com/v1' }, { apiKey: GROQ_KEY, baseUrl: 'https://user:pw@api.example.com' },
    { apiKey: GROQ_KEY, baseUrl: `https://example.com/${'a'.repeat(300)}` }, { apiKey: GROQ_KEY, baseUrl: 'not a url' }, { apiKey: GROQ_KEY, baseUrl: 'https://a.example/?k=1' },
    { apiKey: GROQ_KEY, model: 'a'.repeat(101) }, { apiKey: GROQ_KEY, model: 'two words' }, { apiKey: GROQ_KEY, model: 7 },
  ]) assert.equal((await r.put('/api/ai/settings', bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  assert.equal((await r.get('/api/ai/settings')).body.configured, false);
});

test('DELETE removes the key; ideas then say there is none', async () => {
  const { r } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  const del = await r.del('/api/ai/settings');
  assert.equal(del.status, 200);
  assert.equal(del.body.configured, false);
  assert.equal((r.db.prepare('SELECT COUNT(*) AS n FROM ai_settings').get() as { n: number }).n, 0);
  const res = await ask(r);
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'no_key');
});

test('ideas: the provider gets the wish, the language, today and country codes only; the answer is checked', async () => {
  const { r, calls, answer } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY, model: 'claude-sonnet-5-5' });
  // a visited country (a past trip with a step in Portugal) and a wish
  const trip = (await r.post('/api/trips', { title: 'Private title', startDate: '2025-05-01', endDate: '2025-05-09', notePublic: 'private-ish note' })).body.trip.id;
  await r.post(`/api/trips/${trip}/steps`, { name: 'Lisbon', lat: 38.72, lng: -9.14, note: 'step note' });
  await r.put('/api/wishlist/JP', { note: 'wish note' });
  answer({ ideas: [ZANZIBAR, { ...ZANZIBAR, place: 'Algarve', countryCode: 'PT', lat: 37.1, lng: -8.2 }, { ...ZANZIBAR, countryCode: 'ZZ' }], note: '' });
  const res = await ask(r);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(res.body, { ideas: [ZANZIBAR] }, 'the visited country and the unknown one are dropped');
  const c = calls[0];
  assert.deepEqual({ ...c.request }, { prompt: 'white sand beach, 30 °C in October', lang: 'fr', today: '2026-12-03', visited: ['PT'], wished: ['JP'], excludeVisited: true });
  assert.deepEqual([c.provider, c.apiKey, c.model, c.baseUrl], ['anthropic', ANT_KEY, 'claude-sonnet-5-5', null]);
  for (const v of ['Private title', 'private-ish note', 'Lisbon', 'step note', 'wish note']) assert.ok(!JSON.stringify(c).includes(v), v);
  // not leaving out the visited ones: Portugal stays
  answer({ ideas: [{ ...ZANZIBAR, place: 'Algarve', countryCode: 'PT', lat: 37.1, lng: -8.2 }], note: '' });
  assert.equal((await ask(r, 'beaches', false)).body.ideas[0].countryCode, 'PT');
});

test('ideas: the last answer is kept per member with its wish, replaced by the next one, untouched by a failure', async () => {
  const { r, answer } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  assert.deepEqual((await r.get('/api/ai/ideas')).body, { last: null });
  await ask(r, ' beaches ', false);
  const first = (await r.get('/api/ai/ideas')).body.last;
  assert.deepEqual({ ...first, at: 0 }, { prompt: 'beaches', excludeVisited: false, answer: { ideas: [ZANZIBAR] }, at: 0 });
  assert.equal(typeof first.at, 'number');
  answer(new AiFailure('quota'));
  assert.equal((await ask(r, 'snow')).status, 502);
  assert.equal((await r.get('/api/ai/ideas')).body.last.prompt, 'beaches');
  answer({ ideas: [], note: 'Only travel.' });
  await ask(r, 'a poem');
  assert.deepEqual((await r.get('/api/ai/ideas')).body.last.answer, { ideas: [], note: 'Only travel.' });
  assert.equal((r.db.prepare('SELECT COUNT(*) AS n FROM ai_ideas').get() as { n: number }).n, 1);
});

test('ideas: the language of the request reaches the model', async () => {
  const { r, calls } = setup();
  await r.put('/api/ai/settings', { apiKey: GROQ_KEY });
  await r.app.request('/api/ai/ideas', { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: JSON.stringify({ prompt: 'snow', excludeVisited: true }) });
  assert.equal(calls[0].request.lang, 'en');
});

test('ideas: a note without ideas comes back; nothing usable is invalid_answer', async () => {
  const { r, answer } = setup({ ideas: [], note: 'I can only suggest places to travel to.' });
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  assert.deepEqual((await ask(r, 'write me a poem')).body, { ideas: [], note: 'I can only suggest places to travel to.' });
  answer({ ideas: [{ place: 'Nowhere', countryCode: 'ZZ' }], note: '' });
  const res = await ask(r);
  assert.equal(res.status, 502);
  assert.equal(res.body.error, 'invalid_answer');
  assert.ok(res.body.message.length > 10);
});

test('ideas: the request is checked first (prompt 3 to 500 characters, excludeVisited a boolean)', async () => {
  const { r, calls } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  for (const b of [{ prompt: 'ab', excludeVisited: true }, { prompt: '   x   ', excludeVisited: true }, { prompt: 'a'.repeat(501), excludeVisited: true }, { prompt: 12, excludeVisited: true }, { prompt: 'beach', excludeVisited: 'yes' }, { prompt: 'beach' }])
    assert.equal((await r.post('/api/ai/ideas', b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal(calls.length, 0);
  assert.equal((await r.post('/api/ai/ideas', { prompt: 'a'.repeat(500), excludeVisited: false })).status, 200);
});

test('ideas: each provider failure is one localized sentence with its code', async () => {
  const { r, answer } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  const seen = new Map<string, string>();
  for (const code of ['bad_key', 'bad_model', 'quota', 'refused', 'unreachable', 'blocked', 'invalid_answer'] as const) {
    answer(new AiFailure(code));
    const fr = await ask(r);
    assert.equal(fr.status, 502, code);
    assert.equal(fr.body.error, code);
    const en = await r.app.request('/api/ai/ideas', { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: JSON.stringify({ prompt: 'beach', excludeVisited: true }) });
    const msg = (await en.json()).message;
    assert.notEqual(msg, fr.body.message, code);
    seen.set(code, msg);
  }
  assert.equal(new Set(seen.values()).size, 7);
  assert.match(seen.get('bad_model')!, /model name in Settings → AI/);
});

test('ideas: an unexpected error is unreachable and logs a line without details', async () => {
  const logged: string[] = [];
  const spy = mock.method(console, 'error', (...a: unknown[]) => { logged.push(a.map(String).join(' ')); });
  try {
    const { r, answer } = setup();
    await r.put('/api/ai/settings', { apiKey: ANT_KEY });
    answer(new Error(`boom ${ANT_KEY}`));
    const res = await ask(r);
    assert.equal(res.body.error, 'unreachable');
    assert.deepEqual(logged, ['ai ideas: provider failed']);
  } finally {
    spy.mock.restore();
  }
});

test('ideas: 30 requests an hour per member; only a blocked address gives its request back', async () => {
  const { r, answer } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  answer(new AiFailure('blocked'));
  for (let i = 0; i < 5; i++) await ask(r);
  // a refused key reached the service: it counts
  answer(new AiFailure('bad_key'));
  assert.equal((await ask(r)).status, 502);
  answer({ ideas: [ZANZIBAR], note: '' });
  for (let i = 0; i < 29; i++) assert.equal((await ask(r)).status, 200, `request ${i + 1}`);
  const over = await ask(r);
  assert.equal(over.status, 429);
  // another member has their own count
  r.as(2);
  await r.put('/api/ai/settings', { apiKey: GROQ_KEY });
  assert.equal((await ask(r)).status, 200);
  r.as(1);
  r.advance(60 * 60_000);
  assert.equal((await ask(r)).status, 200);
});

test('a stored key that cannot be read (the secret changed) asks for the key again, without a crash', async () => {
  const a = setup(undefined, 'first secret');
  await a.r.put('/api/ai/settings', { apiKey: ANT_KEY });
  const row = a.r.db.prepare('SELECT * FROM ai_settings').get() as any;
  // the same database, the server restarted with another SECRET_KEY
  const b = setup(undefined, 'second secret');
  b.r.db.prepare('INSERT INTO ai_settings (user_id, provider, key_cipher, key_last4, base_url, model, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(row.user_id, row.provider, row.key_cipher, row.key_last4, row.base_url, row.model, row.updated_at);
  const s = await b.r.get('/api/ai/settings');
  assert.deepEqual([s.body.configured, s.body.readable, s.body.last4], [true, false, 'wxyz']);
  const res = await ask(b.r);
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'no_key');
  assert.match(res.body.message, /secret/);
  assert.equal(b.calls.length, 0);
  // pasting it again mends it
  await b.r.put('/api/ai/settings', { apiKey: ANT_KEY });
  assert.equal((await ask(b.r)).status, 200);
});

test('a tampered ciphertext is unreadable too', async () => {
  const { r } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  const row = r.db.prepare('SELECT key_cipher FROM ai_settings').get() as { key_cipher: Uint8Array };
  const bad = Buffer.from(row.key_cipher);
  bad[bad.length - 1] ^= 1;
  r.db.prepare('UPDATE ai_settings SET key_cipher = ?').run(bad);
  assert.equal((await r.get('/api/ai/settings')).body.readable, false);
  assert.equal((await ask(r)).body.error, 'no_key');
});

test('the key never reaches a response, a log line or the database in clear', async () => {
  const logged: string[] = [];
  const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((k) => mock.method(console, k, (...a: unknown[]) => { logged.push(a.map(String).join(' ')); }));
  try {
    const bodies: string[] = [];
    const { r, answer } = setup();
    const save = (b: unknown) => bodies.push(JSON.stringify(b));
    save((await r.put('/api/ai/settings', { apiKey: ANT_KEY })).body);
    save((await r.get('/api/ai/settings')).body);
    save((await ask(r)).body);
    for (const failure of [new AiFailure('bad_key'), new Error(`failed with ${ANT_KEY}`), { echo: ANT_KEY }]) {
      answer(failure);
      save((await ask(r)).body);
    }
    save((await r.put('/api/ai/settings', { model: 'x-model' })).body);
    save((await r.put('/api/ai/settings', { apiKey: `${ANT_KEY} trailing space` })).body); // refused: the message must not echo it
    const tables = (r.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of tables) for (const row of r.db.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[])
      bodies.push(Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : String(v))).join('|'));
    assert.ok(tables.includes('ai_settings'));
    for (const b of [...bodies, ...logged]) {
      assert.ok(!b.includes(ANT_KEY), b.slice(0, 200));
      assert.ok(!b.includes('FAKE-CAMILLE'), b.slice(0, 200));
    }
  } finally {
    for (const s of spies) s.mock.restore();
  }
});

test('a deleted local account takes its AI settings with it', async () => {
  const db = openDb(':memory:');
  const local = createLocalAuth({ db });
  createApp({ db, auth: local.resolver, members: local.members, local, authMode: 'local', ai: setup().ai });
  db.prepare("INSERT INTO users (pseudo, password_hash, is_admin, created_at) VALUES ('A', 'x', 1, 0), ('B', 'x', 0, 0)").run();
  for (const id of [1, 2]) db.prepare("INSERT INTO ai_settings (user_id, provider, key_cipher, key_last4, updated_at) VALUES (?, 'openai', x'00', 'abcd', 0)").run(id);
  db.prepare('DELETE FROM users WHERE id = 1').run();
  assert.deepEqual((db.prepare('SELECT user_id FROM ai_settings').all() as { user_id: number }[]).map((x) => x.user_id), [2]);
});

test('an existing database gains the table in place', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'globrr-ai-db-')), 'globrr.db');
  const old = openDb(path);
  old.exec('DROP TABLE ai_settings');
  old.prepare("INSERT INTO wishlist (user_id, country_code, created_at) VALUES (1, 'JP', 0)").run();
  old.close();
  const db = openDb(path);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'ai_settings'").get());
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM wishlist').get() as { n: number }).n, 1);
  db.close();
});

test('without AI options the routes say it is not available', async () => {
  const r = rig();
  assert.equal((await r.get('/api/ai/settings')).status, 503);
  assert.equal((await ask(r)).status, 503);
});

test('itinerary: the provider gets the country, the days, the language and today only; the answer is checked', async () => {
  const { r, calls, answer } = setup();
  assert.equal((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 10 })).body.error, 'no_key');
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  await r.post('/api/trips', { title: 'Private title', startDate: '2025-05-01' });
  const tokyo = { name: 'Tokyo', lat: 35.68, lng: 139.76, days: 4, why: 'Neighbourhoods and food.' };
  answer({ steps: [tokyo, { ...tokyo, why: 'again' }, { name: 'Kyoto', lat: 35.01, lng: 135.77, days: 99.4, why: 'Temples.' }, { name: 'Paris', lat: 48.85, lng: 2.35, days: 2, why: 'Not in Japan.' }, { name: '', lat: 35, lng: 135, days: 1, why: 'x' }], note: '' });
  const res = await r.post('/api/ai/itinerary', { countryCode: 'jp', days: 10 });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(res.body, { steps: [tokyo, { name: 'Kyoto', lat: 35.01, lng: 135.77, days: 10, why: 'Temples.' }] });
  assert.deepEqual({ ...calls[0].request }, { kind: 'itinerary', countryCode: 'JP', countryName: 'Japan', days: 10, lang: 'fr', today: '2026-12-03' });
  assert.ok(!JSON.stringify(calls[0].request).includes('Private'));
  // nothing usable, a refusal, bad input
  answer({ steps: [], note: '' });
  assert.equal((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 10 })).body.error, 'invalid_answer');
  answer({ steps: [], note: 'No trip there.' });
  assert.deepEqual((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 10 })).body, { steps: [], note: 'No trip there.' });
  answer(new AiFailure('refused'));
  assert.equal((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 10 })).status, 502);
  for (const bad of [{ countryCode: 'ZZ', days: 5 }, { countryCode: 'JP' }, { countryCode: 'JP', days: 0 }, { countryCode: 'JP', days: 61 }, { countryCode: 'JP', days: 2.5 }, { days: 5 }])
    assert.equal((await r.post('/api/ai/itinerary', bad)).status, 400, JSON.stringify(bad));
});
test('itinerary: counted with the ideas, 30 requests an hour in all', async () => {
  const { r, answer } = setup();
  await r.put('/api/ai/settings', { apiKey: ANT_KEY });
  for (let i = 0; i < 29; i++) assert.equal((await ask(r)).status, 200);
  answer({ steps: [{ name: 'Tokyo', lat: 35.68, lng: 139.76, days: 3, why: 'x' }], note: '' });
  assert.equal((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 3 })).status, 200);
  assert.equal((await r.post('/api/ai/itinerary', { countryCode: 'JP', days: 3 })).status, 429);
});
