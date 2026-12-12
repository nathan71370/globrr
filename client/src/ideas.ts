// AI ideas, client side: the wish being typed, the last answer (the server keeps it, so it is read again when the
// app is opened anew), and the
// member's AI settings as the server describes them (never the key: it goes to the server in one request and is
// forgotten here).
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { api, ApiError } from './api.ts';
import { appStore } from './store.ts';
import { DEFAULTS, providerOfKey } from '../../server/src/ai/provider.ts';
import type { Lang } from './i18n.ts';
import type { AiProvider, AiSettings, Idea, IdeasAnswer, LastIdeas, Wish } from './types.ts';

export { DEFAULTS as PROVIDER_DEFAULTS, providerOfKey };

export const PROMPT_MIN = 3;
export const PROMPT_MAX = 500;
/** What the server takes as a key: printable ASCII without spaces, 20 to 300 characters. */
const KEY_SHAPE = /^[\x21-\x7e]{20,300}$/;

/** A wish the server will take. */
export const promptOk = (p: string): boolean => p.trim().length >= PROMPT_MIN && p.trim().length <= PROMPT_MAX;
/** A key worth sending (the server checks it again). */
export const keyOk = (k: string): boolean => KEY_SHAPE.test(k.trim());

/** Three wishes to start from, one tap fills the field. */
export const EXAMPLES: Record<Lang, string[]> = {
  fr: [
    'Une plage de sable blanc, 30 °C en octobre',
    'Une semaine de randonnée en montagne en juin, avec des refuges',
    'Une ville où l’on mange bien, à moins de 3 heures d’avion de Paris',
  ],
  en: [
    'A white sand beach, 30 °C in October',
    'A week of mountain hiking in June, sleeping in huts',
    'A city with great food, under 3 hours’ flight from London',
  ],
};

/** Where to get a key for each provider. */
export const KEY_PAGES: Record<AiProvider, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://console.groq.com/keys',
};

/** The camera on one idea. */
export const IDEA_ZOOM = 4.2;
/** On a phone the globe is small: a chosen idea is shown with its region around it. */
export const IDEA_ZOOM_PHONE = 3;

/** The ideas as pins for the globe, in the answer's order. */
export const ideaPins = (ideas: Idea[]): { lat: number; lng: number; label: string }[] => ideas.map((i) => ({ lat: i.lat, lng: i.lng, label: i.place }));

/** Longest note on a wish (the server's limit). */
const WISH_NOTE_MAX = 200;
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** An idea is on the wishlist when its country is wished and the wish's note names its place. */
export const ideaWished = (wish: Wish | undefined, place: string): boolean => !!wish && fold(wish.note).includes(fold(place.trim()));

/**
 * The note of a country's wish once an idea's place is added to it: the place alone, or after what the note
 * already says. The note as it is when it already names the place, or when the place no longer fits.
 */
export function wishNoteWith(note: string, place: string): string {
  const p = place.trim();
  const cur = note.trim();
  if (!p || fold(cur).includes(fold(p))) return cur;
  const next = cur ? `${cur}, ${p}` : p;
  return next.length <= WISH_NOTE_MAX ? next : cur;
}

/**
 * What Settings → AI saves. `baseUrl`/`model` are the drafts of the advanced fields, null when not edited in this
 * session: only edited ones are sent (empty = back to the default). Left out, the server keeps the saved ones, or
 * resets them when the new key is of another provider, so a Groq key never inherits a `claude-…` model.
 */
export function settingsPayload(o: { apiKey: string; baseUrl: string | null; model: string | null }): { apiKey?: string; baseUrl?: string | null; model?: string | null } {
  const k = o.apiKey.trim();
  return {
    ...(k ? { apiKey: k } : {}),
    ...(o.baseUrl !== null ? { baseUrl: o.baseUrl.trim() || null } : {}),
    ...(o.model !== null ? { model: o.model.trim() || null } : {}),
  };
}

/** What an advanced field shows: its draft once edited, else the saved value, unless the key typed is of another provider. */
export function advancedShown(o: { saved: AiSettings | null; apiKey: string; draft: string | null; field: 'baseUrl' | 'model' }): string {
  if (o.draft !== null) return o.draft;
  if (!o.saved?.configured) return '';
  const k = o.apiKey.trim();
  if (k && providerOfKey(k) !== o.saved.provider) return '';
  return o.saved[o.field] ?? '';
}

export type IdeasError = { code: string; message: string };
export type IdeasState = {
  prompt: string;
  setPrompt(p: string): void;
  excludeVisited: boolean;
  setExcludeVisited(v: boolean): void;
  /** `loading` while the service thinks; `done` with `answer`; `failed` with `error` */
  status: 'idle' | 'loading' | 'done' | 'failed';
  answer: IdeasAnswer | null;
  /** the wish that gave `answer` */
  asked: string | null;
  error: IdeasError | null;
  /** Sends the current wish (ignored while one is on its way or when it is too short). */
  ask(): Promise<void>;
  /** Reads the last answer the server kept, when nothing is shown yet (the app opened anew). */
  loadLast(): Promise<void>;

  /** the member's AI settings; `null` until read */
  settings: AiSettings | null;
  settingsFailed: boolean;
  loadSettings(): Promise<void>;
  /** Saves (a new key and/or advanced settings); the settings answered, or null with the message said. */
  saveSettings(b: { apiKey?: string; baseUrl?: string | null; model?: string | null }): Promise<AiSettings | null>;
  removeSettings(): Promise<boolean>;

  /** Forgets everything (signing out). */
  clear(): void;
};

type Deps = {
  aiSettings(): Promise<AiSettings>;
  saveAiSettings(b: { apiKey?: string; baseUrl?: string | null; model?: string | null }): Promise<AiSettings>;
  deleteAiSettings(): Promise<AiSettings>;
  ideas(b: { prompt: string; excludeVisited: boolean }): Promise<IdeasAnswer>;
  lastIdeas(): Promise<LastIdeas | null>;
  notify(message: string): void;
};

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
const codeOf = (err: unknown) => (err instanceof ApiError ? err.code : 'unreachable');

export function createIdeasStore(deps: Partial<Deps> = {}): StoreApi<IdeasState> {
  const d: Deps = {
    aiSettings: api.aiSettings, saveAiSettings: api.saveAiSettings, deleteAiSettings: api.deleteAiSettings, ideas: api.ideas, lastIdeas: api.lastIdeas,
    notify: (message) => appStore.getState().notify(message),
    ...deps,
  };
  /** bumped by `clear`: answers to requests sent before are dropped */
  let session = 0;
  /** the kept answer was asked for (once per session: a new answer is in the store before the server has it) */
  let lastRead = false;
  return createStore<IdeasState>((set, get) => ({
    prompt: '',
    setPrompt: (prompt) => set({ prompt }),
    excludeVisited: true,
    setExcludeVisited: (excludeVisited) => set({ excludeVisited }),
    status: 'idle',
    answer: null,
    asked: null,
    error: null,
    async ask() {
      const { prompt, excludeVisited, status } = get();
      if (status === 'loading' || !promptOk(prompt)) return;
      const at = session;
      const wish = prompt.trim();
      set({ status: 'loading', error: null });
      try {
        const answer = await d.ideas({ prompt: wish, excludeVisited });
        if (at !== session) return;
        set({ status: 'done', answer, asked: wish, error: null });
      } catch (err) {
        if (at !== session) return;
        // a key refused, or none: the settings shown elsewhere may be out of date
        if (codeOf(err) === 'no_key' || codeOf(err) === 'bad_key') void get().loadSettings();
        set({ status: 'failed', error: { code: codeOf(err), message: messageOf(err) } });
      }
    },
    async loadLast() {
      if (lastRead || get().answer || get().status !== 'idle') return;
      lastRead = true;
      const at = session;
      try {
        const last = await d.lastIdeas();
        // asked meanwhile: the new answer wins
        if (at !== session || !last || get().answer || get().status !== 'idle') return;
        set((s) => ({ status: 'done', answer: last.answer, asked: last.prompt, ...(s.prompt ? {} : { prompt: last.prompt, excludeVisited: last.excludeVisited }) }));
      } catch {
        lastRead = false; // not there this time: asked again at the next visit
      }
    },

    settings: null,
    settingsFailed: false,
    async loadSettings() {
      const at = session;
      try {
        const settings = await d.aiSettings();
        if (at === session) set({ settings, settingsFailed: false });
      } catch {
        if (at === session && !get().settings) set({ settingsFailed: true });
      }
    },
    async saveSettings(b) {
      const at = session;
      try {
        const settings = await d.saveAiSettings(b);
        if (at !== session) return null;
        // a working key now: an error about the key no longer holds
        const { error } = get();
        set({ settings, ...(error && (error.code === 'no_key' || error.code === 'bad_key') ? { error: null, status: get().answer ? 'done' : 'idle' } : {}) });
        return settings;
      } catch (err) {
        if (at === session) d.notify(messageOf(err));
        return null;
      }
    },
    async removeSettings() {
      const at = session;
      try {
        const settings = await d.deleteAiSettings();
        if (at === session) set({ settings });
        return true;
      } catch (err) {
        if (at === session) d.notify(messageOf(err));
        return false;
      }
    },

    clear() {
      session++;
      lastRead = false;
      set({ prompt: '', excludeVisited: true, status: 'idle', answer: null, asked: null, error: null, settings: null, settingsFailed: false });
    },
  }));
}

export const ideasStore = createIdeasStore();
export const useIdeas = <T,>(selector: (s: IdeasState) => T): T => useStore(ideasStore, selector);
