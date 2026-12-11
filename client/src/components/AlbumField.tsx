// The album link of a trip or a step. Saved like the other fields (when left, or on Enter); emptied, the link
// is removed. As soon as the text is a link, a quiet badge says what Globrr will do with it.
import { useId, useRef, useState } from 'react';
import { msgs, useT } from '../i18n.ts';
import { albumBadge } from '../photos.ts';
import { appStore } from '../store.ts';
import { GridIcon, LinkIcon, OpenIcon } from './AlbumIcons.tsx';
import { useDraft, useFlushOnLeave } from './Fields.tsx';

const M = msgs(
  {
    label: 'Lien de l’album', pub: 'visible par les autres membres', placeholder: 'https://…',
    immich: 'Immich', icloud: 'iCloud', google: 'Google Photos', link: 'Lien',
    shown: 'photos affichées ici', opens: 'ouvre l’album', invalid: 'Colle un lien qui commence par https://',
    dropped: 'Le lien de l’album n’a pas été enregistré : il doit commencer par https://.',
  },
  {
    label: 'Album link', pub: 'visible to other members', placeholder: 'https://…',
    immich: 'Immich', icloud: 'iCloud', google: 'Google Photos', link: 'Link',
    shown: 'photos shown here', opens: 'opens the album', invalid: 'Paste a link that starts with https://',
    dropped: 'The album link was not saved: it must start with https://.',
  },
);

/** The trimmed link to save, `null` to remove it, `undefined` when the text is not a link (kept, not saved). */
const toSave = (draft: string): string | null | undefined => {
  const badge = albumBadge(draft);
  return badge === null ? null : badge === 'invalid' ? undefined : draft.trim();
};

export function AlbumField({ value, onSave }: { value: string | null; onSave(v: string | null): unknown }) {
  const t = useT(M);
  const id = useId();
  const [draft, setDraft] = useDraft(value ?? '');
  // the "not a link" note waits until the field is left: not while a link is being pasted or typed
  const [left, setLeft] = useState(false);
  const sent = useRef<string | null | undefined>(undefined);
  useFlushOnLeave(() => {
    const v = toSave(draft);
    // left with something that is not a link (Done, Back): say it was not kept rather than drop it silently
    if (v === undefined) appStore.getState().notify(t.dropped);
    else if (v !== value && v !== sent.current) onSave(v);
  });
  const commit = () => {
    setLeft(true);
    const v = toSave(draft);
    if (v === undefined) return;
    if ((v ?? '') !== draft) setDraft(v ?? '');
    if (v !== value) { sent.current = v; onSave(v); }
  };
  const badge = albumBadge(draft);
  const invalid = badge === 'invalid' && left;
  const shown = badge === 'immich' || badge === 'icloud';

  return (
    <div className="album-field">
      <label className="album-label">
        <span className="field-label">{t.label}<small> · {t.pub}</small></span>
        <span className="album-input">
          <LinkIcon />
          <input
            className="field" type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={500} enterKeyHint="done"
            value={draft} placeholder={t.placeholder} aria-invalid={invalid || undefined} aria-describedby={id}
            onChange={(e) => { setDraft(e.target.value); if (albumBadge(e.target.value) !== 'invalid') setLeft(false); }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') { setDraft(value ?? ''); setLeft(false); }
            }}
          />
        </span>
      </label>
      <p id={id} className="album-badge" aria-live="polite">
        {badge && badge !== 'invalid' && (
          <span key={badge} className="album-badge-chip" data-shown={shown}>
            {shown ? <GridIcon /> : <OpenIcon />}
            <b>{t[badge]}</b> — {shown ? t.shown : t.opens}
          </span>
        )}
        {invalid && <span className="album-badge-invalid">{t.invalid}</span>}
      </p>
    </div>
  );
}
