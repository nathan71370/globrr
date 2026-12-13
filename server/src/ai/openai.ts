// Any "OpenAI-compatible" chat service (Groq by default, free), with the member's own key: one plain HTTPS request
// through the guarded fetch (private addresses refused unless allow-listed, 60 s, 1 MB).
import { BlockedAddress, TooLarge, type SafeFetch } from '../albums/safeFetch.ts';
import { taskOf } from './prompt.ts';
import { AI_MAX_BYTES, AI_TIMEOUT_MS, AiFailure, DEFAULTS, type Provider } from './provider.ts';

/** The error code of an HTTP status from the service. */
export function statusCode(status: number): AiFailure['code'] {
  if (status === 401 || status === 403) return 'bad_key';
  if (status === 429 || status === 402) return 'quota';
  if (status === 400 || status === 404) return 'bad_model';
  return 'unreachable';
}

export function openAiProvider(o: { fetch: SafeFetch }): Provider {
  return async ({ apiKey, baseUrl, model, request }) => {
    const url = `${(baseUrl ?? DEFAULTS.openai.baseUrl).replace(/\/+$/, '')}/chat/completions`;
    const task = taskOf(request);
    let data: any;
    try {
      const res = await o.fetch(url, {
        method: 'POST',
        authorization: `Bearer ${apiKey}`,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'Globrr' },
        body: JSON.stringify({
          model: model ?? DEFAULTS.openai.model,
          messages: [{ role: 'system', content: task.system }, { role: 'user', content: task.user }],
          response_format: { type: 'json_object' },
        }),
        timeoutMs: AI_TIMEOUT_MS,
        maxBytes: AI_MAX_BYTES,
        // the key must not follow a redirect anywhere
        redirect: 'manual',
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new AiFailure(statusCode(res.status));
      }
      data = JSON.parse(await res.text());
    } catch (err) {
      if (err instanceof AiFailure) throw err;
      if (err instanceof BlockedAddress) throw new AiFailure('blocked');
      if (err instanceof TooLarge || err instanceof SyntaxError) throw new AiFailure('invalid_answer');
      throw new AiFailure('unreachable');
    }
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'content_filter' || (typeof choice?.message?.refusal === 'string' && choice.message.refusal)) throw new AiFailure('refused');
    const content = choice?.message?.content;
    if (typeof content !== 'string') throw new AiFailure('invalid_answer');
    try {
      return JSON.parse(content);
    } catch {
      // Some models wrap the object in prose or a code fence: the outermost braces are tried once.
      const from = content.indexOf('{');
      const to = content.lastIndexOf('}');
      if (from >= 0 && to > from) {
        try { return JSON.parse(content.slice(from, to + 1)); } catch { /* below */ }
      }
      throw new AiFailure('invalid_answer');
    }
  };
}
