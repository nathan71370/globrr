// Light or dark theme. Without a choice by the member, follow the device; the choice is kept on this device.
// The same computation runs in index.html before the first paint, to avoid a flash of the wrong colour.
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'globrr-theme';
const PAPER: Record<Theme, string> = { light: '#ffffff', dark: '#000000' };

export function resolveTheme(stored: string | null, systemDark: boolean): Theme {
  return stored === 'light' || stored === 'dark' ? stored : systemDark ? 'dark' : 'light';
}

/** Radius of the circle that, growing from (x, y), covers the whole window. */
export const revealRadius = (x: number, y: number, w: number, h: number): number => Math.hypot(Math.max(x, w - x), Math.max(y, h - y));

const stored = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const system = () => window.matchMedia('(prefers-color-scheme: dark)');
const current = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  // The browser or phone bar takes the background colour.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', PAPER[theme]));
  window.dispatchEvent(new Event('globrr-theme'));
}

/**
 * Switches theme. The new colour spreads in a circle from the button,
 * unless the browser cannot do it or the member asked for less motion.
 */
export function switchTheme(theme: Theme, from?: { x: number; y: number }): void {
  try { localStorage.setItem(KEY, theme); } catch { /* private browsing: the choice lasts until reload */ }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || calm || !from) { apply(theme); return; }
  const r = revealRadius(from.x, from.y, window.innerWidth, window.innerHeight);
  const root = document.documentElement;
  root.classList.add('theme-switching');
  const t = document.startViewTransition(() => apply(theme));
  t.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${r}px at ${from.x}px ${from.y}px)`] },
      { duration: 620, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
  t.finished.finally(() => root.classList.remove('theme-switching'));
}

/** The displayed theme, kept up to date; follows the device as long as the member has chosen nothing. */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    const onChange = () => setTheme(current());
    const mq = system();
    const onSystem = () => { if (stored() !== 'light' && stored() !== 'dark') apply(resolveTheme(null, mq.matches)); };
    window.addEventListener('globrr-theme', onChange);
    mq.addEventListener('change', onSystem);
    return () => { window.removeEventListener('globrr-theme', onChange); mq.removeEventListener('change', onSystem); };
  }, []);
  return theme;
}
