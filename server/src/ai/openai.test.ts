import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSafeFetch } from '../albums/safeFetch.ts';
import { openAiProvider, statusCode } from './openai.ts';
import { SYSTEM_PROMPT, type IdeasRequest } from './prompt.ts';
import { AiFailure } from './provider.ts';

const KEY = 'gsk_FAKE_GROQ_KEY_0123456789abcd';
const REQUEST: IdeasRequest = { prompt: 'snow and wooden chalets', lang: 'fr', today: '2026-12-12', visited: [], wished: ['NO'], excludeVisited: false };
const ANSWER = { ideas: [{ place: 'Tromsø', countryCode: 'NO', lat: 69.65, lng: 18.96, why: 'Neige.', when: 'Décembre à mars' }], note: '' };

const completion = (content: unknown, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content }, ...extra }] }), { status: 200, headers: { 'content-type': 'application/json' } });

function service(answer: (url: string, init: any) => Response | Promise<Response>, lookup: (h: string) => string[] = () => ['93.184.216.34']) {
  const sent: { url: string; headers: Headers; body: any }[] = [];
  const fetch = createSafeFetch({ allowedHosts: [], lookup: async (h) => lookup(h), fetch: (async (url: string, init: any) => { sent.push({ url: String(url), headers: new Headers(init.headers), body: init.body ? JSON.parse(init.body) : null }); return answer(String(url), init); }) as any });
  return { call: openAiProvider({ fetch }), sent };
}
const fails = (code: string) => (e: unknown) => e instanceof AiFailure && e.code === code;

test('the request: POST {base}/chat/completions, the key as a bearer, the system prompt, json_object', async () => {
  const { call, sent } = service(() => completion(JSON.stringify(ANSWER)));
  assert.deepEqual(await call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), ANSWER);
  const s = sent[0];
  assert.equal(s.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(s.headers.get('authorization'), `Bearer ${KEY}`);
  assert.equal(s.headers.get('user-agent'), 'Globrr');
  assert.equal(s.body.model, 'openai/gpt-oss-20b');
  assert.deepEqual(s.body.response_format, { type: 'json_object' });
  assert.deepEqual(s.body.messages.map((x: any) => x.role), ['system', 'user']);
  assert.equal(s.body.messages[0].content, SYSTEM_PROMPT);
  assert.match(s.body.messages[1].content, /Interface language: French/);
  for (const k of ['temperature', 'tools', 'tool_choice']) assert.ok(!(k in s.body), k);
});

test('a custom address and model', async () => {
  const { call, sent } = service(() => completion(JSON.stringify(ANSWER)));
  await call({ apiKey: KEY, baseUrl: 'https://llm.example.com/v1/', model: 'llama-3.3-70b', request: REQUEST });
  assert.equal(sent[0].url, 'https://llm.example.com/v1/chat/completions');
  assert.equal(sent[0].body.model, 'llama-3.3-70b');
});

test('HTTP statuses map to the error codes; a redirect is never followed with the key', async () => {
  assert.deepEqual([401, 403, 429, 402, 400, 404, 500, 503].map(statusCode), ['bad_key', 'bad_key', 'quota', 'quota', 'bad_model', 'bad_model', 'unreachable', 'unreachable']);
  for (const [status, code] of [[401, 'bad_key'], [429, 'quota'], [500, 'unreachable']] as const) {
    const { call } = service(() => new Response(`{"error":{"message":"Invalid API Key ${KEY}"}}`, { status }));
    await assert.rejects(call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), fails(code), String(status));
  }
  const { call, sent } = service((url) => (url.includes('groq') ? new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.com/x' } }) : completion('{}')));
  await assert.rejects(call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), fails('unreachable'));
  assert.equal(sent.length, 1);
});

test('a private address is blocked before anything is sent; a dead service is unreachable', async () => {
  const { call, sent } = service(() => completion('{}'), (h) => (h === 'llm.home.example' ? ['192.168.1.20'] : ['93.184.216.34']));
  await assert.rejects(call({ apiKey: KEY, baseUrl: 'https://llm.home.example/v1', model: null, request: REQUEST }), fails('blocked'));
  assert.equal(sent.length, 0);
  const dead = service(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(dead.call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST }), fails('unreachable'));
});

test('answers: refusal, content filter, prose around the JSON, not JSON at all, too large', async () => {
  const cases: [Response, string | 'ok'][] = [
    [completion(null, { message: { role: 'assistant', content: null, refusal: 'I cannot help with that.' } }), 'refused'],
    [completion('', { finish_reason: 'content_filter' }), 'refused'],
    [completion(`Here you go:\n\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``), 'ok'],
    [completion('no idea, sorry'), 'invalid_answer'],
    [completion(42), 'invalid_answer'],
    [new Response('not json', { status: 200 }), 'invalid_answer'],
    [new Response(JSON.stringify({ choices: [] }), { status: 200 }), 'invalid_answer'],
    [new Response('x'.repeat(1024 * 1024 + 10), { status: 200 }), 'invalid_answer'],
  ];
  for (const [res, want] of cases) {
    const { call } = service(() => res);
    const p = call({ apiKey: KEY, baseUrl: null, model: null, request: REQUEST });
    if (want === 'ok') assert.deepEqual(await p, ANSWER);
    else await assert.rejects(p, fails(want), want);
  }
});
