// Claude, with the member's own Anthropic key, through the official SDK. A new client for every request (the key
// is the member's, it must not outlive the call), its requests going through the guarded fetch like every other
// outbound call of the server (an address set in the advanced settings cannot reach the private network).
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { BlockedAddress, TooLarge, type SafeFetch } from '../albums/safeFetch.ts';
import { taskOf, type IdeasRequest, type ItineraryRequest } from './prompt.ts';
import { AI_MAX_BYTES, AI_TIMEOUT_MS, AiFailure, DEFAULTS, type Provider } from './provider.ts';

type ParseParams = Parameters<Anthropic['beta']['messages']['parse']>[0];
/** The part of the answer read here. */
type Reply = { stop_reason: string | null; parsed_output?: unknown };
/** The only part of the SDK client used here: tests hand in a fake one. */
export type AnthropicClient = { beta: { messages: { parse(params: ParseParams, options?: { signal?: AbortSignal }): PromiseLike<Reply> } } };
export type AnthropicFactory = (o: { apiKey: string; baseURL: string; fetch: typeof fetch }) => AnthropicClient;

/**
 * The real SDK client: 60 s for the attempt and no retry. A retry would be a second paid generation, and the SDK
 * would wait between attempts as long as the service's `retry-after` says, outside any per-attempt limit.
 */
export const sdkClient: AnthropicFactory = ({ apiKey, baseURL, fetch }) => new Anthropic({ apiKey, baseURL, fetch, timeout: AI_TIMEOUT_MS, maxRetries: 0 });
/** The whole call's deadline, whatever happens inside the SDK. */
export const AI_DEADLINE_MS = 75_000;

/** Models that take the server-side fallback (the beta and `fallbacks`). */
const FALLBACK_MODELS = /^claude-(fable|mythos|opus-5|sonnet-5-5)/;
/**
 * Whether a model takes `output_config.effort`: Opus from 4.5, Sonnet from 4.6, Haiku after 4.5, every 5 and later
 * generation; not Sonnet 4.5, Haiku 4.5 or older, nor a name this cannot read (a proxy's own alias).
 */
export function acceptsEffort(model: string): boolean {
  const m = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model);
  if (!m) return false;
  if (m[1] === 'fable' || m[1] === 'mythos') return true;
  const major = Number(m[2]);
  const minor = m[3] ? Number(m[3]) : 0;
  if (major >= 5) return true;
  if (major < 4) return false;
  return m[1] === 'opus' ? minor >= 5 : minor >= 6;
}

/** The request for a model: the same prompt and schema, with only the parameters that model accepts. */
export function requestFor(model: string, request: IdeasRequest | ItineraryRequest): ParseParams {
  const task = taskOf(request);
  return {
    model,
    max_tokens: 16000,
    // A refusal on the requested model is retried server-side on the model's default fallback.
    ...(FALLBACK_MODELS.test(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    // A short list of places does not need more than low effort (where the model has the setting).
    output_config: { ...(acceptsEffort(model) ? { effort: 'low' as const } : {}), format: jsonSchemaOutputFormat(task.schema as Parameters<typeof jsonSchemaOutputFormat>[0]) },
    system: task.system,
    messages: [{ role: 'user', content: task.user }],
  } as ParseParams;
}

/** The SDK's `fetch`, made of the guarded one: HTTPS, public addresses unless allow-listed, 60 s, 1 MB. */
export function guardedFetch(safe: SafeFetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
    // The SDK sends the key as a bearer token: the guarded fetch drops any Authorization header unless handed over
    // on purpose (it then goes to the first host only, never across a redirect to another host).
    const authorization = headers.authorization;
    delete headers.authorization;
    const body = init?.body;
    if (body != null && typeof body !== 'string') throw new Error('unsupported request body');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') throw new Error('unsupported method');
    return safe(url, { method, headers, authorization, body: body ?? undefined, signal: init?.signal ?? undefined, timeoutMs: AI_TIMEOUT_MS, maxBytes: AI_MAX_BYTES });
  }) as typeof fetch;
}

/** The error code for anything the SDK (or the guarded fetch under it) throws. */
export function anthropicErrorCode(err: unknown): AiFailure['code'] {
  const cause = (err as { cause?: unknown } | null)?.cause;
  if (err instanceof BlockedAddress || cause instanceof BlockedAddress) return 'blocked';
  if (err instanceof TooLarge || cause instanceof TooLarge) return 'invalid_answer';
  // the whole call's deadline, or the request cut short
  if (err instanceof Anthropic.APIUserAbortError || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))) return 'unreachable';
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError) return 'bad_model';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'bad_key';
  if (err instanceof Anthropic.RateLimitError) return 'quota';
  if (err instanceof Anthropic.APIConnectionError) return 'unreachable';
  if (err instanceof Anthropic.APIError) return 'unreachable';
  // An answer that is not the JSON asked for (the SDK's parser throws a plain AnthropicError).
  if (err instanceof Anthropic.AnthropicError) return 'invalid_answer';
  return 'unreachable';
}

export function anthropicProvider(o: { fetch: SafeFetch; client?: AnthropicFactory; deadlineMs?: number }): Provider {
  const make = o.client ?? sdkClient;
  const deadlineMs = o.deadlineMs ?? AI_DEADLINE_MS;
  const fetch = guardedFetch(o.fetch);
  return async ({ apiKey, baseUrl, model, request }) => {
    const client = make({ apiKey, baseURL: baseUrl ?? DEFAULTS.anthropic.baseUrl, fetch });
    let reply: Reply;
    try {
      reply = await client.beta.messages.parse(requestFor(model ?? DEFAULTS.anthropic.model, request), { signal: AbortSignal.timeout(deadlineMs) });
    } catch (err) {
      throw new AiFailure(anthropicErrorCode(err));
    }
    if (reply.stop_reason === 'refusal') throw new AiFailure('refused');
    if (reply.stop_reason === 'max_tokens' || reply.parsed_output == null) throw new AiFailure('invalid_answer');
    return reply.parsed_output;
  };
}
