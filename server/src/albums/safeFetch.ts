// Outbound requests to addresses supplied by members (album links).
//
// A member can type any address, so the server must not become a way into the private network it
// sits in: HTTPS only, no bare IP, and every address a name resolves to must be public, unless the
// host is listed in PHOTO_ALLOWED_HOSTS. The connection then goes to the very address that was
// checked (the name is not resolved a second time, which closes the DNS-rebinding gap), redirects
// are followed by hand and each hop is checked again, and time and size are bounded.
import { lookup as dnsLookup } from 'node:dns/promises';
import { Agent, request as httpsRequest } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';

export class BlockedAddress extends Error {
  constructor(message = 'address not allowed') {
    super(message);
    this.name = 'BlockedAddress';
  }
}

/** A response over the size the caller allowed (`maxBytes`). */
export class TooLarge extends Error {
  constructor() {
    super('response too large');
    this.name = 'TooLarge';
  }
}

export type SafeFetch = (
  url: string,
  init?: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    maxBytes?: number;
    redirect?: 'follow' | 'manual';
    /** a longer (or shorter) limit for this call than the default, at most MAX_TIMEOUT_MS */
    timeoutMs?: number;
    /** the caller's own deadline, shared by several calls (one album listing, for instance) */
    signal?: AbortSignal;
    /**
     * A body passed on as it arrives (an image piped to the browser): the time limit then covers the
     * request up to the response headers, and the body gets an idle limit and a total limit instead.
     */
    streamBody?: boolean;
    /**
     * An `Authorization` header for this call (a member's own API key for their AI service). Any other way of
     * passing one is dropped; it goes to the first host only, never across a redirect to another host.
     */
    authorization?: string;
  },
) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;
/** Streamed bodies: cut after this long without data, and after this long in all. */
const STREAM_IDLE_MS = 15_000;
const STREAM_TOTAL_MS = 90_000;
const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Statuses whose response cannot carry a body. */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
/** Headers never sent upstream, whoever asks. */
const NEVER_SENT = new Set(['cookie', 'cookie2', 'authorization', 'proxy-authorization', 'host', 'connection', 'transfer-encoding', 'content-length']);
const USER_AGENT = 'Globrr (album preview)';

// ---------------------------------------------------------------------------------------------
// Addresses

/** 32-bit value of a dotted-quad IPv4 address (the canonical form only). */
function v4Value(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return null;
  return parts.reduce((n, p) => n * 256 + Number(p), 0);
}

const V4_BLOCKED: [number, number][] = ([
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const).map(([base, bits]) => [v4Value(base)!, bits]);

function v4Public(n: number): boolean {
  return !V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

/** The eight 16-bit groups of an IPv6 address (an embedded dotted IPv4 tail is accepted). */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = v4Value(tail[2]);
    if (n === null) return null;
    s = `${tail[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (h: string) => (h === '' ? [] : h.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill(0), ...rest];
  return groups.some((g) => Number.isNaN(g)) ? null : groups;
}

function v6Public(g: number[]): boolean {
  const v4 = (hi: number, lo: number) => v4Public(hi * 65536 + lo);
  // ::ffff:a.b.c.d (IPv4-mapped): the IPv4 address decides.
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4(g[6], g[7]);
  // 64:ff9b::a.b.c.d (NAT64, well-known prefix): the IPv4 address behind it decides.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]);
  // Only global unicast (2000::/3) is public: this leaves out ::, ::1, ::/96, fc00::/7, fe80::/10, fec0::/10, ff00::/8, 100::/64…
  if ((g[0] & 0xe000) !== 0x2000) return false;
  if (g[0] === 0x2001 && g[1] < 0x0200) return false;   // 2001::/23, IETF special purpose (Teredo, benchmarking…)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;   // documentation
  if (g[0] === 0x3fff && g[1] < 0x1000) return false;   // documentation (3fff::/20)
  if (g[0] === 0x2002) return v4(g[1], g[2]);   // 6to4: the IPv4 address it wraps decides
  return true;
}

/** Whether a literal IP address (as DNS returns it) is a public unicast address. Anything else, including non-IPs, is not. */
export function isPublicAddress(ip: string): boolean {
  if (typeof ip !== 'string') return false;
  const kind = isIP(ip);
  if (kind === 4) {
    const n = v4Value(ip);
    return n !== null && v4Public(n);
  }
  if (kind === 6) {
    // A zone index (`fe80::1%eth0`) only exists on link-local addresses: never public.
    if (ip.includes('%')) return false;
    const g = v6Groups(ip);
    return g !== null && v6Public(g);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Hosts

/** `hostname` of a URL without IPv6 brackets or a trailing dot, lower case (the URL parser already did IDN and IPv4 forms). */
const bareHost = (hostname: string) => hostname.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '').toLowerCase();

type Allowed = { host: string; port: string };

/** PHOTO_ALLOWED_HOSTS entries, normalized as a URL would be: `photos.home.example` (port 443) or `photos.home.example:2283` (that port only). */
function parseAllowed(entries: string[]): Allowed[] {
  const out: Allowed[] = [];
  for (const raw of entries) {
    const entry = raw.trim();
    if (!entry || /[/?#@\s]/.test(entry)) continue;
    try {
      const u = new URL(`https://${entry}`);
      const explicitPort = /:\d+$/.test(entry) && !/^\[[^\]]*\]$/.test(entry);
      out.push({ host: bareHost(u.hostname), port: explicitPort ? u.port || '443' : '443' });
    } catch {
      console.warn(`PHOTO_ALLOWED_HOSTS: ignoring "${entry}"`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Transport

type Transport = (url: URL, addresses: string[], init: { method: string; headers: Headers; body?: string; signal: AbortSignal }) => Promise<Response>;

/** Keep-alive sockets: each one was opened to an address checked at the time. */
const agent = new Agent({ keepAlive: true, maxSockets: 16, maxTotalSockets: 64, timeout: 30_000 });

/**
 * Node's own HTTPS client, told to connect to the addresses that were checked: its `lookup`
 * answers with them instead of asking DNS again. TLS still verifies the certificate against
 * the host name (SNI and certificate check use `servername`, not the address).
 */
const pinnedTransport: Transport = (url, addresses, init) =>
  new Promise((resolve, reject) => {
    const host = bareHost(url.hostname);
    const pinned: LookupFunction = (_name, options, callback) => {
      const all = addresses.map((address) => ({ address, family: isIP(address) }));
      if ((options as { all?: boolean }).all) (callback as any)(null, all);
      else callback(null, all[0].address, all[0].family);
    };
    const headers: Record<string, string> = { host: url.host };
    init.headers.forEach((v, k) => { headers[k] = v; });
    if (init.body !== undefined) headers['content-length'] = String(Buffer.byteLength(init.body));
    const req = httpsRequest({
      protocol: 'https:',
      hostname: host,
      port: url.port || 443,
      path: `${url.pathname}${url.search}`,
      method: init.method,
      headers,
      agent,
      lookup: pinned,
      servername: isIP(host) ? undefined : host,
      signal: init.signal,
    }, (res: IncomingMessage) => {
      const out = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) {
        try { out.append(res.rawHeaders[i], res.rawHeaders[i + 1]); } catch { /* a header the Fetch API refuses: dropped */ }
      }
      const status = res.statusCode ?? 502;
      if (status < 200 || status > 599) {
        res.destroy();
        reject(new Error(`upstream answered ${status}`));
        return;
      }
      const body = NULL_BODY.has(status) ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>);
      if (!body) res.resume();
      resolve(new Response(body, { status, statusText: res.statusMessage ?? '', headers: out }));
    });
    req.on('error', reject);
    req.end(init.body);
  });

/** `p`, or a rejection as soon as `signal` aborts. */
function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * The body, failing once more than `max` bytes went through it or as soon as `signal` aborts.
 * `onChunk` runs at each piece of data, `done` once when the body ends in any way.
 */
function guarded(body: ReadableStream<Uint8Array>, max: number, signal: AbortSignal, onChunk: () => void, done: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let seen = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const r = await abortable(reader.read(), signal);
        if (r.done) {
          done();
          controller.close();
          return;
        }
        seen += r.value.byteLength;
        if (seen > max) throw new TooLarge();
        onChunk();
        controller.enqueue(r.value);
      } catch (err) {
        done();
        reader.cancel(err).catch(() => {});
        controller.error(err);
      }
    },
    cancel(reason) {
      done();
      return reader.cancel(reason);
    },
  });
}

/** An unref'd timer: a pending limit never keeps the process alive. */
const timer = (ms: number, fn: () => void) => {
  const t = setTimeout(fn, ms);
  t.unref?.();
  return t;
};

// ---------------------------------------------------------------------------------------------

export function createSafeFetch(opts: {
  allowedHosts: string[];
  lookup?: (host: string) => Promise<string[]>;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** limits of streamed bodies (tests shorten them) */
  streamIdleMs?: number;
  streamTotalMs?: number;
}): SafeFetch {
  const allowed = parseAllowed(opts.allowedHosts);
  const resolve = opts.lookup ?? (async (host: string) => (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const streamIdleMs = opts.streamIdleMs ?? STREAM_IDLE_MS;
  const streamTotalMs = opts.streamTotalMs ?? STREAM_TOTAL_MS;
  // Tests hand in a fake `fetch`; it receives the checked request but cannot be pinned to an address.
  const injected = opts.fetch;
  const transport: Transport = injected
    ? (url, _addresses, init) => injected(url.href, { method: init.method, headers: init.headers, body: init.body, signal: init.signal, redirect: 'manual' })
    : pinnedTransport;

  const isAllowed = (url: URL) => {
    const host = bareHost(url.hostname);
    const port = url.port || '443';
    return allowed.some((a) => a.host === host && a.port === port);
  };

  /** The addresses to connect to, or a refusal. `exempt`: the allow-list applies to this hop. */
  async function check(raw: string | URL, exempt: (url: URL) => boolean, signal: AbortSignal): Promise<{ url: URL; addresses: string[] }> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new BlockedAddress('not an address');
    }
    if (url.protocol !== 'https:') throw new BlockedAddress('only https is allowed');
    if (url.username || url.password) throw new BlockedAddress('credentials in the address');
    const host = bareHost(url.hostname);
    if (!host) throw new BlockedAddress('no host');
    const listed = exempt(url);
    if (isIP(host)) {
      if (!listed) throw new BlockedAddress('bare IP address');
      return { url, addresses: [host] };
    }
    // The name lookup counts in the time limit too.
    const addresses = await abortable(resolve(host), signal);
    if (!Array.isArray(addresses) || addresses.length === 0) throw new Error(`${host} does not resolve`);
    if (!listed && !addresses.every(isPublicAddress)) throw new BlockedAddress('private address');
    if (!addresses.every((a) => isIP(a))) throw new BlockedAddress('lookup returned a non-address');
    return { url, addresses };
  }

  return async (input, init = {}) => {
    const maxBytes = init.maxBytes ?? DEFAULT_MAX_BYTES;
    const limit = typeof init.timeoutMs === 'number' && init.timeoutMs > 0 ? Math.min(init.timeoutMs, MAX_TIMEOUT_MS) : timeoutMs;
    // One controller for the whole exchange: the time limit, the caller's deadline and, for a
    // streamed body, the idle and total limits all abort it.
    const ctl = new AbortController();
    const signal = ctl.signal;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const stopTimers = () => { for (const t of timers.splice(0)) clearTimeout(t); };
    const abortWith = (reason: unknown) => { stopTimers(); ctl.abort(reason); };
    const timedOut = (what: string) => () => abortWith(new DOMException(`${what} timed out`, 'TimeoutError'));
    timers.push(timer(limit, timedOut('request')));
    const outer = init.signal;
    const onOuter = () => abortWith(outer!.reason);
    if (outer?.aborted) onOuter();
    else outer?.addEventListener('abort', onOuter, { once: true });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      stopTimers();
      outer?.removeEventListener('abort', onOuter);
    };

    try {
      let method: string = init.method ?? 'GET';
      let body = init.body;
      let headers = new Headers();
      for (const [k, v] of Object.entries(init.headers ?? {})) if (!NEVER_SENT.has(k.toLowerCase())) headers.set(k, v);
      if (init.authorization !== undefined) headers.set('authorization', init.authorization);
      if (!headers.has('user-agent')) headers.set('user-agent', USER_AGENT);
      if (!injected) headers.set('accept-encoding', 'identity');

      const first = await check(input, isAllowed, signal);
      const firstHost = first.url.host;
      // A redirect may only rely on the allow-list while it stays on the host first asked for:
      // a public address must not be able to bounce the server into an allow-listed private one.
      const sameListedHost = (u: URL) => u.host === firstHost && isAllowed(u);
      let hop = first;
      for (let redirects = 0; ; redirects++) {
        signal.throwIfAborted();
        const res = await transport(hop.url, hop.addresses, { method, headers, body, signal });
        const location = res.headers.get('location');
        if (init.redirect !== 'manual' && REDIRECTS.has(res.status) && location) {
          await res.body?.cancel().catch(() => {});
          if (redirects >= MAX_REDIRECTS) throw new Error('too many redirects');
          let next: URL;
          try {
            next = new URL(location, hop.url);
          } catch {
            throw new BlockedAddress('invalid redirect');
          }
          if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
            method = 'GET';
            body = undefined;
            headers.delete('content-type');
          }
          if (next.host !== hop.url.host) {
            // Another host gets neither the body nor the caller's headers, only what any client sends.
            if (body !== undefined) throw new Error('redirect of a request body to another host');
            const kept = new Headers();
            for (const k of ['accept', 'user-agent', 'accept-encoding']) {
              const v = headers.get(k);
              if (v !== null) kept.set(k, v);
            }
            headers = kept;
          }
          hop = await check(next, sameListedHost, signal);
          continue;
        }
        const length = Number(res.headers.get('content-length'));
        if (Number.isFinite(length) && length > maxBytes) {
          await res.body?.cancel().catch(() => {});
          throw new TooLarge();
        }
        const out = new Headers(res.headers);
        out.delete('set-cookie');
        if (!res.body) {
          finish();
          return new Response(null, { status: res.status, statusText: res.statusText, headers: out });
        }
        let onChunk = () => {};
        if (init.streamBody) {
          // Headers are in: the request limit ends here, the body gets its own limits.
          stopTimers();
          timers.push(timer(streamTotalMs, timedOut('body')));
          let idle = timer(streamIdleMs, timedOut('body (idle)'));
          timers.push(idle);
          onChunk = () => {
            clearTimeout(idle);
            idle = timer(streamIdleMs, timedOut('body (idle)'));
            timers.push(idle);
            if (timers.length > 64) timers.splice(1, timers.length - 2);   // keep the total timer and the current idle one
          };
        }
        return new Response(guarded(res.body, maxBytes, signal, onChunk, finish), { status: res.status, statusText: res.statusText, headers: out });
      }
    } catch (err) {
      finish();
      throw err;
    }
  };
}
