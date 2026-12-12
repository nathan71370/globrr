import { useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { authView, inviteFromHash, type AuthInfo, type AuthView } from '../auth.ts';
import { LangToggle, ThemeToggle } from '@azrodorza/inkrr/react';
import { theme } from '../theme.ts';
import { lang, msgs, useLang, useT } from '../i18n.ts';

const M = msgs(
  {
    setupTitle: 'Premier compte', setupLead: 'Ce Globrr est tout neuf. Le compte que tu crées maintenant en sera l’admin : c’est lui qui invite les autres.',
    joinTitle: 'Rejoindre Globrr', joinLead: 'On t’a invité. Choisis le pseudo que les autres verront et un mot de passe.',
    resetTitle: 'Nouveau mot de passe', loginTitle: 'Connexion',
    create: 'Créer mon compte', creating: 'Création du compte', save: 'Enregistrer et me connecter', saving: 'Enregistrement', login: 'Me connecter', loggingIn: 'Connexion',
    down: 'Globrr ne répond pas.', retry: 'Réessayer', loading: 'Chargement', failed: 'Ça n’a pas marché. Réessaie.',
    deadLink: 'Ce lien a déjà servi ou a expiré. Demande-en un nouveau à la personne qui te l’a envoyé.',
    resetLeadBefore: 'Choisis un nouveau mot de passe pour ', resetLeadAfter: '. Tes autres appareils seront déconnectés.',
    pseudo: 'Pseudo', password: 'Mot de passe', minimum: '8 caractères au moins.',
    help: 'Pas de compte, ou mot de passe oublié ? L’admin de ce Globrr peut t’envoyer un lien.',
  },
  {
    setupTitle: 'First account', setupLead: 'This Globrr is brand new. The account you create now will be its admin: the one who invites the others.',
    joinTitle: 'Join Globrr', joinLead: 'You have been invited. Choose the username the others will see, and a password.',
    resetTitle: 'New password', loginTitle: 'Sign in',
    create: 'Create my account', creating: 'Creating the account', save: 'Save and sign in', saving: 'Saving', login: 'Sign in', loggingIn: 'Signing in',
    down: 'Globrr is not responding.', retry: 'Try again', loading: 'Loading', failed: 'That did not work. Try again.',
    deadLink: 'This link has already been used or has expired. Ask the person who sent it for a new one.',
    resetLeadBefore: 'Choose a new password for ', resetLeadAfter: '. Your other devices will be signed out.',
    pseudo: 'Username', password: 'Password', minimum: 'At least 8 characters.',
    help: 'No account, or forgot your password? The admin of this Globrr can send you a link.',
  },
);
const text = (t: typeof M.fr): Record<AuthView, { title: string; lead: string; action: string; busy: string }> => ({
  setup: { title: t.setupTitle, lead: t.setupLead, action: t.create, busy: t.creating },
  join: { title: t.joinTitle, lead: t.joinLead, action: t.create, busy: t.creating },
  reset: { title: t.resetTitle, lead: '', action: t.save, busy: t.saving },
  login: { title: t.loginTitle, lead: '', action: t.login, busy: t.loggingIn },
  deadLink: { title: t.loginTitle, lead: '', action: t.login, busy: t.loggingIn },
});

/** Sign-in, first account, arrival by invitation or new password: when Globrr keeps the accounts itself. */
export function SignIn() {
  const t = useT(M);
  const shown = useLang();
  const invite = inviteFromHash(location.hash);
  const [info, setInfo] = useState<AuthInfo | null>(null);
  const [down, setDown] = useState(false);
  const [pseudo, setPseudo] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api.authState(invite).then(setInfo).catch(() => setDown(true)); }, [invite]);

  if (down) return <div className="empty full"><p>{t.down}</p><button type="button" className="btn" onClick={() => location.reload()}>{t.retry}</button></div>;
  if (!info) return <div className="empty full" aria-busy="true"><p className="muted">{t.loading}</p></div>;

  const view = authView(info);
  const words = text(t)[view];
  const creating = view === 'setup' || view === 'join';
  const asksPseudo = view !== 'reset';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (view === 'login' || view === 'deadLink') await api.login(pseudo, password);
      else await api.signup({ pseudo: asksPseudo ? pseudo : undefined, password, invite: view === 'setup' ? undefined : invite });
      // The link has been used: start again from home, signed in.
      history.replaceState(null, '', '/#/');
      location.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.failed);
      setBusy(false);
    }
  };

  return (
    <div className="signin">
      <div className="signin-tools"><LangToggle lang={lang} /><ThemeToggle theme={theme} lang={shown} /></div>
      <form className="signin-card stack" onSubmit={(e) => void submit(e)}>
        <p className="wordmark">Globrr</p>
        <h1>{words.title}</h1>
        {view === 'deadLink' && <p className="note" role="alert">{t.deadLink}</p>}
        {words.lead && <p className="muted">{words.lead}</p>}
        {view === 'reset' && <p className="muted">{t.resetLeadBefore}<b>{info.invite?.pseudo}</b>{t.resetLeadAfter}</p>}
        {asksPseudo && (
          <label className="signin-field">{t.pseudo}
            <input className="field" value={pseudo} onChange={(e) => setPseudo(e.target.value)} autoComplete="username" autoCapitalize="none" maxLength={24} required autoFocus />
          </label>
        )}
        <label className="signin-field">{t.password}
          <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={creating || view === 'reset' ? 'new-password' : 'current-password'} minLength={creating || view === 'reset' ? 8 : undefined} required autoFocus={!asksPseudo} />
        </label>
        {(creating || view === 'reset') && <p className="muted signin-hint">{t.minimum}</p>}
        {error && <p className="note" role="alert">{error}</p>}
        <button type="submit" className="btn" disabled={busy}>{busy ? words.busy : words.action}</button>
        {(view === 'login' || view === 'deadLink') && <p className="muted signin-hint">{t.help}</p>}
      </form>
    </div>
  );
}
