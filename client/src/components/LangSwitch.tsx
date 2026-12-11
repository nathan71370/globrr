import { getLang, setLang, type Lang } from '../i18n.ts';

const NAMES: Record<Lang, string> = { fr: 'Français', en: 'English' };

/** Le choix de la langue : chaque langue s'écrit dans sa propre langue. */
export function LangSwitch() {
  const lang = getLang();
  return (
    <div className="lang-switch" role="group" aria-label="Langue / Language">
      {(Object.keys(NAMES) as Lang[]).map((l) => (
        <button key={l} type="button" className="chip" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)}>{NAMES[l]}</button>
      ))}
    </div>
  );
}
