// Claude, with the member's own Anthropic key, through the official SDK. A new client for every request (the key
// is the member's, it must not outlive the call), its requests going through the guarded fetch like every other
// outbound call of the server (an address set in the advanced settings cannot reach the private network).
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import { BlockedAddress, TooLarge, type SafeFetch } from '../albums/safeFetch.ts';
import { IDEAS_SCHEMA, SYSTEM_PROMPT, userMessage } from './prompt.ts';
import { AI_MAX_BYTES, AI_TIMEOUT_MS, AiFailure, DEFAULTS, type Provider } from './provider.ts';

type ParseParams = Parameters<Anthropic['beta']['messages']['parse']>[0];
/** The part of the answer read here. */
type Reply = { stop_reason: string | null; parsed_output?: unknown };
/** The only part of the SDK client used here: tests hand in a fake one. */
export type AnthropicClient = { beta: { messages: { parse(params: ParseParams): PromiseLike<Reply> } } };
export type AnthropicFactory = (o: { apiKey: string; baseURL: string; fetch: typeof fetch }) => AnthropicClient;

/** The real SDK client: 60 s per attempt, one retry at most (a member is waiting on the screen). */
export const sdkClient: AnthropicFactory = ({ apiKey, baseURL, fetch }) => new Anthropic({ apiKey, baseURL, fetch, timeout: AI_TIMEOUT_MS, maxRetries: 1 });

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
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'bad_key';
  if (err instanceof Anthropic.RateLimitError) return 'quota';
  if (err instanceof Anthropic.APIConnectionError) return 'unreachable';
  if (err instanceof Anthropic.APIError) return 'unreachable';
  // An answer that is not the JSON asked for (the SDK's parser throws a plain AnthropicError).
  if (err instanceof Anthropic.AnthropicError) return 'invalid_answer';
  return 'unreachable';
}

export function anthropicProvider(o: { fetch: SafeFetch; client?: AnthropicFactory }): Provider {
  const make = o.client ?? sdkClient;
  const fetch = guardedFetch(o.fetch);
  return async ({ apiKey, baseUrl, model, request }) => {
    const client = make({ apiKey, baseURL: baseUrl ?? DEFAULTS.anthropic.baseUrl, fetch });
    let reply: Reply;
    try {
      reply = await client.beta.messages.parse({
        model: model ?? DEFAULTS.anthropic.model,
        max_tokens: 4000,
        // A refusal on the requested model is retried server-side on the model's default fallback.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        // Adaptive thinking by default; a short list of places does not need more than low effort.
        output_config: { effort: 'low', format: jsonSchemaOutputFormat(IDEAS_SCHEMA) },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage(request) }],
      });
    } catch (err) {
      throw new AiFailure(anthropicErrorCode(err));
    }
    if (reply.stop_reason === 'refusal') throw new AiFailure('refused');
    if (reply.stop_reason === 'max_tokens' || reply.parsed_output == null) throw new AiFailure('invalid_answer');
    return reply.parsed_output;
  };
}
