import { LangSwitch } from '../components/LangSwitch.tsx';
import { msgs, useT } from '../i18n.ts';
import { appStore, useMe } from '../store.ts';
import { wishStore } from '../wishes.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { LocalAccount } from './LocalAccount.tsx';

const M = msgs(
  {
    language: 'Langue', theme: 'Thème', logout: 'Se déconnecter',
    import: 'Importer depuis Immich', importText: 'Retrouve tes voyages dans tes photos : Globrr te les propose, tu choisis ceux à garder.', importGo: 'Chercher mes voyages',
  },
  {
    language: 'Language', theme: 'Theme', logout: 'Sign out',
    import: 'Import from Immich', importText: 'Find your trips in your photos: Globrr suggests them, you pick the ones to keep.', importGo: 'Find my trips',
  },
);

export function Settings() {
  const t = useT(M);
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
      <section className="block account settings-import">
        <h3>{t.import}</h3>
        <p className="muted">{t.importText}</p>
        <a className="btn btn-small" href="#/import">{t.importGo}</a>
      </section>
      {me.authMode === 'local' && <LocalAccount />}
      {me.logoutHref && <form method="post" action={me.logoutHref} onSubmit={() => { appStore.getState().clear(); wishStore.getState().clear(); }}><button className="btn btn-quiet">{t.logout}</button></form>}
    </div>
  );
}
