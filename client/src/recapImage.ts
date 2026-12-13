// The year in review as a picture to share: drawn on a canvas, 1080 × 1350 (the portrait size of social feeds).
import type { Recap } from './recap.ts';

export const RECAP_W = 1080;
export const RECAP_H = 1350;

export type RecapTexts = {
  pseudo: string;
  heading: string;
  /** Three figures, each with its label: countries, trips, kilometres. */
  figures: [string, string][];
  longestLabel: string;
  longestTitle: string | null;
  longestDetail: string | null;
  /** Names of the year's countries, in the reader's language. */
  countries: string[];
  more: (n: number) => string;
};
export type RecapStyle = { display: string; body: string; accent: string; accentInk: string };

const INK = '#ffffff';
const MUTED = '#9a9a9a';
const PAPER = '#0c0c0c';
const PAD = 84;

/** `text` cut with an ellipsis so that it fits in `max` px with the font set on `g`. */
function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** The names that fit on `lines` lines of `max` px, joined by « · »; what is left over is counted by `more`. */
export function wrapNames(names: string[], measure: (s: string) => number, max: number, lines: number, more: (n: number) => string): string[] {
  const out: string[] = [];
  let line = '';
  for (let i = 0; i < names.length; i++) {
    const next = line ? `${line} · ${names[i]}` : names[i];
    const rest = names.length - i - 1;
    // on the last line, keep room for the count of what would not fit
    const room = out.length === lines - 1 && rest > 0 ? max - measure(` · ${more(rest)}`) : max;
    if (measure(next) <= room || !line) { line = next; continue; }
    if (out.length === lines - 1) { out.push(`${line} · ${more(names.length - i)}`); return out; }
    out.push(line);
    line = names[i];
  }
  if (line) out.push(line);
  return out;
}

export function drawRecap(g: CanvasRenderingContext2D, r: Recap, t: RecapTexts, s: RecapStyle): void {
  const font = (weight: number, px: number, family: string) => { g.font = `${weight} ${px}px ${family}`; };
  g.fillStyle = PAPER;
  g.fillRect(0, 0, RECAP_W, RECAP_H);

  // a globe rising behind the figures: parallels and meridians, barely there
  g.save();
  g.strokeStyle = '#262626';
  g.lineWidth = 3;
  const cx = RECAP_W - 90, cy = 330, R = 430;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
  for (const k of [0.33, 0.68]) { g.beginPath(); g.ellipse(cx, cy, R * k, R, 0, 0, Math.PI * 2); g.stroke(); }
  for (const k of [-0.5, 0, 0.5]) { const y = cy + R * k; const half = Math.sqrt(R * R - (R * k) ** 2); g.beginPath(); g.moveTo(cx - half, y); g.lineTo(cx + half, y); g.stroke(); }
  g.restore();

  g.textBaseline = 'alphabetic';
  g.fillStyle = INK;
  font(800, 46, s.display);
  g.fillText('Globrr', PAD, 128);
  font(600, 34, s.body);
  g.fillStyle = MUTED;
  g.textAlign = 'right';
  g.fillText(fit(g, t.pseudo, 420), RECAP_W - PAD, 126);
  g.textAlign = 'left';

  // the year, on the app's one coloured element: a sticker, slightly askew
  g.save();
  g.translate(PAD, 250);
  g.rotate(-0.045);
  font(800, 150, s.display);
  const w = g.measureText(String(r.year)).width + 72;
  g.fillStyle = s.accent;
  g.beginPath(); g.roundRect(-10, 0, w, 196, [40, 40, 40, 12]); g.fill();
  g.fillStyle = s.accentInk;
  g.fillText(String(r.year), 26, 150);
  g.restore();
  g.fillStyle = INK;
  font(700, 50, s.display);
  g.fillText(fit(g, t.heading, RECAP_W - 2 * PAD), PAD, 540);

  let y = 700;
  for (const [figure, label] of t.figures) {
    font(800, 132, s.display);
    g.fillStyle = INK;
    g.fillText(figure, PAD, y);
    const x = PAD + g.measureText(figure).width + 26;
    font(600, 44, s.body);
    g.fillStyle = MUTED;
    g.fillText(label, x, y);
    y += 150;
  }

  y = 1090;
  g.strokeStyle = '#2e2e2e';
  g.lineWidth = 2;
  g.beginPath(); g.moveTo(PAD, y); g.lineTo(RECAP_W - PAD, y); g.stroke();
  if (t.longestTitle) {
    font(600, 30, s.body);
    g.fillStyle = MUTED;
    g.fillText(t.longestLabel.toUpperCase(), PAD, y + 58);
    font(700, 46, s.display);
    g.fillStyle = INK;
    g.fillText(fit(g, t.longestTitle, RECAP_W - 2 * PAD), PAD, y + 116);
    if (t.longestDetail) { font(500, 32, s.body); g.fillStyle = MUTED; g.fillText(t.longestDetail, PAD, y + 160); }
  }
  font(500, 28, s.body);
  g.fillStyle = MUTED;
  const lines = wrapNames(t.countries, (x) => g.measureText(x).width, RECAP_W - 2 * PAD, 1, t.more);
  if (lines[0]) g.fillText(lines[0], PAD, RECAP_H - 56);
}
