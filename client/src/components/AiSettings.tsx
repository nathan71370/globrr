import { useEffect, useId, useRef, useState } from 'react';
import { msgs, useT } from '../i18n.ts';
import { advancedShown, ideasStore, KEY_PAGES, keyOk, PROVIDER_DEFAULTS, providerOfKey, settingsPayload, useIdeas } from '../ideas.ts';

const M = msgs(
  {
    title: 'IA',
    text: 'Avec la clé d’un service d’IA, l’écran Idées te propose des destinations à partir d’une envie écrite en quelques mots. La clé est gardée chiffrée sur le serveur et ne sert qu’à tes demandes.',
    key: 'Clé du service', keyHint: 'Une clé Anthropic (sk-ant-…) ou d’un service compatible OpenAI, comme Groq.',
    keyBad: 'Colle la clé telle que ton service la donne (20 à 300 caractères, sans espace).',
    save: 'Enregistrer', saving: 'Enregistrement…', cancel: 'Annuler',
    configured: (provider: string, last4: string) => `Configurée (${provider}) : se termine par …${last4}`,
    unreadable: 'Cette clé ne peut plus être lue (le secret du serveur a changé) : remplace-la.',
    replace: 'Remplacer', remove: 'Retirer', removing: 'Retrait…',
    advanced: 'Avancé', baseUrl: 'Adresse du service', model: 'Modèle', defaults: 'Laisse vide pour les valeurs par défaut.',
    saveAdvanced: 'Enregistrer ces réglages',
    getKey: 'Obtenir une clé :', loading: 'Lecture des réglages…', failed: 'Les réglages n’ont pas pu être lus.', retry: 'Réessayer',
    saved: 'Clé enregistrée.',
  },
  {
    title: 'AI',
    text: 'With a key from an AI service, the Ideas screen suggests destinations from a wish written in a few words. The key is stored encrypted on the server and only used for your requests.',
    key: 'Service key', keyHint: 'An Anthropic key (sk-ant-…) or one from an OpenAI-compatible service, such as Groq.',
    keyBad: 'Paste the key as your service gives it (20 to 300 characters, no spaces).',
    save: 'Save', saving: 'Saving…', cancel: 'Cancel',
    configured: (provider, last4) => `Configured (${provider}): ends with …${last4}`,
    unreadable: 'This key can no longer be read (the server’s secret changed): replace it.',
    replace: 'Replace', remove: 'Remove', removing: 'Removing…',
    advanced: 'Advanced', baseUrl: 'Service address', model: 'Model', defaults: 'Leave empty for the defaults.',
    saveAdvanced: 'Save these settings',
    getKey: 'Get a key:', loading: 'Reading the settings…', failed: 'The settings could not be read.', retry: 'Try again',
    saved: 'Key saved.',
  },
);

/** Chromium and Safari mask a text field: no password field, so password managers leave the key alone. */
const MASK_TEXT = typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');
const PROVIDER_NAME = { anthropic: 'Anthropic', openai: 'OpenAI-compatible' } as const;

const Chevron = () => <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/**
 * Settings → AI: the member's own key for the ideas, pasted once and kept encrypted by the server. No `<form>` and
 * no password field, so no browser or password manager offers to keep it; the field is emptied once saved.
 */
export function AiSettings() {
  const t = useT(M);
  const id = useId();
  const settings = useIdeas((s) => s.settings);
  const failed = useIdeas((s) => s.settingsFailed);
  const [replacing, setReplacing] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [open, setOpen] = useState(false);
  // drafts of the advanced fields: null until edited in this session (only edited ones are sent)
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const keyField = useRef<HTMLInputElement>(null);

  useEffect(() => { void ideasStore.getState().loadSettings(); }, []);
  useEffect(() => { if (replacing) keyField.current?.focus(); }, [replacing]);

  const editing = !settings?.configured || replacing;
  const provider = apiKey.trim() ? providerOfKey(apiKey.trim()) : (settings?.provider ?? 'anthropic');
  const defaults = PROVIDER_DEFAULTS[provider];

  const save = async (withKey: boolean) => {
    if (busy) return;
    const k = apiKey.trim();
    if (withKey && !keyOk(k)) { setProblem(true); keyField.current?.focus(); return; }
    setBusy('save');
    const saved = await ideasStore.getState().saveSettings(settingsPayload({ apiKey: withKey ? k : '', baseUrl, model }));
    setBusy(null);
    // saved: the fields show what the server kept
    if (saved) { setApiKey(''); setReplacing(false); setProblem(false); setBaseUrl(null); setModel(null); }
  };
  const remove = async () => {
    if (busy) return;
    setBusy('remove');
    await ideasStore.getState().removeSettings();
    setBusy(null);
    setReplacing(false);
  };

  let body;
  if (!settings) {
    body = failed
      ? <div className="ai-row"><p className="muted">{t.failed}</p><button type="button" className="btn btn-quiet btn-small" onClick={() => void ideasStore.getState().loadSettings()}>{t.retry}</button></div>
      : <p className="muted" aria-busy="true">{t.loading}</p>;
  } else if (!editing) {
    body = (
      <>
        <p className="ai-configured" role="status">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {t.configured(PROVIDER_NAME[settings.provider ?? 'anthropic'], settings.last4 ?? '')}
        </p>
        {!settings.readable && <p className="imp-problem">{t.unreadable}</p>}
        <div className="ai-row">
          <button type="button" className="btn btn-small" onClick={() => setReplacing(true)}>{t.replace}</button>
          <button type="button" className="btn btn-quiet btn-small" disabled={busy !== null} onClick={() => void remove()}>{busy === 'remove' ? t.removing : t.remove}</button>
        </div>
      </>
    );
  } else {
    body = (
      <div className="ai-key">
        <label className="field-label" htmlFor={`${id}-key`}>{t.key}</label>
        <input
          ref={keyField} id={`${id}-key`} className="field imp-key" type={MASK_TEXT ? 'text' : 'password'} data-masked={MASK_TEXT || undefined}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" data-1p-ignore="" data-lpignore="true" data-bwignore="" data-form-type="other"
          value={apiKey} aria-invalid={problem || undefined} aria-describedby={`${id}-hint${problem ? ` ${id}-bad` : ''}`}
          onChange={(e) => { setApiKey(e.target.value); if (problem) setProblem(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(true); } else if (e.key === 'Escape' && replacing) { setApiKey(''); setReplacing(false); } }}
        />
        {problem && <span id={`${id}-bad`} className="imp-problem">{t.keyBad}</span>}
        <p id={`${id}-hint`} className="imp-hint">{t.keyHint}</p>
        <div className="ai-row">
          <button type="button" className="btn btn-small" disabled={busy !== null} onClick={() => void save(true)}>{busy === 'save' ? t.saving : t.save}</button>
          {replacing && <button type="button" className="btn btn-quiet btn-small" onClick={() => { setApiKey(''); setReplacing(false); setProblem(false); }}>{t.cancel}</button>}
        </div>
      </div>
    );
  }

  return (
    <section className="surface-block account ai-settings" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t.title}</h3>
      <p className="muted">{t.text}</p>
      {body}
      {settings && (
        <>
          <button type="button" className="imp-help-toggle" aria-expanded={open} aria-controls={`${id}-adv`} onClick={() => setOpen((o) => !o)}>{t.advanced}<Chevron /></button>
          <div id={`${id}-adv`} className="ai-advanced" hidden={!open}>
            <label className="ai-field">
              <span className="field-label">{t.baseUrl}</span>
              <input className="field" type="url" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={defaults.baseUrl} value={advancedShown({ saved: settings, apiKey, draft: baseUrl, field: 'baseUrl' })} onChange={(e) => setBaseUrl(e.target.value)} />
            </label>
            <label className="ai-field">
              <span className="field-label">{t.model}</span>
              <input className="field" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={defaults.model} value={advancedShown({ saved: settings, apiKey, draft: model, field: 'model' })} onChange={(e) => setModel(e.target.value)} />
            </label>
            <p className="imp-hint">{t.defaults}</p>
            {!editing && <button type="button" className="btn btn-quiet btn-small" disabled={busy !== null} onClick={() => void save(false)}>{busy === 'save' ? t.saving : t.saveAdvanced}</button>}
          </div>
        </>
      )}
      <p className="ai-links">
        <span className="muted">{t.getKey}</span>
        <a href={KEY_PAGES.anthropic} target="_blank" rel="noopener noreferrer">Anthropic Console</a>
        <a href={KEY_PAGES.openai} target="_blank" rel="noopener noreferrer">Groq</a>
      </p>
    </section>
  );
}
