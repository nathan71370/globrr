import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { BlockedAddress, createSafeFetch, isPublicAddress } from './safeFetch.ts';

test('isPublicAddress', () => {
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) assert.ok(isPublicAddress(ip), ip);
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip'])
    assert.ok(!isPublicAddress(ip), ip);
});
test('refusals send nothing', async () => {
  let sent = 0;
  const f = createSafeFetch({ allowedHosts: [], lookup: async (h) => (h === 'rebind.example.com' ? ['93.184.216.34', '10.0.0.5'] : h === 'ok.example.com' ? ['93.184.216.34'] : ['192.168.1.2']), fetch: (async () => { sent++; return new Response('x'); }) as any });
  for (const url of ['http://ok.example.com/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://home.example.com/a', 'https://rebind.example.com/a', 'ftp://ok.example.com/a'])
    await assert.rejects(f(url), BlockedAddress, url);
  assert.equal(sent, 0);
  assert.equal(await (await f('https://ok.example.com/a')).text(), 'x');
});
test('allow-listed host may be private; a redirect to a private host is refused', async () => {
  const lookup = async (h: string) => (h === 'photos.home.example' ? ['192.168.1.2'] : h === 'evil.example.com' ? ['93.184.216.34'] : ['10.0.0.9']);
  const fetchFn = (async (u: any) => (String(u).includes('evil') ? new Response(null, { status: 302, headers: { location: 'https://inside.example.com/secret' } }) : new Response('album'))) as any;
  const f = createSafeFetch({ allowedHosts: ['Photos.Home.Example'], lookup, fetch: fetchFn });
  assert.equal(await (await f('https://photos.home.example/api/x')).text(), 'album');
  await assert.rejects(f('https://evil.example.com/a'), BlockedAddress);
});
test('size and time are bounded', async () => {
  const big = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async () => new Response('x'.repeat(2000))) as any });
  await assert.rejects(async () => { await (await big('https://ok.example.com/a', { maxBytes: 1000 })).arrayBuffer(); });
  const slow = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], timeoutMs: 50, fetch: ((_u: any, init: any) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))))) as any });
  await assert.rejects(slow('https://ok.example.com/a'));
});

// Beyond the brief's four tests: encodings, the allow-list's shape, redirects and what is sent.
test('isPublicAddress: special ranges and embedded IPv4', () => {
  for (const ip of ['1.1.1.1', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:808:808::1', '2a01:cb00::1'])
    assert.ok(isPublicAddress(ip), ip);
  for (const ip of ['255.255.255.255', '240.0.0.1', '198.18.0.1', '192.0.2.1', '203.0.113.9', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::ffff:100.64.0.1', '::127.0.0.1',
    '64:ff9b::a00:1', '2002:a00:1::1', '2001:db8::1', 'ff02::1', 'fec0::1', 'FE80::1', 'fe80::1%eth0', '100::1', '127.1', '0x7f000001', '2130706433', '017700000001', ''])
    assert.ok(!isPublicAddress(ip), ip);
});
test('IP literals in any spelling, trailing dots and odd hosts are refused', async () => {
  let sent = 0;
  const looked: string[] = [];
  const f = createSafeFetch({ allowedHosts: [], lookup: async (h) => { looked.push(h); return h === 'localhost' || h === 'localhost.' ? ['127.0.0.1'] : ['93.184.216.34']; }, fetch: (async () => { sent++; return new Response('x'); }) as any });
  for (const url of ['https://2130706433/a', 'https://0x7f.1/a', 'https://0177.0.0.1/a', 'https://127.0.0.1./a', 'https://[::ffff:127.0.0.1]/a', 'https://[::ffff:7f00:1]/a',
    'https://8.8.8.8/a', 'https://localhost/a', 'https://LOCALHOST./a', 'https://user:pw@ok.example.com/a', 'not a url', 'data:text/plain,x', 'file:///etc/passwd'])
    await assert.rejects(f(url), BlockedAddress, url);
  assert.equal(sent, 0);
  assert.ok(looked.every((h) => h === h.toLowerCase()), 'host names are looked up normalized');
});
test('the allow-list: exact names, case, trailing dot, ports, IP entries, IDN', async () => {
  const lookup = async () => ['192.168.1.2'];
  const ok = (async () => new Response('ok')) as any;
  const f = createSafeFetch({ allowedHosts: [' Photos.Home.Example. ', 'nas.home.example:2283', '192.168.1.3', 'bücher.example', ''], lookup, fetch: ok });
  for (const url of ['https://photos.home.example/a', 'https://PHOTOS.home.example./a', 'https://photos.home.example:8443/a', 'https://nas.home.example:2283/a', 'https://192.168.1.3/a', 'https://xn--bcher-kva.example/a', 'https://BÜCHER.example/a'])
    assert.equal(await (await f(url)).text(), 'ok', url);
  for (const url of ['https://nas.home.example/a', 'https://nas.home.example:2284/a', 'https://sub.photos.home.example/a', 'https://photos.home.example.evil.example/a', 'https://192.168.1.4/a', 'https://3232235780/a'])
    await assert.rejects(f(url), BlockedAddress, url);
  // the decimal spelling of an allow-listed IP is the same host
  assert.equal(await (await f(`https://${0xc0a80103}/a`)).text(), 'ok');
});
test('redirects: re-checked, at most 3, allow-list exemption kept to the first host, method rules', async () => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const routes: Record<string, () => Response> = {
    'https://a.example.com/loop': () => new Response(null, { status: 302, headers: { location: '/loop' } }),
    'https://a.example.com/to-home': () => new Response(null, { status: 301, headers: { location: 'https://photos.home.example/x' } }),
    'https://photos.home.example/hop': () => new Response(null, { status: 302, headers: { location: '/x' } }),
    'https://photos.home.example/x': () => new Response('home'),
    'https://a.example.com/post303': () => new Response(null, { status: 303, headers: { location: 'https://b.example.com/done' } }),
    'https://a.example.com/post307': () => new Response(null, { status: 307, headers: { location: 'https://b.example.com/done' } }),
    'https://a.example.com/to-http': () => new Response(null, { status: 302, headers: { location: 'http://b.example.com/done' } }),
    'https://b.example.com/done': () => new Response('done'),
  };
  const fetchFn = (async (u: any, init: any) => { calls.push({ url: String(u), method: init.method, body: init.body }); return routes[String(u)](); }) as any;
  const lookup = async (h: string) => (h === 'photos.home.example' ? ['192.168.1.2'] : ['93.184.216.34']);
  const f = createSafeFetch({ allowedHosts: ['photos.home.example'], lookup, fetch: fetchFn });
  await assert.rejects(f('https://a.example.com/loop'));
  assert.equal(calls.length, 4, 'the first request and 3 redirects');
  await assert.rejects(f('https://a.example.com/to-home'), BlockedAddress);   // a public host cannot bounce into the allow-listed private one
  assert.equal(await (await f('https://photos.home.example/hop')).text(), 'home');   // within the allow-listed host itself
  await assert.rejects(f('https://a.example.com/to-http'), BlockedAddress);
  calls.length = 0;
  assert.equal(await (await f('https://a.example.com/post303', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).text(), 'done');
  assert.deepEqual(calls.map((c) => [c.method, c.body ?? null]), [['POST', '{}'], ['GET', null]]);
  calls.length = 0;
  await f('https://a.example.com/post307', { method: 'POST', body: '{}' });
  assert.deepEqual(calls.map((c) => [c.method, c.body ?? null]), [['POST', '{}'], ['POST', '{}']]);
  const manual = await f('https://a.example.com/loop', { redirect: 'manual' });
  assert.equal(manual.status, 302);
});
test('only the caller’s own headers are sent, never cookies; content-length over the limit is refused', async () => {
  let seen: Headers | undefined;
  const f = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], fetch: (async (_u: any, init: any) => { seen = new Headers(init.headers); return new Response('x', { headers: { 'content-length': '5000', 'set-cookie': 'a=b' } }); }) as any });
  await assert.rejects(f('https://ok.example.com/a', { headers: { Cookie: 'sid=1', Authorization: 'Bearer x', accept: 'application/json' }, maxBytes: 1000 }));
  assert.equal(seen!.get('cookie'), null);
  assert.equal(seen!.get('authorization'), null);
  assert.equal(seen!.get('accept'), 'application/json');
  const res = await f('https://ok.example.com/a');
  assert.equal(res.headers.get('set-cookie'), null);
});
test('the real transport connects to the address that was checked, not to a fresh resolution', async () => {
  // A plain TCP listener on loopback: the TLS handshake fails, but the connection proves where the request went.
  let connections = 0;
  const server = createServer((s) => { connections++; s.destroy(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as any).port;
  try {
    // `pinned.invalid` cannot resolve through DNS (.invalid is reserved): only the checked address can be used.
    const f = createSafeFetch({ allowedHosts: ['pinned.invalid'], lookup: async () => ['127.0.0.1'], timeoutMs: 2000 });
    await assert.rejects(f(`https://pinned.invalid:${port}/a`));
    assert.equal(connections, 1);
    // Without the allow-list the same check refuses before connecting.
    const g = createSafeFetch({ allowedHosts: [], lookup: async () => ['127.0.0.1'], timeoutMs: 2000 });
    await assert.rejects(g(`https://pinned.invalid:${port}/a`), BlockedAddress);
    assert.equal(connections, 1);
  } finally {
    server.close();
  }
});
test('a call may ask for a longer time limit, within a ceiling', async () => {
  const hang = ((_u: any, init: any) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))))) as any;
  const f = createSafeFetch({ allowedHosts: [], lookup: async () => ['93.184.216.34'], timeoutMs: 20, fetch: hang });
  const t0 = Date.now();
  await assert.rejects(f('https://ok.example.com/a', { timeoutMs: 120 }));
  assert.ok(Date.now() - t0 >= 100, 'waited for the longer limit');
});
test('a name lookup that hangs is bounded by the time limit too', async () => {
  let sent = 0;
  const f = createSafeFetch({ allowedHosts: [], timeoutMs: 30, lookup: () => new Promise<string[]>(() => {}), fetch: (async () => { sent++; return new Response('x'); }) as any });
  await assert.rejects(f('https://ok.example.com/a'));
  assert.equal(sent, 0);
});
