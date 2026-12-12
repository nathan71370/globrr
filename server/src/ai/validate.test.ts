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

test('overseas territories missing from the bundled list are kept under their state, with the model’s coordinates', () => {
  const out = cleanIdeas({
    ideas: [
      { place: 'Saint-Gilles-les-Bains', countryCode: 'RE', lat: -21.05, lng: 55.22, why: 'Lagoon.', when: 'May' },
      { place: 'Deshaies', countryCode: 'gp', lat: 16.3, lng: -61.79, why: 'Beaches.', when: 'March' },
      { place: 'Tenerife', countryCode: 'IC', lat: 28.29, lng: -16.63, why: 'Mild winter.', when: 'January' },
      { place: 'Gibraltar', countryCode: 'GI', lat: 36.14, lng: -5.35, why: 'The Rock.', when: 'April' },
      { place: 'Bonaire', countryCode: 'BQ', lat: 12.15, lng: -68.27, why: 'Diving.', when: 'All year' },
      { place: 'Nowhere', countryCode: 'QQ', lat: 0, lng: 0, why: 'x', when: 'x' },
    ],
    note: '',
  }, { excludeVisited: false, visited: [] })!;
  assert.deepEqual(out.ideas.map((i) => [i.place, i.countryCode, i.lat, i.lng]), [
    ['Saint-Gilles-les-Bains', 'FR', -21.05, 55.22],
    ['Deshaies', 'FR', 16.3, -61.79],
    ['Tenerife', 'ES', 28.29, -16.63],
    ['Gibraltar', 'GB', 36.14, -5.35],
    ['Bonaire', 'NL', 12.15, -68.27],
  ]);
});

test('a place in a listed territory given under its state is filed under the territory (Maupiti: French Polynesia, not France)', () => {
  const out = cleanIdeas({ ideas: [
    { place: 'Maupiti', countryCode: 'FR', lat: -16.45, lng: -152.25, why: 'Lagoon.', when: 'May' },
    { place: 'Bora Bora', countryCode: 'FR', lat: -16.5, lng: -151.74, why: 'Lagoon.', when: 'May' },
    { place: 'Annecy', countryCode: 'FR', lat: 45.9, lng: 6.13, why: 'Lake.', when: 'June' },
    { place: 'Geneva side', countryCode: 'FR', lat: 46.2, lng: 6.15, why: 'Near the border.', when: 'June' },
    { place: 'Nouméa', countryCode: 'NC', lat: -22.27, lng: 166.45, why: 'Lagoon.', when: 'October' },
    { place: 'Deshaies, Guadeloupe', countryCode: 'FR', lat: 16.3, lng: -61.79, why: 'Beaches.', when: 'March' },
  ], note: '' }, { excludeVisited: true, visited: ['FR'] });
  // France is visited: its mainland ideas go, the Polynesian ones stay under their own name
  assert.deepEqual(out!.ideas.map((i) => [i.place, i.countryCode]), [['Maupiti', 'PF'], ['Bora Bora', 'PF'], ['Nouméa', 'NC']]);
});

test('a territory counts as its state for “leave out visited”; a code the list has keeps its own (New Caledonia)', () => {
  const answer = { ideas: [
    { place: 'Réunion', countryCode: 'RE', lat: -21.1, lng: 55.5, why: 'Volcano.', when: 'May' },
    { place: 'Nouméa', countryCode: 'NC', lat: -22.27, lng: 166.45, why: 'Lagoon.', when: 'October' },
  ], note: '' };
  assert.deepEqual(cleanIdeas(answer, { excludeVisited: true, visited: ['FR'] })!.ideas.map((i) => i.countryCode), ['NC']);
});

test('control and invisible format characters are removed (the emoji joiner kept); texts are cut by code points', () => {
  const out = cleanIdeas({ ideas: [{ place: 'Ba‮li​\u0007', countryCode: 'ID', lat: -8.4, lng: 115.2, why: `Family 👨‍👩‍👧 ${'😀'.repeat(500)}`, when: 'May' }], note: '' }, { excludeVisited: false, visited: [] })!;
  assert.equal(out.ideas[0].place, 'Bali');
  assert.ok(out.ideas[0].why.includes('👨‍👩‍👧'));
  assert.equal([...out.ideas[0].why].length, LIMITS.why);
  assert.ok(!/[\uD800-\uDBFF]…$/.test(out.ideas[0].why), 'no half emoji before the ellipsis');
});
