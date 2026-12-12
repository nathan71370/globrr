import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyBoxFromSecret, keyBoxOf, SECRET_FILE, serverKeyBox } from './keyBox.ts';

const KEY = 'sk-ant-api03-example-key-0123456789abcdef';

test('a sealed key opens again with the same secret, for the same account only', () => {
  const box = keyBoxFromSecret('a long random string');
  const sealed = box.seal(KEY, 7);
  assert.equal(box.open(sealed, 7), KEY);
  assert.equal(keyBoxFromSecret('a long random string').open(sealed, 7), KEY, 'the same secret after a restart');
  assert.equal(box.open(sealed, 8), null, 'moved to another account');
  assert.ok(!Buffer.from(sealed).toString('latin1').includes('example-key'), 'no plain text inside');
});

test('every write gets its own IV: the same key never seals to the same bytes', () => {
  const box = keyBoxFromSecret('s');
  const a = Buffer.from(box.seal(KEY, 1));
  const b = Buffer.from(box.seal(KEY, 1));
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(a.subarray(1, 13), b.subarray(1, 13));
});

test('a wrong secret, a tampered or truncated value: null, never a throw', () => {
  const sealed = Buffer.from(keyBoxFromSecret('right').seal(KEY, 1));
  assert.equal(keyBoxFromSecret('wrong').open(sealed, 1), null);
  for (const i of [0, 5, 20, sealed.length - 1]) {
    const bad = Buffer.from(sealed);
    bad[i] ^= 0x01;
    assert.equal(keyBoxFromSecret('right').open(bad, 1), null, `byte ${i} flipped`);
  }
  assert.equal(keyBoxFromSecret('right').open(sealed.subarray(0, 20), 1), null);
  assert.equal(keyBoxFromSecret('right').open(new Uint8Array(0), 1), null);
  assert.throws(() => keyBoxOf(new Uint8Array(16)));
});

test('without SECRET_KEY: a 32-byte file made once in the data directory, mode 0600, reused after', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'globrr-ai-')), 'data');
  const box = serverKeyBox({ dataDir: dir });
  const path = join(dir, SECRET_FILE);
  const first = readFileSync(path);
  assert.equal(first.length, 32);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const sealed = box.seal(KEY, 3);
  assert.equal(serverKeyBox({ dataDir: dir }).open(sealed, 3), KEY);
  assert.deepEqual(readFileSync(path), first, 'not replaced');
  // SECRET_KEY wins over the file; a key sealed with the file then no longer opens
  assert.equal(serverKeyBox({ dataDir: dir, secret: 'other' }).open(sealed, 3), null);
  writeFileSync(path, 'short');
  assert.throws(() => serverKeyBox({ dataDir: dir }), /32 bytes/);
});
