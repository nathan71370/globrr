import { useEffect, useState } from 'react';
import { api, ApiError } from './api.ts';
import { lang, msgs, useLang, useT } from './i18n.ts';
import { useRoute, type Route } from './nav.ts';
import { Notices } from './components/Notices.tsx';
import { OfflineBanner } from './components/OfflineBanner.tsx';
import { HomeLink, LangToggle, ThemeToggle } from '@azrodorza/inkrr/react';
import { theme } from './theme.ts';
import { Home } from './screens/Home.tsx';
import { Profile } from './screens/Profile.tsx';
import { Members } from './screens/Members.tsx';
import { Stage } from './map/Stage.tsx';
import { Import } from './screens/Import.tsx';
import { TimelineImport } from './screens/TimelineImport.tsx';
import { Wishlist } from './screens/Wishlist.tsx';
import { Draw } from './screens/Draw.tsx';
import { Ideas } from './screens/Ideas.tsx';
import { Recap } from './screens/Recap.tsx';
import { Settings } from './screens/Settings.tsx';
import { SignIn } from './screens/SignIn.tsx';
import { MeContext } from './store.ts';
import type { Me } from './types.ts';

const ICONS: Record<string, React.ReactNode> = {
  globe: <><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.5 2.2 2.5 12.8 0 15M10 2.5c-2.5 2.2-2.5 12.8 0 15" /></>,
  wishlist: <path d="M10.5 17s-6.5-3.9-6.5-8.6A3.6 3.6 0 0 1 10.5 6a3.6 3.6 0 0 1 6.5 2.4c0 4.7-6.5 8.6-6.5 8.6Z" />,
  // a compass: asking where to go
  ideas: <><circle cx="10.5" cy="10" r="7.5" /><path d="m13.4 7.1-1.6 4.2-4.2 1.6 1.6-4.2Z" /></>,
  members: <><circle cx="7" cy="7" r="3" /><path d="M1.5 17a5.5 5.5 0 0 1 11 0M13 4.5a3 3 0 0 1 0 5.5M14.5 12.5a5 5 0 0 1 4 4.5" /></>,
};
const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 21 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>
);

const M = msgs(
  {
    globe: 'Globe', wishlist: 'Envies', ideas: 'Idées', members: 'Membres', settings: 'Réglages', settingsOf: (pseudo: string) => `Réglages de ${pseudo}`,
    recap: 'Rétrospective', down: 'Globrr ne répond pas.', retry: 'Réessayer', loading: 'Chargement', nav: 'Navigation principale',
  },
  {
    globe: 'Globe', wishlist: 'Wishlist', ideas: 'Ideas', members: 'Members', settings: 'Settings', settingsOf: (pseudo) => `${pseudo}’s settings`,
    recap: 'Year in review', down: 'Globrr is not responding.', retry: 'Try again', loading: 'Loading', nav: 'Main navigation',
  },
);
type T = typeof M.fr;

type Tab = { key: string; label: string; href: string; routes: Route['name'][] };
const tabs = (t: T): Tab[] => [
  { key: 'globe', label: t.globe, href: '#/', routes: ['home', 'trip', 'edit', 'new', 'recap'] },
  { key: 'wishlist', label: t.wishlist, href: '#/wishlist', routes: ['wishlist', 'draw'] },
  { key: 'ideas', label: t.ideas, href: '#/ideas', routes: ['ideas'] },
  { key: 'members', label: t.members, href: '#/members', routes: ['members', 'member', 'memberTrip'] },
];

const titles = (t: T): Record<Route['name'], string> => ({ home: t.globe, trip: t.globe, edit: t.globe, new: t.globe, members: t.members, member: t.members, memberTrip: t.members, settings: t.settings, import: t.settings, timeline: t.settings, wishlist: t.wishlist, draw: t.wishlist, ideas: t.ideas, recap: t.recap });
/** Screens drawn on the full-bleed globe: no page title, the tools float over the map. */
const onGlobe = (r: Route) => r.name === 'home' || r.name === 'trip' || r.name === 'edit' || r.name === 'new' || r.name === 'member' || r.name === 'memberTrip' || r.name === 'import' || r.name === 'wishlist' || r.name === 'draw' || r.name === 'ideas';

function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'members': return <Members />;
    case 'member':
    case 'memberTrip': return <Profile userId={route.userId} />;
    case 'settings': return <Settings />;
    case 'import': return <Import />;
    case 'timeline': return <TimelineImport />;
    case 'wishlist': return <Wishlist />;
    case 'draw': return <Draw />;
    case 'ideas': return <Ideas />;
    case 'recap': return <Recap year={route.year} />;
    default: return <Home />;
  }
}

export function App() {
  const route = useRoute();
  // Every component reads its texts through `useT` and redraws by itself when the language changes:
  // nothing is remounted (the globe, its camera and the drafts being typed all stay).
  const t = useT(M);
  const shown = useLang();
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    api.me().then(setMe).catch((err) => (err instanceof ApiError && err.status === 401 ? setSignedOut(true) : setFailed(true)));
  }, []);

  if (signedOut) return <SignIn />;
  if (failed) return <div className="empty full"><p>{t.down}</p><button type="button" className="btn" onClick={() => location.reload()}>{t.retry}</button></div>;
  if (!me) return <div className="empty full" aria-busy="true"><p className="muted">{t.loading}</p></div>;

  return (
    <MeContext.Provider value={me}>
      <div className="shell">
        <nav className="nav" aria-label={t.nav}>
          <a className="wordmark" href="#/">Globrr</a>
          <ul>
            {tabs(t).filter((tab) => tab.key !== 'members' || me.authMode !== 'none').map((tab) => (
              <li key={tab.key}><a href={tab.href} aria-current={tab.routes.includes(route.name) ? 'page' : undefined}><Icon name={tab.key} /><span>{tab.label}</span></a></li>
            ))}
          </ul>
          <a className="nav-me" href="#/settings" aria-current={route.name === 'settings' || route.name === 'import' || route.name === 'timeline' ? 'page' : undefined} aria-label={t.settingsOf(me.pseudo)}>
            {me.avatarUrl ? <img src={me.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{me.pseudo.slice(0, 1).toUpperCase()}</span>}
            <span>{me.pseudo}</span>
          </a>
        </nav>
        {/* The globe lives here, behind the screens, for the whole session (map/Stage.tsx). */}
        <div className="stage-host">
          <main className={onGlobe(route) ? 'main main-globe' : 'main'}>
            {onGlobe(route) ? <div className="top-tools map-tools">{me.homeHref && <HomeLink href={me.homeHref} lang={shown} />}<LangToggle lang={lang} /><ThemeToggle theme={theme} lang={shown} /></div> : (
              <header className="top">
                <h1>{titles(t)[route.name]}</h1>
                <div className="top-tools">{me.homeHref && <HomeLink href={me.homeHref} lang={shown} />}<LangToggle lang={lang} /><ThemeToggle theme={theme} lang={shown} /></div>
              </header>
            )}
            <Screen route={route} />
          </main>
          {/* after the screen in the reading and Tab order (the panel first); drawn behind it by z-index */}
          <Stage />
        </div>
        <OfflineBanner />
        <Notices />
      </div>
    </MeContext.Provider>
  );
}
