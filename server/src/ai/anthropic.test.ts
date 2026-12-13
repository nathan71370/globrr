import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { BlockedAddress, createSafeFetch } from '../albums/safeFetch.ts';
import { acceptsEffort, anthropicErrorCode, anthropicProvider, requestFor, type AnthropicFactory } from './anthropic.ts';
import { IDEAS_SCHEMA, SYSTEM_PROMPT, type IdeasRequest } from './prompt.ts';
import { AiFailure } from './provider.ts';

const KEY = 'sk-ant-api03-FAKE-0123456789-abcd';
const REQUEST: IdeasRequest = { prompt: 'white sand, 30 °C in October', lang: 'en', today: '2026-12-12', visited: ['PT'], wished: ['JP'], excludeVisited: true };
const ANSWER = { ideas: [{ place: 'Zanzibar', countryCode: 'TZ', lat: -6.16, lng: 39.2, why: 'Warm.', when: 'June to October' }], note: '' };
const noNetwork = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => { throw new Error('no network in tests'); }) as any });

/** A fake SDK client: records what it is made with and asked, answers `reply` (or throws it). */
function fakeClient(reply: unknown) {
  const made: { apiKey: string; baseURL: string }[] = [];
  const params: any[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const factory: AnthropicFactory = (o) => {
    made.push({ apiKey: o.apiKey, baseURL: o.baseURL });
    return { beta: { messages: { parse: async (p, opts) => { params.push(p); signals.push(opts?.signal); if (reply instanceof Error) throw reply; return reply as any; } } } };
  };
  return { factory, made, params, signals };
}

test('the request: default model, structured output, low effort, the server-side fallback, no prefill or sampling settings', async () => {
  const { factory, made, params, signals } = fakeClient({ stop_reason: 'end_turn', parsed_output: ANSWER });
  const call = anthropicProvider({ fetch: noNetwork, client: factory });
  assert.deepEqual(await call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), ANSWER);
  assert.deepEqual(made, [{ apiKey: KEY, baseURL: 'https://api.anthropic.com' }]);
  assert.ok(signals[0] instanceof AbortSignal, 'the whole call has a deadline');
  const p = params[0];
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(p.max_tokens, 16000);
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(p.fallbacks, 'default');
  assert.equal(p.output_config.effort, 'low');
  assert.equal(p.output_config.format.type, 'json_schema');
  assert.deepEqual(Object.keys(p.output_config.format.schema.properties), Object.keys(IDEAS_SCHEMA.properties));
  assert.equal(p.system, SYSTEM_PROMPT);
  assert.equal(p.messages.length, 1);
  assert.equal(p.messages[0].role, 'user');
  assert.match(p.messages[0].content, /"white sand, 30 °C in October"/);
  for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools', 'thinking']) assert.ok(!(k in p), k);
});

test('a new client for every request, with that member’s key, model and address', async () => {
  const { factory, made, params } = fakeClient({ stop_reason: 'end_turn', parsed_output: ANSWER });
  const call = anthropicProvider({ fetch: noNetwork, client: factory });
  await call({ apiKey: KEY, baseUrl: 'https://proxy.example.com', model: 'claude-sonnet-5-5', request: REQUEST });
  await call({ apiKey: 'sk-ant-api03-OTHER-0123456789', baseUrl: null, model: null, request: REQUEST });
  assert.deepEqual(made.map((x) => x.apiKey), [KEY, 'sk-ant-api03-OTHER-0123456789']);
  assert.equal(made[0].baseURL, 'https://proxy.example.com');
  assert.equal(params[0].model, 'claude-sonnet-5-5');
});

test('stop reasons: refusal is refused, a cut answer or no parsed output is invalid', async () => {
  for (const [reply, code] of [
    [{ stop_reason: 'refusal', parsed_output: null }, 'refused'],
    [{ stop_reason: 'max_tokens', parsed_output: ANSWER }, 'invalid_answer'],
    [{ stop_reason: 'end_turn', parsed_output: null }, 'invalid_answer'],
  ] as const) {
    const call = anthropicProvider({ fetch: noNetwork, client: fakeClient(reply).factory });
    await assert.rejects(call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === code, code);
  }
});

test('the SDK’s typed errors map to the error codes', () => {
  const api = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: 'x' } }, 'x', new Headers());
  assert.equal(anthropicErrorCode(api(401, 'authentication_error')), 'bad_key');
  assert.equal(anthropicErrorCode(api(403, 'permission_error')), 'bad_key');
  assert.equal(anthropicErrorCode(api(429, 'rate_limit_error')), 'quota');
  assert.equal(anthropicErrorCode(api(500, 'api_error')), 'unreachable');
  assert.equal(anthropicErrorCode(api(529, 'overloaded_error')), 'unreachable');
  assert.equal(anthropicErrorCode(api(404, 'not_found_error')), 'bad_model');
  assert.equal(anthropicErrorCode(api(400, 'invalid_request_error')), 'bad_model');
  assert.equal(anthropicErrorCode(new Anthropic.APIUserAbortError()), 'unreachable');
  assert.equal(anthropicErrorCode(new Anthropic.APIConnectionError({ message: 'down' })), 'unreachable');
  assert.equal(anthropicErrorCode(new Anthropic.APIConnectionTimeoutError()), 'unreachable');
  assert.equal(anthropicErrorCode(new Anthropic.APIConnectionError({ message: 'x', cause: new BlockedAddress() })), 'blocked');
  assert.equal(anthropicErrorCode(new BlockedAddress()), 'blocked');
  assert.equal(anthropicErrorCode(new Anthropic.AnthropicError('Failed to parse structured output')), 'invalid_answer');
  assert.equal(anthropicErrorCode(new Error('anything')), 'unreachable');
});

test('the real SDK client goes through the guarded fetch: a private address is blocked, a fake service answers', async () => {
  const sent: { url: string; key: string | null; body: any }[] = [];
  const fakeService = (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    sent.push({ url: String(url), key: new Headers(init.headers).get('authorization'), body });
    return new Response(JSON.stringify({
      id: 'msg_fake', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(ANSWER) }], usage: { input_tokens: 10, output_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  const safe = createSafeFetch({ allowedHosts: [], lookup: async (h) => (h === 'inside.example.com' ? ['10.0.0.8'] : ['93.184.216.34']), fetch: fakeService });
  const call = anthropicProvider({ fetch: safe });
  assert.deepEqual(await call({ apiKey: KEY, baseUrl: 'https://llm.example.com', model: null, request: REQUEST }), ANSWER);
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /^https:\/\/llm\.example\.com\/v1\/messages/);
  assert.equal(sent[0].key, `Bearer ${KEY}`);
  assert.equal(sent[0].body.fallbacks, 'default');
  assert.equal(sent[0].body.output_config.format.type, 'json_schema');
  await assert.rejects(call({ apiKey: KEY, baseUrl: 'https://inside.example.com', model: null, request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === 'blocked');
  assert.equal(sent.length, 1, 'nothing sent to the private address');
});

test('a 401 from the fake service through the real SDK is bad_key', async () => {
  const safe = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } })) as any });
  const call = anthropicProvider({ fetch: safe });
  await assert.rejects(call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === 'bad_key');
});

test('the parameters follow the model: fallback only where it exists, effort only where it is accepted', () => {
  const p = (model: string) => requestFor(model, REQUEST) as any;
  for (const m of ['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-mythos-5', 'claude-sonnet-5-5']) {
    assert.deepEqual(p(m).betas, ['server-side-fallback-2026-07-01'], m);
    assert.equal(p(m).fallbacks, 'default', m);
    assert.equal(p(m).output_config.effort, 'low', m);
  }
  for (const m of ['claude-sonnet-5', 'claude-haiku-4-5', 'claude-sonnet-4-5-20250929', 'claude-opus-4-1', 'claude-3-5-haiku-latest', 'my-proxy-model']) {
    assert.ok(!('betas' in p(m)) && !('fallbacks' in p(m)), m);
  }
  for (const m of ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-5', 'claude-sonnet-4-20250514', 'claude-opus-4-1', 'claude-opus-4-20250514', 'claude-3-7-sonnet-latest', 'my-proxy-model']) {
    assert.equal(acceptsEffort(m), false, m);
    assert.ok(!('effort' in p(m).output_config), m);
    assert.equal(p(m).output_config.format.type, 'json_schema', m);
  }
  for (const m of ['claude-opus-4-5', 'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-fable-5-2']) assert.equal(acceptsEffort(m), true, m);
  for (const m of ['claude-opus-5-5', 'claude-haiku-4-5']) assert.equal(p(m).max_tokens, 16000);
});

test('no retry: a 429 with a long retry-after answers quota at once, the service asked once', async () => {
  let calls = 0;
  const safe = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => {
    calls++;
    return new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3600' } });
  }) as any });
  const started = Date.now();
  await assert.rejects(anthropicProvider({ fetch: safe })({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === 'quota');
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 2000);
});

test('the whole call has a deadline: a service that never answers is unreachable', async () => {
  const safe = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: ((_url: string, init: any) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal.reason ?? new DOMException('aborted', 'AbortError')));
  })) as any });
  const started = Date.now();
  await assert.rejects(anthropicProvider({ fetch: safe, deadlineMs: 80 })({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === 'unreachable');
  assert.ok(Date.now() - started < 3000);
});

test('a 404 for an unknown model through the real SDK is bad_model', async () => {
  const safe = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model: claude-nope' } }), { status: 404, headers: { 'content-type': 'application/json' } })) as any });
  await assert.rejects(anthropicProvider({ fetch: safe })({ apiKey: KEY, baseUrl: null, model: 'claude-nope', request: REQUEST }), (e: unknown) => e instanceof AiFailure && e.code === 'bad_model');
});

test('an itinerary request: the same call with its own prompt and schema', async () => {
  const { ITINERARY_SCHEMA, ITINERARY_SYSTEM_PROMPT } = await import('./prompt.ts');
  const p = requestFor('claude-opus-5-5', { kind: 'itinerary', countryCode: 'JP', countryName: 'Japan', days: 12, lang: 'en', today: '2026-12-13' }) as any;
  assert.equal(p.system, ITINERARY_SYSTEM_PROMPT);
  assert.deepEqual(Object.keys(p.output_config.format.schema.properties), Object.keys(ITINERARY_SCHEMA.properties));
  assert.match(p.messages[0].content, /Country: Japan \(JP\)\nNumber of days: 12/);
  assert.deepEqual([p.model, p.max_tokens, p.fallbacks, p.output_config.effort], ['claude-opus-5-5', 16000, 'default', 'low']);
});
