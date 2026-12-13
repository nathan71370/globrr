// What both providers share: how a call is described, and the one error they raise.
import type { AiError, AiProvider } from '../types.ts';
import type { IdeasRequest, ItineraryRequest } from './prompt.ts';

/** Why the member's AI service gave no usable answer. The message never carries the key or the service's own words. */
export class AiFailure extends Error {
  code: AiError;
  constructor(code: AiError) {
    super(code);
    this.name = 'AiFailure';
    this.code = code;
  }
}

/** One member's request, with their own key. */
export type ProviderCall = { apiKey: string; baseUrl: string | null; model: string | null; request: IdeasRequest | ItineraryRequest };
/** Asks the service; resolves with the raw JSON answer (checked afterwards by `cleanIdeas` or `cleanItinerary`), or rejects with an `AiFailure`. */
export type Provider = (call: ProviderCall) => Promise<unknown>;

export const DEFAULTS: Record<AiProvider, { baseUrl: string; model: string }> = {
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5' },
  openai: { baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
};
/** One request's deadline. */
export const AI_TIMEOUT_MS = 60_000;
/** Largest answer read from the service. */
export const AI_MAX_BYTES = 1024 * 1024;

/** The provider a key belongs to: an Anthropic key starts with `sk-ant-`, anything else is taken as OpenAI-compatible. */
export const providerOfKey = (apiKey: string): AiProvider => (apiKey.startsWith('sk-ant-') ? 'anthropic' : 'openai');
