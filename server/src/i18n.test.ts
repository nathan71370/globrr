import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './apptest.ts';
import { pack, unpack } from './i18n.ts';

const en = { 'accept-language': 'en' };

test('les messages d’erreur suivent la langue demandée, français par défaut', async () => {
  const r = rig();
  r.setMembers(null);
  const get = (headers?: Record<string, string>) => r.app.request('/api/members', { headers }).then((x) => x.json());
  assert.deepEqual(await get(), { error: 'identite_indisponible', message: 'La liste des membres est indisponible pour le moment.' });
  assert.equal((await get(en)).message, 'The member list is unavailable right now.');
  assert.equal((await get({ 'accept-language': 'en-GB,en;q=0.9,fr;q=0.8' })).message, 'The member list is unavailable right now.');
  assert.equal((await get({ 'accept-language': 'de' })).message, 'La liste des membres est indisponible pour le moment.');
});

test('une erreur gardée en base se relit dans les deux langues, un ancien texte reste tel quel', () => {
  const stored = pack({ fr: 'Le service ne répond pas.', en: 'The service is not responding.' });
  assert.equal(unpack(stored, 'fr'), 'Le service ne répond pas.');
  assert.equal(unpack(stored, 'en'), 'The service is not responding.');
  assert.equal(unpack('Vieux message en français.', 'en'), 'Vieux message en français.');
  assert.equal(unpack('{pas du json', 'en'), '{pas du json');
  assert.equal(unpack(null, 'en'), null);
});
