import { msgs, tr } from '../i18n.ts';

const M = msgs(
  { empty: 'Ton globe est vide pour l’instant.', hint: 'Tes voyages apparaîtront ici, tracés sur le globe.' },
  { empty: 'Your globe is empty for now.', hint: 'Your trips will show up here, drawn on the globe.' },
);

/** The Globe tab. Empty for now: trips and the map arrive with the next tasks. */
export function Home() {
  const t = tr(M);
  return (
    <div className="empty globe-stage">
      <p>{t.empty}</p>
      <p className="muted">{t.hint}</p>
    </div>
  );
}
