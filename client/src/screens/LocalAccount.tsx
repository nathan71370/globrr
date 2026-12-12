import { useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { inviteLink } from '../auth.ts';
import { msgs, useT } from '../i18n.ts';
import { appStore, useMe } from '../store.ts';
import { ideasStore } from '../ideas.ts';
import { wishStore } from '../wishes.ts';
import type { MemberSummary } from '../types.ts';

const M = msgs(
  {
    linkLabel: 'Lien à envoyer', copied: 'Copié', copy: 'Copier',
    linkHint: 'Valable 7 jours, pour une seule utilisation. Envoie-le par le moyen que tu veux.',
    linkFailed: 'Le lien n’a pas pu être créé. Réessaie.',
    passwordChanged: 'Mot de passe changé. Tes autres appareils sont déconnectés.',
    passwordFailed: 'Le mot de passe n’a pas pu être changé. Réessaie.',
    inviteTitle: 'Inviter et dépanner', inviteLead: 'Personne ne peut créer de compte sans ton lien.',
    inviteCreated: 'Lien d’invitation créé :', createInvite: 'Créer un lien d’invitation',
    resetFor: (pseudo: string) => `Lien pour que ${pseudo} choisisse un nouveau mot de passe :`, forgot: 'Mot de passe oublié',
    myPassword: 'Mon mot de passe', currentPassword: 'Mot de passe actuel',
    newPasswordHint: 'Nouveau mot de passe (8 caractères au moins)', newPassword: 'Nouveau mot de passe',
    saving: 'Enregistrement', changePassword: 'Changer mon mot de passe', logout: 'Se déconnecter',
  },
  {
    linkLabel: 'Link to send', copied: 'Copied', copy: 'Copy',
    linkHint: 'Valid for 7 days, for a single use. Send it however you like.',
    linkFailed: 'The link could not be created. Try again.',
    passwordChanged: 'Password changed. Your other devices have been signed out.',
    passwordFailed: 'The password could not be changed. Try again.',
    inviteTitle: 'Invite and help out', inviteLead: 'Nobody can create an account without your link.',
    inviteCreated: 'Invitation link created:', createInvite: 'Create an invitation link',
    resetFor: (pseudo) => `Link for ${pseudo} to choose a new password:`, forgot: 'Forgot password',
    myPassword: 'My password', currentPassword: 'Current password',
    newPasswordHint: 'New password (at least 8 characters)', newPassword: 'New password',
    saving: 'Saving', changePassword: 'Change my password', logout: 'Sign out',
  },
);

type Link = { url: string; label: string };

/** A freshly created link, to copy and send yourself. */
function LinkBox({ link }: { link: Link }) {
  const t = useT(M);
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [link.url]);
  const copy = () => navigator.clipboard.writeText(link.url).then(() => setCopied(true)).catch(() => {});
  return (
    <>
      <p>{link.label}</p>
      <div className="account-link">
        <input className="field" readOnly value={link.url} aria-label={t.linkLabel} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn btn-quiet" onClick={() => void copy()}>{copied ? t.copied : t.copy}</button>
      </div>
      <p className="muted">{t.linkHint}</p>
    </>
  );
}

/** Account settings when Globrr keeps the accounts itself: password, invitations, sign-out. */
export function LocalAccount() {
  const t = useT(M);
  const me = useMe();
  const [members, setMembers] = useState<MemberSummary[]>([]);
  const [link, setLink] = useState<Link | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => { if (me.isAdmin) api.accounts().then(setMembers).catch(() => {}); }, [me.isAdmin]);

  const make = async (label: string, userId?: number) => {
    setInviteError(null);
    try { setLink({ url: inviteLink(location.origin, (await api.createInvite(userId)).token), label }); }
    catch (err) { setInviteError(err instanceof ApiError ? err.message : t.linkFailed); }
  };
  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api.changePassword(current, next);
      setCurrent(''); setNext('');
      setMessage({ ok: true, text: t.passwordChanged });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof ApiError ? err.message : t.passwordFailed });
    } finally { setBusy(false); }
  };
  const others = members.filter((m) => m.userId !== me.userId);

  return (
    <>
      {me.isAdmin && (
        <section className="surface-block account">
          <h3>{t.inviteTitle}</h3>
          <p className="muted">{t.inviteLead}</p>
          <button type="button" className="btn" onClick={() => void make(t.inviteCreated)}>{t.createInvite}</button>
          {others.length > 0 && (
            <ul className="account-members">
              {others.map((m) => (
                <li key={m.userId}><span>{m.pseudo}</span><button type="button" className="link" onClick={() => void make(t.resetFor(m.pseudo), m.userId)}>{t.forgot}</button></li>
              ))}
            </ul>
          )}
          {inviteError && <p className="note" role="alert">{inviteError}</p>}
          {link && <LinkBox link={link} />}
        </section>
      )}
      <section className="surface-block account">
        <h3>{t.myPassword}</h3>
        <form className="stack account-form" onSubmit={(e) => void change(e)}>
          <input className="field" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder={t.currentPassword} aria-label={t.currentPassword} autoComplete="current-password" required />
          <input className="field" type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder={t.newPasswordHint} aria-label={t.newPassword} autoComplete="new-password" minLength={8} required />
          {message && <p className="note" role={message.ok ? 'status' : 'alert'}>{message.text}</p>}
          <button type="submit" className="btn" disabled={busy}>{busy ? t.saving : t.changePassword}</button>
        </form>
      </section>
      <button type="button" className="btn btn-quiet" onClick={() => void appStore.getState().flushDelete().finally(() => api.logout()).finally(() => { appStore.getState().clear(); wishStore.getState().clear(); ideasStore.getState().clear(); location.reload(); })}>{t.logout}</button>
    </>
  );
}
