import { msgs, useT } from '../i18n.ts';
import { appStore, useMe } from '../store.ts';
import { AiSettings } from '../components/AiSettings.tsx';
import { ideasStore } from '../ideas.ts';
import { wishStore } from '../wishes.ts';
import { LocalAccount } from './LocalAccount.tsx';

const M = msgs(
  {
    logout: 'Se déconnecter',
    import: 'Importer depuis Immich', importText: 'Retrouve tes voyages dans tes photos : Globrr te les propose, tu choisis ceux à garder.', importGo: 'Chercher mes voyages',
  },
  {
    logout: 'Sign out',
    import: 'Import from Immich', importText: 'Find your trips in your photos: Globrr suggests them, you pick the ones to keep.', importGo: 'Find my trips',
  },
);

export function Settings() {
  const t = useT(M);
  const me = useMe();
  return (
    <div className="settings">
      <section className="surface-block account settings-import">
        <h3>{t.import}</h3>
        <p className="muted">{t.importText}</p>
        <a className="btn btn-small" href="#/import">{t.importGo}</a>
      </section>
      <AiSettings />
      {me.authMode === 'local' && <LocalAccount />}
      {me.logoutHref && <form method="post" action={me.logoutHref} onSubmit={() => { appStore.getState().clear(); wishStore.getState().clear(); ideasStore.getState().clear(); }}><button className="btn btn-quiet">{t.logout}</button></form>}
    </div>
  );
}
