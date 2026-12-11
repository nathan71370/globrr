import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectAlbum, normalizeAlbumUrl } from './detect.ts';

test('normalizeAlbumUrl', () => {
  assert.equal(normalizeAlbumUrl(null), null);
  assert.equal(normalizeAlbumUrl('  '), null);
  assert.equal(normalizeAlbumUrl(' https://photos.example.com/share/abc '), 'https://photos.example.com/share/abc');
  for (const bad of ['http://photos.example.com/share/abc', 'javascript:alert(1)', 'not a url', 'https://user:pw@example.com/x', 'https://example.com/' + 'a'.repeat(500), 42])
    assert.equal(normalizeAlbumUrl(bad), undefined);
});
test('detectAlbum', () => {
  const key = 'Xk3'.repeat(22);
  assert.deepEqual(detectAlbum(`https://photos.example.com/share/${key}`), { provider: 'immich', origin: 'https://photos.example.com', key, slug: false });
  assert.deepEqual(detectAlbum('https://photos.example.com:2283/s/japan-2025'), { provider: 'immich', origin: 'https://photos.example.com:2283', key: 'japan-2025', slug: true });
  assert.deepEqual(detectAlbum('https://www.icloud.com/sharedalbum/#B0aGWZuqDGlvwvM'), { provider: 'icloud', token: 'B0aGWZuqDGlvwvM' });
  assert.deepEqual(detectAlbum('https://www.icloud.com/sharedalbum/fr-fr/#B0aGWZuqDGlvwvM'), { provider: 'icloud', token: 'B0aGWZuqDGlvwvM' });
  assert.deepEqual(detectAlbum('https://photos.app.goo.gl/AbCdEf123'), { provider: 'google' });
  assert.deepEqual(detectAlbum('https://photos.google.com/share/AF1Qip?key=x'), { provider: 'google' });
  assert.deepEqual(detectAlbum('https://example.com/share/short'), { provider: 'link' });
  assert.deepEqual(detectAlbum('https://example.com/my-holiday'), { provider: 'link' });
});
