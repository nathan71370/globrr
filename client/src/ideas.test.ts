import { describe, expect, test } from 'vitest';
import { ApiError } from './api.ts';
import { advancedShown, createIdeasStore, EXAMPLES, ideaPins, ideaWished, wishNoteWith, settingsPayload, keyOk, PROMPT_MAX, promptOk, PROVIDER_DEFAULTS, providerOfKey } from './ideas.ts';
import type { AiSettings, IdeasAnswer } from './types.ts';

const IDEA = { place: 'Zanzibar', countryCode: 'TZ', lat: -6.16, lng: 39.2, why: 'Warm.', when: 'June to October' };
const SETTINGS: AiSettings = { configured: true, readable: true, provider: 'anthropic', last4: 'abcd', baseUrl: null, model: null };
const NONE: AiSettings = { configured: false, readable: false, provider: null, last4: null, baseUrl: null, model: null };

describe('helpers', () => {
  test('a wish is 3 to 500 characters once trimmed', () => {
    expect(promptOk('ab')).toBe(false);
    expect(promptOk('  ab  ')).toBe(false);
    expect(promptOk('abc')).toBe(true);
    expect(promptOk('a'.repeat(PROMPT_MAX))).toBe(true);
    expect(promptOk('a'.repeat(PROMPT_MAX + 1))).toBe(false);
  });
  test('a key: printable, no space, 20 to 300 characters', () => {
    expect(keyOk('sk-ant-api03-0123456789abcdef')).toBe(true);
    expect(keyOk('  gsk_0123456789abcdefghij  ')).toBe(true);
    expect(keyOk('short')).toBe(false);
    expect(keyOk('with a space 0123456789abcdef')).toBe(false);
  });
  test('the provider follows the key; defaults per provider', () => {
    expect(providerOfKey('sk-ant-xyz')).toBe('anthropic');
    expect(providerOfKey('gsk_xyz')).toBe('openai');
    expect(PROVIDER_DEFAULTS.anthropic.model).toBe('claude-opus-5-5');
    expect(PROVIDER_DEFAULTS.openai.baseUrl).toBe('https://api.groq.com/openai/v1');
  });
  test('three examples in each language, all valid wishes', () => {
    for (const lang of ['fr', 'en'] as const) {
      expect(EXAMPLES[lang]).toHaveLength(3);
      for (const e of EXAMPLES[lang]) expect(promptOk(e)).toBe(true);
    }
  });
  test('pins in the answer order', () => {
    expect(ideaPins([IDEA, { ...IDEA, place: 'Pemba', lat: -5, lng: 39.7 }])).toEqual([{ lat: -6.16, lng: 39.2, label: 'Zanzibar' }, { lat: -5, lng: 39.7, label: 'Pemba' }]);
  });
});

describe('settings payload', () => {
  const SAVED: AiSettings = { configured: true, readable: true, provider: 'anthropic', last4: 'abcd', baseUrl: 'https://proxy.example.com', model: 'claude-opus-5-5' };
  const GROQ = 'gsk_0123456789abcdefghijKLMN';
  const ANT = 'sk-ant-api03-0123456789abcdefghij';

  test('a key of the other provider, advanced fields untouched: only the key (the server resets address and model)', () => {
    expect(settingsPayload({ apiKey: ` ${GROQ} `, baseUrl: null, model: null })).toEqual({ apiKey: GROQ });
  });
  test('only the fields edited in this session are sent, emptied ones as null (back to the default)', () => {
    expect(settingsPayload({ apiKey: GROQ, baseUrl: null, model: ' llama-3.3-70b ' })).toEqual({ apiKey: GROQ, model: 'llama-3.3-70b' });
    expect(settingsPayload({ apiKey: ANT, baseUrl: '  ', model: null })).toEqual({ apiKey: ANT, baseUrl: null });
    expect(settingsPayload({ apiKey: '', baseUrl: 'https://other.example.com/v1', model: '' })).toEqual({ baseUrl: 'https://other.example.com/v1', model: null });
  });
  test('what the advanced fields show: the saved values, none for a key of the other provider, the draft once edited', () => {
    expect(advancedShown({ saved: SAVED, apiKey: '', draft: null, field: 'model' })).toBe('claude-opus-5-5');
    expect(advancedShown({ saved: SAVED, apiKey: ANT, draft: null, field: 'baseUrl' })).toBe('https://proxy.example.com');
    expect(advancedShown({ saved: SAVED, apiKey: GROQ, draft: null, field: 'model' })).toBe('');
    expect(advancedShown({ saved: SAVED, apiKey: GROQ, draft: 'x', field: 'model' })).toBe('x');
    expect(advancedShown({ saved: null, apiKey: '', draft: null, field: 'model' })).toBe('');
  });
});

describe('ideas store', () => {
  test('asks with the trimmed wish and the checkbox, keeps the answer and the wish that gave it', async () => {
    const sent: unknown[] = [];
    const s = createIdeasStore({ ideas: async (b) => { sent.push(b); return { ideas: [IDEA] }; } });
    expect(s.getState().excludeVisited).toBe(true);
    s.getState().setPrompt('  white sand  ');
    s.getState().setExcludeVisited(false);
    const p = s.getState().ask();
    expect(s.getState().status).toBe('loading');
    await p;
    expect(sent).toEqual([{ prompt: 'white sand', excludeVisited: false }]);
    expect(s.getState()).toMatchObject({ status: 'done', answer: { ideas: [IDEA] }, asked: 'white sand', error: null });
  });
  test('a short wish or a second click while waiting sends nothing', async () => {
    let calls = 0;
    let release!: (a: IdeasAnswer) => void;
    const s = createIdeasStore({ ideas: () => { calls++; return new Promise((r) => { release = r; }); } });
    s.getState().setPrompt('ab');
    await s.getState().ask();
    expect(calls).toBe(0);
    s.getState().setPrompt('beach');
    const first = s.getState().ask();
    void s.getState().ask();
    expect(calls).toBe(1);
    release({ ideas: [] , note: 'n' });
    await first;
    expect(s.getState().answer).toEqual({ ideas: [], note: 'n' });
  });
  test('a failure keeps its code and sentence; no_key or bad_key reads the settings again; the last answer stays', async () => {
    let fail: ApiError | null = null;
    let reads = 0;
    const s = createIdeasStore({
      ideas: async () => { if (fail) throw fail; return { ideas: [IDEA] }; },
      aiSettings: async () => { reads++; return NONE; },
    });
    s.getState().setPrompt('beach');
    await s.getState().ask();
    fail = new ApiError(502, 'quota', 'Quota reached.');
    await s.getState().ask();
    expect(s.getState()).toMatchObject({ status: 'failed', error: { code: 'quota', message: 'Quota reached.' }, answer: { ideas: [IDEA] } });
    expect(reads).toBe(0);
    fail = new ApiError(409, 'no_key', 'Add a key.');
    await s.getState().ask();
    expect(s.getState().error?.code).toBe('no_key');
    expect(reads).toBe(1);
  });
  test('a network failure is unreachable', async () => {
    const s = createIdeasStore({ ideas: async () => { throw new ApiError(0, 'reseau', 'Could not connect.'); } });
    s.getState().setPrompt('beach');
    await s.getState().ask();
    expect(s.getState().error).toEqual({ code: 'reseau', message: 'Could not connect.' });
  });
  test('settings: read, saved (a key error then goes), removed; a failed save is said', async () => {
    const notes: string[] = [];
    let saveFails = false;
    const s = createIdeasStore({
      aiSettings: async () => NONE,
      saveAiSettings: async (b) => { if (saveFails) throw new ApiError(400, 'invalid', 'Bad key.'); return { ...SETTINGS, model: b.model ?? null }; },
      deleteAiSettings: async () => NONE,
      ideas: async () => { throw new ApiError(409, 'no_key', 'Add a key.'); },
      notify: (m) => notes.push(m),
    });
    await s.getState().loadSettings();
    expect(s.getState().settings).toEqual(NONE);
    s.getState().setPrompt('beach');
    await s.getState().ask();
    expect(s.getState().status).toBe('failed');
    expect(await s.getState().saveSettings({ apiKey: 'sk-ant-0123456789abcdefghij' })).toEqual(SETTINGS);
    expect(s.getState()).toMatchObject({ settings: SETTINGS, error: null, status: 'idle' });
    saveFails = true;
    expect(await s.getState().saveSettings({ apiKey: 'x' })).toBeNull();
    expect(notes).toEqual(['Bad key.']);
    expect(await s.getState().removeSettings()).toBe(true);
    expect(s.getState().settings).toEqual(NONE);
  });
  test('clear forgets the wish, the answer and the settings, and drops an answer still on its way', async () => {
    let release!: (a: IdeasAnswer) => void;
    const s = createIdeasStore({ ideas: () => new Promise((r) => { release = r; }), aiSettings: async () => SETTINGS });
    await s.getState().loadSettings();
    s.getState().setPrompt('beach');
    const p = s.getState().ask();
    s.getState().clear();
    release({ ideas: [IDEA] });
    await p;
    expect(s.getState()).toMatchObject({ prompt: '', status: 'idle', answer: null, asked: null, settings: null, excludeVisited: true });
  });
  test('the kept answer is read once when nothing is shown, with its wish; never over a newer answer', async () => {
    let reads = 0;
    const last = { prompt: 'beach', excludeVisited: false, answer: { ideas: [IDEA] }, at: 1 };
    const s = createIdeasStore({ lastIdeas: async () => { reads++; return last; }, ideas: async () => ({ ideas: [] }) });
    await s.getState().loadLast();
    expect(s.getState()).toMatchObject({ status: 'done', answer: { ideas: [IDEA] }, asked: 'beach', prompt: 'beach', excludeVisited: false });
    await s.getState().loadLast();
    expect(reads).toBe(1);

    let release!: (l: typeof last) => void;
    const t = createIdeasStore({ lastIdeas: () => new Promise((r) => { release = r; }), ideas: async () => ({ ideas: [], note: 'new' }) });
    const reading = t.getState().loadLast();
    t.getState().setPrompt('snow');
    await t.getState().ask();
    release(last);
    await reading;
    expect(t.getState()).toMatchObject({ answer: { ideas: [], note: 'new' }, asked: 'snow', prompt: 'snow' });
  });
  test('no kept answer, or a failed read, shows nothing; a failed read is tried again', async () => {
    let fail = true;
    const s = createIdeasStore({ lastIdeas: async () => { if (fail) throw new Error('down'); return null; } });
    await s.getState().loadLast();
    expect(s.getState()).toMatchObject({ status: 'idle', answer: null });
    fail = false;
    await s.getState().loadLast();
    expect(s.getState()).toMatchObject({ status: 'idle', answer: null });
  });
});

describe('an idea on the wishlist', () => {
  const wish = (note: string) => ({ code: 'TZ', note, createdAt: 0 });
  test('wished when the country is wished and its note names the place', () => {
    expect(ideaWished(undefined, 'Zanzibar')).toBe(false);
    expect(ideaWished(wish(''), 'Zanzibar')).toBe(false);
    expect(ideaWished(wish('Serengeti, zanzibar'), 'Zanzibar')).toBe(true);
    expect(ideaWished(wish('Bogota'), 'Bogotá')).toBe(true);
  });
  test('the place is added to the note, once, within 200 characters', () => {
    expect(wishNoteWith('', ' Zanzibar ')).toBe('Zanzibar');
    expect(wishNoteWith('Serengeti', 'Zanzibar')).toBe('Serengeti, Zanzibar');
    expect(wishNoteWith('Serengeti, Zanzibar', 'zanzibar')).toBe('Serengeti, Zanzibar');
    expect(wishNoteWith('x'.repeat(195), 'Zanzibar')).toBe('x'.repeat(195));
  });
});
