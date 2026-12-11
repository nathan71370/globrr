import { useId } from 'react';
import { msgs, useT } from '../i18n.ts';
import { switchTheme, useTheme } from '../theme.ts';

/** Sun/moon button: the sun loses its rays and is bitten into a moon. */
const M = msgs({ dark: 'Passer en sombre', light: 'Passer en clair' }, { dark: 'Switch to dark', light: 'Switch to light' });

export function ThemeToggle() {
  const t = useT(M);
  const theme = useTheme();
  const maskId = useId();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button" className="theme-toggle" data-theme-now={theme}
      aria-label={next === 'dark' ? t.dark : t.light} title={next === 'dark' ? t.dark : t.light}
      onClick={(e) => {
        const b = e.currentTarget.getBoundingClientRect();
        switchTheme(next, { x: b.left + b.width / 2, y: b.top + b.height / 2 });
      }}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <mask id={maskId}>
          <rect width="24" height="24" fill="#fff" />
          <circle className="theme-bite" cx="24" cy="4" r="7" fill="#000" />
        </mask>
        <circle className="theme-disc" cx="12" cy="12" r="5" fill="currentColor" mask={`url(#${maskId})`} />
        <g className="theme-rays" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </g>
      </svg>
    </button>
  );
}
