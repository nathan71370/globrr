import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countryInfos } from '../countries.ts';
import { cleanIdeas, kmToBox, LIMITS } from './validate.ts';

const idea = (o: Record<string, unknown> = {}) => ({ place: 'Zanzibar', countryCode: 'TZ', lat: -6.16, lng: 39.2, why: 'White sand, 30 °C in October.', when: 'June to October', ...o });
const none = { excludeVisited: false, visited: [] };

test('a good answer comes back as it is', () => {
  assert.deepEqual(cleanIdeas({ ideas: [idea()], note: '' }, none), { ideas: [idea()] });
});

test('unknown or malformed countries are dropped; codes are read in any case', () => {
  const out = cleanIdeas({ ideas: [idea({ countryCode: 'ZZ' }), idea({ countryCode: 'TZA' }), idea({ countryCode: 7 }), idea({ countryCode: 'tz', place: 'Pemba' })] }, none)!;
  assert.deepEqual(out.ideas.map((i) => [i.place, i.countryCode]), [['Pemba', 'TZ']]);
});

test('coordinates outside the country (or not numbers) are replaced by the country point, near ones are kept', () => {
  const tz = countryInfos().find((c) => c.code === 'TZ')!;
  const out = cleanIdeas({ ideas: [
    idea({ place: 'Wrong', lat: 48.85, lng: 2.35 }),          // Paris, not Tanzania
    idea({ place: 'Text', lat: '-6', lng: null }),
    idea({ place: 'Out of range', lat: 123, lng: 39 }),
    idea({ place: 'Offshore', lat: -6.5, lng: 41.2 }),        // the sea east of Zanzibar, within 300 km
  ] }, none)!;
  for (const i of out.ideas.slice(0, 3)) assert.deepEqual([i.lng, i.lat], tz.point, i.place);
  assert.deepEqual([out.ideas[3].lat, out.ideas[3].lng], [-6.5, 41.2]);
});

test('a place in an outlying part of a country keeps its coordinates (countryAt agrees)', () => {
  const out = cleanIdeas({ ideas: [idea({ place: 'Honolulu', countryCode: 'US', lat: 21.31, lng: -157.86 })] }, none)!;
  assert.deepEqual([out.ideas[0].lat, out.ideas[0].lng], [21.31, -157.86]);
});

test('texts are trimmed, spaces collapsed and capped; an idea without place or reason is dropped', () => {
  const out = cleanIdeas({ ideas: [
    idea({ place: `  ${'P'.repeat(200)}  `, why: `a\n\n b   ${'w'.repeat(1000)}`, when: 'x'.repeat(500) }),
    idea({ place: '   ' }),
    idea({ place: 'Mafia', why: '' }),
    idea({ place: 'Kilwa', when: 42 }),
  ] }, none)!;
  assert.equal(out.ideas.length, 2);
  assert.equal(out.ideas[0].place.length, LIMITS.place);
  assert.ok(out.ideas[0].why.startsWith('a b w'));
  assert.equal(out.ideas[0].why.length, LIMITS.why);
  assert.equal(out.ideas[0].when.length, LIMITS.when);
  assert.equal(out.ideas[1].when, '');
});

test('duplicates are removed, visited countries too when asked, and six at most', () => {
  const many = ['MV', 'SC', 'MU', 'TZ', 'KE', 'MZ', 'MG', 'ZA'].map((c, i) => idea({ countryCode: c, place: `Place ${i}`, lat: undefined, lng: undefined }));
  const dup = idea({ place: 'zanzibar' });
  const out = cleanIdeas({ ideas: [idea(), dup, ...many] }, { excludeVisited: true, visited: ['MV', 'SC'] })!;
  assert.equal(out.ideas.length, 6);
  assert.deepEqual(out.ideas.map((i) => i.countryCode), ['TZ', 'MU', 'TZ', 'KE', 'MZ', 'MG']);
  // not asked: visited countries stay
  assert.equal(cleanIdeas({ ideas: [idea({ countryCode: 'MV', place: 'Malé', lat: 4.17, lng: 73.51 })] }, { excludeVisited: false, visited: ['MV'] })!.ideas.length, 1);
});

test('no idea but a note: the note alone; nothing at all or not an object: null', () => {
  assert.deepEqual(cleanIdeas({ ideas: [], note: '  I suggest places to travel to.  ' }, none), { ideas: [], note: 'I suggest places to travel to.' });
  for (const raw of [{ ideas: [] }, { ideas: [idea({ countryCode: 'ZZ' })], note: '' }, null, 'text', [idea()], { ideas: 'x' }]) assert.equal(cleanIdeas(raw, none), null, JSON.stringify(raw));
});

test('kmToBox: zero inside, measured outside, across the antimeridian too', () => {
  assert.equal(kmToBox(0, 0, [[-1, -1], [1, 1]]), 0);
  assert.ok(Math.abs(kmToBox(0, 2, [[-1, -1], [1, 1]]) - 111.2) < 1);
  // a box written past 180 (east = 190): a point at -175 is inside it
  assert.equal(kmToBox(0, -175, [[170, -5], [190, 5]]), 0);
});
