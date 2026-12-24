import { useEffect, useMemo, useState } from 'react';
import { PEEK_PX, usePhone } from '../components/Sheet.tsx';
import { appStore, useApp } from '../store.ts';
import { useTheme } from '../theme.ts';
import { Globe } from './Globe.tsx';
import { useGlobeView } from './globeView.ts';

/**
 * The one globe of the session, behind the screens (drawn by the app shell, never unmounted). The screens say
 * what it shows through <GlobeView>; without one (Members, Settings), it is hidden: invisible, out of the
 * keyboard order and of screen readers, and paused. It is first built when a screen first asks for it.
 */
export function Stage() {
  const active = useGlobeView((s) => s.active);
  const owner = useGlobeView((s) => s.owner);
  const trips = useGlobeView((s) => s.trips);
  const selectedId = useGlobeView((s) => s.selectedId);
  const stepsOnly = useGlobeView((s) => s.stepsOnly);
  const focus = useGlobeView((s) => s.focus);
  const picking = useGlobeView((s) => s.picking);
  const wished = useGlobeView((s) => s.wished);
  const full = useGlobeView((s) => s.full);
  const insetLeft = useGlobeView((s) => s.insetLeft);
  const quiet = useGlobeView((s) => s.quiet);
  const highlight = useGlobeView((s) => s.highlight);
  const directed = useGlobeView((s) => s.directed);
  const pins = useGlobeView((s) => s.pins);
  const pinSelected = useGlobeView((s) => s.pinSelected);
  const config = useApp((s) => s.config);
  const theme = useTheme();
  const phone = usePhone();
  const [wanted, setWanted] = useState(active);
  const left = full && !phone ? insetLeft : 0;
  const inset = useMemo(() => (phone ? { bottom: PEEK_PX } : left ? { left } : undefined), [phone, left]);

  useEffect(() => {
    if (!active) return;
    setWanted(true);
    // the tile server: asked once; after a failure, asked again on the next visit
    void appStore.getState().loadConfig();
  }, [active]);

  return (
    <div className="stage" data-active={active || undefined} data-full={(active && full) || undefined} data-placing={(active && picking) || undefined} aria-hidden={!active || undefined} inert={!active}>
      {wanted && config !== undefined && (
        <Globe
          active={active} owner={owner} trips={trips} selectedId={selectedId} stepsOnly={stepsOnly} focus={focus} picking={picking}
          wished={wished} quiet={quiet} highlight={highlight} directed={directed} pins={pins} pinSelected={pinSelected}
          theme={theme} tilesUrl={config?.tilesUrl ?? null} glyphsUrl={config?.glyphsUrl} inset={inset}
        />
      )}
    </div>
  );
}
