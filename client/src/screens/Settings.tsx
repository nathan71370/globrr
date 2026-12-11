import { LangSwitch } from '../components/LangSwitch.tsx';
import { msgs, tr } from '../i18n.ts';
import { useMe } from '../store.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { LocalAccount } from './LocalAccount.tsx';

const M = msgs(
  { language: 'Langue', theme: 'Thème', logout: 'Se déconnecter' },
  { language: 'Language', theme: 'Theme', logout: 'Sign out' },
);

export function Settings() {
  const t = tr(M);
  const me = useMe();
  return (
    <div className="settings">
      <section className="block account">
        <h3>{t.language}</h3>
        <LangSwitch />
      </section>
      <section className="block account">
        <h3>{t.theme}</h3>
        <ThemeToggle />
      </section>
      {me.authMode === 'local' && <LocalAccount />}
      {me.logoutHref && <form method="post" action={me.logoutHref}><button className="btn btn-quiet">{t.logout}</button></form>}
    </div>
  );
}
