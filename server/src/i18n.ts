// The texts the server sends to the screen exist in French and English.
// The client announces the chosen language in the Accept-Language header; without it, French.
import type { Context } from 'hono';

export type Lang = 'fr' | 'en';
export type Msg = { fr: string; en: string };

export const m = (fr: string, en: string): Msg => ({ fr, en });
export const langOf = (c: Context): Lang => (/^\s*en\b/i.test(c.req.header('accept-language') ?? '') ? 'en' : 'fr');
export const say = (msg: Msg | string, lang: Lang): string => (typeof msg === 'string' ? msg : msg[lang]);

/** Keeps a message in the database in both languages. */
export const pack = (msg: Msg): string => JSON.stringify(msg);
/** Reads back a stored message; a text from before the two languages is returned as is. */
export function unpack(stored: string | null, lang: Lang): string | null {
  if (!stored || !stored.startsWith('{')) return stored;
  try {
    const v = JSON.parse(stored) as Partial<Msg>;
    return typeof v.fr === 'string' && typeof v.en === 'string' ? v[lang]! : stored;
  } catch {
    return stored;
  }
}
