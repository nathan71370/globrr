import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { msgs, useT } from '../i18n.ts';
import { appStore } from '../store.ts';

const M = msgs(
  {
    title: 'Lien public', off: 'Montre ce voyage à quelqu’un qui n’a pas de compte : une page en lecture seule, à l’adresse impossible à deviner.',
    shows: 'Toute personne qui a ce lien voit le titre, les dates, la note et les étapes avec leurs notes. Ni les photos, ni l’organisation, ni les commentaires, ni les noms.',
    make: 'Créer un lien public', address: 'Adresse du lien public', copy: 'Copier', copied: 'Lien copié.', open: 'Ouvrir', remove: 'Retirer le lien',
    removed: 'Lien retiré : il ne mène plus nulle part.', failed: 'Le lien n’a pas pu être modifié.',
  },
  {
    title: 'Public link', off: 'Show this trip to someone who has no account: a read-only page, at an address nobody can guess.',
    shows: 'Anyone with this link sees the title, the dates, the note and the steps with their notes. Not the photos, the organisation, the comments or any name.',
    make: 'Make a public link', address: 'Address of the public link', copy: 'Copy', copied: 'Link copied.', open: 'Open', remove: 'Take the link back',
    removed: 'Link taken back: it leads nowhere now.', failed: 'The link could not be changed.',
  },
);

export const shareUrl = (token: string, origin = location.origin): string => `${origin}/share/${token}`;

/** In the editor of one's own trip: make, copy or take back its public, read-only link. Nothing when the server has them off. */
export function ShareLink({ tripId }: { tripId: number }) {
  const t = useT(M);
  const [state, setState] = useState<{ enabled: boolean; token: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    setState(null);
    api.share(tripId).then((s) => { if (on) setState(s); }).catch(() => {});
    return () => { on = false; };
  }, [tripId]);
  if (!state?.enabled) return null;
  const { notify } = appStore.getState();
  const change = async (make: boolean) => {
    if (busy) return;
    setBusy(true);
    try { setState(make ? await api.makeShare(tripId) : await api.removeShare(tripId)); if (!make) notify(t.removed); } catch { notify(t.failed); } finally { setBusy(false); }
  };
  const url = state.token ? shareUrl(state.token) : null;
  return (
    <section className="share-link" aria-labelledby="share-link-title">
      <h3 id="share-link-title">{t.title}</h3>
      {url ? (
        <>
          <div className="share-link-row">
            <input className="field" readOnly value={url} aria-label={t.address} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn-small" onClick={() => { void navigator.clipboard?.writeText(url).then(() => notify(t.copied), () => {}); }}>{t.copy}</button>
          </div>
          <p className="muted share-link-hint">{t.shows}</p>
          <div className="share-link-row">
            <a className="btn btn-quiet btn-small" href={url} target="_blank" rel="noreferrer">{t.open}</a>
            <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void change(false)}>{t.remove}</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted share-link-hint">{t.off}</p>
          <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => void change(true)}>{t.make}</button>
        </>
      )}
    </section>
  );
}
