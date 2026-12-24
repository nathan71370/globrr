import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { msgs, useT } from '../i18n.ts';
import { appStore } from '../store.ts';
import type { ImmichLink } from '../types.ts';

const M = msgs(
  {
    title: 'Photos depuis Immich',
    text: 'Relie ton Immich pour voir sur chaque voyage les photos prises pendant ses dates, sans créer d’album. Les membres qui voient tes voyages voient aussi ces photos.',
    which: 'Seules les photos géolocalisées de ta chronologie sont montrées : une photo archivée dans Immich disparaît de Globrr. Un lien d’album posé sur un voyage ou une étape passe devant.',
    url: 'Adresse de ton Immich', key: 'Clé d’API',
    keyHint: 'Dans Immich : Paramètres du compte, Clés d’API. Coche deux permissions, asset.read et asset.view. La clé est gardée chiffrée sur le serveur et n’est jamais renvoyée.',
    urlBad: 'Une adresse en https://, par exemple https://immich.example.com.', keyBad: 'Colle la clé d’API créée dans Immich.',
    save: 'Relier', saving: 'Vérification…', cancel: 'Annuler',
    linked: (host: string, last4: string) => `Relié à ${host} : la clé se termine par …${last4}`,
    unreadable: 'Cette clé ne peut plus être lue (le secret du serveur a changé) : remplace-la.',
    failed: 'Immich refuse maintenant cette clé : tes photos ne s’affichent plus. Remplace-la.',
    replace: 'Remplacer la clé', remove: 'Ne plus relier', removing: 'Retrait…',
    loading: 'Lecture des réglages…', loadFailed: 'Les réglages n’ont pas pu être lus.', retry: 'Réessayer',
  },
  {
    title: 'Photos from Immich',
    text: 'Link your Immich to see on each trip the photos taken during its dates, without making an album. Members who see your trips see these photos too.',
    which: 'Only the geotagged photos of your timeline are shown: a photo archived in Immich leaves Globrr. An album link put on a trip or a step takes over there.',
    url: 'Your Immich address', key: 'API key',
    keyHint: 'In Immich: Account Settings, API Keys. Tick two permissions, asset.read and asset.view. The key is stored encrypted on the server and never sent back.',
    urlBad: 'An https:// address, for example https://immich.example.com.', keyBad: 'Paste the API key created in Immich.',
    save: 'Link', saving: 'Checking…', cancel: 'Cancel',
    linked: (host, last4) => `Linked to ${host}: the key ends with …${last4}`,
    unreadable: 'This key can no longer be read (the server’s secret changed): replace it.',
    failed: 'Immich now refuses this key: your photos no longer show. Replace it.',
    replace: 'Replace the key', remove: 'Unlink', removing: 'Removing…',
    loading: 'Reading the settings…', loadFailed: 'The settings could not be read.', retry: 'Try again',
  },
);

/** Chromium and Safari mask a text field: no password field, so password managers leave the key alone. */
const MASK_TEXT = typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc');

/** The origin of a typed Immich address, or null when it is not an https:// address. */
export function immichOriginOf(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Settings → Photos from Immich: the member's Immich address and an API key, kept encrypted by the server, so
 * each of their trips shows the photos taken during it. No `<form>` and no password field (see AiSettings).
 */
export function ImmichPhotos() {
  const t = useT(M);
  const id = useId();
  const [link, setLink] = useState<ImmichLink | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [problem, setProblem] = useState<{ url?: boolean; key?: boolean }>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const urlField = useRef<HTMLInputElement>(null);
  const keyField = useRef<HTMLInputElement>(null);

  const load = () => {
    setLoadFailed(false);
    api.immichLink().then(setLink).catch(() => setLoadFailed(true));
  };
  useEffect(load, []);
  useEffect(() => { if (replacing) keyField.current?.focus(); }, [replacing]);

  // The trips say whether the library can show their photos: read again once the link changes.
  const changed = (next: ImmichLink) => { setLink(next); void appStore.getState().loadTrips(); };
  const save = async () => {
    if (busy) return;
    const origin = immichOriginOf(url);
    const k = apiKey.trim();
    const p = { url: !origin, key: k.length < 16 };
    setProblem(p);
    if (p.url) { urlField.current?.focus(); return; }
    if (p.key) { keyField.current?.focus(); return; }
    setRefused(null);
    setBusy('save');
    try {
      changed(await api.saveImmichLink({ url: origin!, apiKey: k }));
      setApiKey('');
      setReplacing(false);
    } catch (err) {
      setRefused(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    if (busy) return;
    setBusy('remove');
    try { changed(await api.deleteImmichLink()); setReplacing(false); } catch (err) { setRefused(err instanceof ApiError ? err.message : String(err)); } finally { setBusy(null); }
  };
  const replace = () => { setUrl(link?.host ? `https://${link.host}` : ''); setRefused(null); setReplacing(true); };

  if (link && !link.available) return null;
  const editing = !link?.linked || replacing;

  let body;
  if (!link) {
    body = loadFailed
      ? <div className="ai-row"><p className="muted">{t.loadFailed}</p><button type="button" className="btn btn-quiet btn-small" onClick={load}>{t.retry}</button></div>
      : <p className="muted" aria-busy="true">{t.loading}</p>;
  } else if (!editing) {
    body = (
      <>
        <p className="ai-configured" role="status">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          {t.linked(link.host ?? '', link.last4 ?? '')}
        </p>
        {!link.readable ? <p className="imp-problem">{t.unreadable}</p> : link.failed && <p className="imp-problem">{t.failed}</p>}
        {refused && <p className="imp-problem" role="alert">{refused}</p>}
        <div className="ai-row">
          <button type="button" className="btn btn-small" onClick={replace}>{t.replace}</button>
          <button type="button" className="btn btn-quiet btn-small" disabled={busy !== null} onClick={() => void remove()}>{busy === 'remove' ? t.removing : t.remove}</button>
        </div>
      </>
    );
  } else {
    body = (
      <div className="ai-key" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } else if (e.key === 'Escape' && replacing) { setApiKey(''); setReplacing(false); } }}>
        <label className="field-label" htmlFor={`${id}-url`}>{t.url}</label>
        <input
          ref={urlField} id={`${id}-url`} className="field" type="url" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder="https://immich.example.com" value={url} aria-invalid={problem.url || undefined} aria-describedby={problem.url ? `${id}-urlbad` : undefined}
          onChange={(e) => { setUrl(e.target.value); if (problem.url) setProblem({ ...problem, url: false }); }}
        />
        {problem.url && <span id={`${id}-urlbad`} className="imp-problem">{t.urlBad}</span>}
        <label className="field-label" htmlFor={`${id}-key`}>{t.key}</label>
        <input
          ref={keyField} id={`${id}-key`} className="field imp-key" type={MASK_TEXT ? 'text' : 'password'} data-masked={MASK_TEXT || undefined}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" data-1p-ignore="" data-lpignore="true" data-bwignore="" data-form-type="other"
          value={apiKey} aria-invalid={problem.key || undefined} aria-describedby={`${id}-hint${problem.key ? ` ${id}-keybad` : ''}`}
          onChange={(e) => { setApiKey(e.target.value); if (problem.key) setProblem({ ...problem, key: false }); }}
        />
        {problem.key && <span id={`${id}-keybad`} className="imp-problem">{t.keyBad}</span>}
        <p id={`${id}-hint`} className="imp-hint">{t.keyHint}</p>
        {refused && <p className="imp-problem" role="alert">{refused}</p>}
        <div className="ai-row">
          <button type="button" className="btn btn-small" disabled={busy !== null} onClick={() => void save()}>{busy === 'save' ? t.saving : t.save}</button>
          {replacing && <button type="button" className="btn btn-quiet btn-small" onClick={() => { setApiKey(''); setReplacing(false); setProblem({}); setRefused(null); }}>{t.cancel}</button>}
        </div>
      </div>
    );
  }

  return (
    <section className="surface-block account ai-settings" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t.title}</h3>
      <p className="muted">{t.text}</p>
      <p className="imp-hint">{t.which}</p>
      {body}
    </section>
  );
}
