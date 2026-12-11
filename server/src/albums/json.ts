// A JSON answer read through the guarded fetch under a shared budget (one deadline and a byte
// allowance for a whole series of requests: an album listing, a library scan).
import type { SafeFetch } from './safeFetch.ts';

/** What a series of requests may still spend: its deadline and the bytes left. */
export type Budget = { signal: AbortSignal; left: number };

/** A success whose body is not JSON. */
export class NotJson extends Error {
  constructor() {
    super('not JSON');
    this.name = 'NotJson';
  }
}

/**
 * GETs `url`. A success is parsed (NotJson if it is not JSON) and its size taken from the budget;
 * any other status is handed back with its body unread, for the caller to judge. Failures of the
 * guarded fetch (refused address, network, time, size) are thrown as they come.
 */
export async function fetchJson(
  fetch: SafeFetch,
  url: string,
  budget: Budget,
  opts: { cap: number; headers?: Record<string, string>; timeoutMs?: number },
): Promise<{ ok: true; value: unknown } | { ok: false; res: Response }> {
  if (budget.left <= 0) throw new Error('budget spent');
  const res = await fetch(url, { headers: { accept: 'application/json', ...opts.headers }, maxBytes: Math.min(opts.cap, budget.left), signal: budget.signal, timeoutMs: opts.timeoutMs });
  if (!res.ok) return { ok: false, res };
  const bytes = await res.arrayBuffer();
  budget.left -= bytes.byteLength;
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    throw new NotJson();
  }
}
