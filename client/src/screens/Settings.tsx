import { msgs, useT } from '../i18n.ts';
import { appStore, useMe } from '../store.ts';
import { AiSettings } from '../components/AiSettings.tsx';
import { ImmichPhotos } from '../components/ImmichPhotos.tsx';
import { ideasStore } from '../ideas.ts';
import { wishStore } from '../wishes.ts';
import { accountUrl } from '../auth.ts';
import { LocalAccount } from './LocalAccount.tsx';

const M = msgs(
  {
    logout: 'Se déconnecter', account: 'Mon compte',
    import: 'Importer depuis Immich', importText: 'Retrouve tes voyages dans tes photos : Globrr te les propose, tu choisis ceux à garder.', importGo: 'Chercher mes voyages',
    timeline: 'Importer ta Timeline Google Maps', timelineText: 'Retrouve tous tes voyages dans l’historique de tes trajets : tu donnes ton domicile, tu coches ceux à créer.', timelineGo: 'Choisir le fichier',
  },
  {
    logout: 'Sign out', account: 'My account',
    import: 'Import from Immich', importText: 'Find your trips in your photos: Globrr suggests them, you pick the ones to keep.', importGo: 'Find my trips',
    timeline: 'Import your Google Maps Timeline', timelineText: 'Find every trip in your location history: you give your home, you tick the ones to create.', timelineGo: 'Choose the file',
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
      <ImmichPhotos />
      <section className="surface-block account settings-import">
        <h3>{t.timeline}</h3>
        <p className="muted">{t.timelineText}</p>
        <a className="btn btn-small" href="#/import/timeline">{t.timelineGo}</a>
      </section>
      <AiSettings />
      {me.authMode === 'local' && <LocalAccount />}
      {me.accountHref && <a className="btn btn-quiet" href={accountUrl(me.accountHref, location)}>{t.account}</a>}
      {me.logoutHref && <form method="post" action={me.logoutHref} onSubmit={() => { appStore.getState().clear(); wishStore.getState().clear(); ideasStore.getState().clear(); }}><button className="btn btn-quiet">{t.logout}</button></form>}
    </div>
  );
}
