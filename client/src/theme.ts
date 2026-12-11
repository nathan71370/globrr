// Thème clair ou sombre. Sans choix du membre, on suit l'appareil ; son choix est gardé sur cet appareil.
// Le même calcul est fait dans index.html avant le premier affichage, pour éviter un éclair de la mauvaise couleur.
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'globrr-theme';
const PAPER: Record<Theme, string> = { light: '#ffffff', dark: '#000000' };

export function resolveTheme(stored: string | null, systemDark: boolean): Theme {
  return stored === 'light' || stored === 'dark' ? stored : systemDark ? 'dark' : 'light';
}

/** Rayon du cercle qui, parti de (x, y), recouvre toute la fenêtre. */
export const revealRadius = (x: number, y: number, w: number, h: number): number => Math.hypot(Math.max(x, w - x), Math.max(y, h - y));

const stored = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const system = () => window.matchMedia('(prefers-color-scheme: dark)');
const current = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  // La barre du navigateur ou du téléphone prend la couleur du fond.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', PAPER[theme]));
  window.dispatchEvent(new Event('globrr-theme'));
}

/**
 * Change de thème. La nouvelle couleur s'étend en cercle depuis le bouton,
 * sauf si le navigateur ne sait pas le faire ou si le membre a demandé moins d'animations.
 */
export function switchTheme(theme: Theme, from?: { x: number; y: number }): void {
  try { localStorage.setItem(KEY, theme); } catch { /* navigation privée : le choix tient jusqu'au rechargement */ }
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

/** Le thème affiché, tenu à jour ; suit l'appareil tant que le membre n'a rien choisi. */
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
