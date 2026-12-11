// Les textes que le serveur envoie à l'écran existent en français et en anglais.
// Le client annonce la langue choisie dans l'en-tête Accept-Language ; sans lui, c'est le français.
import type { Context } from 'hono';

export type Lang = 'fr' | 'en';
export type Msg = { fr: string; en: string };

export const m = (fr: string, en: string): Msg => ({ fr, en });
export const langOf = (c: Context): Lang => (/^\s*en\b/i.test(c.req.header('accept-language') ?? '') ? 'en' : 'fr');
export const say = (msg: Msg | string, lang: Lang): string => (typeof msg === 'string' ? msg : msg[lang]);

/** Pour garder un message en base dans les deux langues. */
export const pack = (msg: Msg): string => JSON.stringify(msg);
/** Relit un message gardé en base ; un texte d'avant les deux langues est rendu tel quel. */
export function unpack(stored: string | null, lang: Lang): string | null {
  if (!stored || !stored.startsWith('{')) return stored;
  try {
    const v = JSON.parse(stored) as Partial<Msg>;
    return typeof v.fr === 'string' && typeof v.en === 'string' ? v[lang]! : stored;
  } catch {
    return stored;
  }
}
