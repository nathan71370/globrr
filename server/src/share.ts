// Public link of a trip: its owner can make a long random address that shows the trip, read-only, to someone
// who has no account. The page is plain HTML drawn by the server (no script, no session, nothing of the app):
// the title, dates, public note and steps of that one trip, on a small map. Never the organizer, the photos,
// the comments or anybody's name. The owner can take the link back at any time.
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context, Hono } from 'hono';
import { fail, type Ctx } from './app.ts';
import { viewerOf } from './auth.ts';
import { countryShapes } from './countries.ts';
import { todayOf } from './dates.ts';
import { haversineKm } from './geo.ts';
import { langOf, m, type Lang } from './i18n.ts';
import { rateLimit } from './rateLimit.ts';
import { id, notFound, tripsOf } from './trips.ts';
import type { Step, TransportMode, Trip } from './types.ts';

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
/** 24 random bytes: a link nobody can guess. */
export const newShareToken = (): string => randomBytes(24).toString('base64url');
/** Pages served to people without an account, all links together, per minute. */
const PAGES_PER_MINUTE = 240;

type XY = [number, number];
const RAD = Math.PI / 180;

/** Points along the shortest path between two places, about one every 200 km. */
function arc(a: Step, b: Step): XY[] {
  const n = Math.max(1, Math.min(64, Math.ceil(haversineKm(a, b) / 200)));
  const v = (p: Step) => { const la = p.lat * RAD, lo = p.lng * RAD; return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; };
  const p = v(a), q = v(b);
  const w = Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  const out: XY[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const [ka, kb] = w < 1e-9 ? [1 - f, f] : [Math.sin((1 - f) * w) / Math.sin(w), Math.sin(f * w) / Math.sin(w)];
    const x = ka * p[0] + kb * q[0], y = ka * p[1] + kb * q[1], z = ka * p[2] + kb * q[2];
    out.push([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]);
  }
  return out;
}

/** Longitudes made continuous along a line: no jump at the antimeridian. */
function unwrap(points: XY[], from: number): XY[] {
  let prev = from;
  return points.map(([lng, lat]) => {
    const x = prev + ((((lng - prev) % 360) + 540) % 360) - 180;
    prev = x;
    return [x, lat];
  });
}

const W = 1000;

/** The trip on a flat map framed around it (land, the route, the numbered steps), as SVG. Empty without a step. */
export function shareMap(steps: Step[]): string {
  if (!steps.length) return '';
  // the route, leg after leg, as one continuous line
  const legs: XY[][] = [];
  const at: XY[] = [[steps[0].lng, steps[0].lat]];
  for (let i = 1; i < steps.length; i++) {
    const b = steps[i];
    const line = unwrap(b.route && b.route.length > 1 ? b.route : arc(steps[i - 1], b), at[i - 1][0]);
    // a kept road route may start a little off the step: the leg still joins both
    legs.push([at[i - 1], ...line, [line.at(-1)![0], b.lat]]);
    at.push([line.at(-1)![0], b.lat]);
  }
  const all = [...at, ...legs.flat()];
  let x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  // longitudes are squeezed as on the ground at the trip's latitude
  const k = Math.max(0.3, Math.cos(((y0 + y1) / 2) * RAD));
  const padX = Math.max((x1 - x0) * 0.14, 2.5 / k), padY = Math.max((y1 - y0) * 0.14, 2.5);
  x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
  // a frame neither too flat nor too tall
  const ratio = ((x1 - x0) * k) / (y1 - y0);
  if (ratio < 1.3) { const add = ((1.3 * (y1 - y0)) / k - (x1 - x0)) / 2; x0 -= add; x1 += add; }
  if (ratio > 2.4) { const add = (((x1 - x0) * k) / 2.4 - (y1 - y0)) / 2; y0 -= add; y1 += add; }
  const scale = W / ((x1 - x0) * k);
  const H = Math.round((y1 - y0) * scale);
  const px = ([x, y]: XY): string => `${((x - x0) * k * scale).toFixed(1)} ${((y1 - y) * scale).toFixed(1)}`;

  // land: each outline that crosses the frame, thinned to what the size of the picture can show
  const min = (x1 - x0) / 700;
  let land = '';
  for (const shape of countryShapes()) {
    for (const poly of shape.polygons) {
      if (poly.maxLat < y0 || poly.minLat > y1 || !poly.rings[0]?.length) continue;
      const ring = unwrap(poly.rings[0], poly.rings[0][0][0]);
      let a = Infinity, b = -Infinity;
      for (const [x] of ring) { if (x < a) a = x; if (x > b) b = x; }
      // the same outline one turn of the globe to the east or west, when that is what the frame shows
      for (let turn = Math.ceil((x0 - b) / 360); a + turn * 360 <= x1; turn++) {
        const off = turn * 360;
        let d = '';
        let last: XY | null = null;
        let kept = 0;
        for (const [x, y] of ring) {
          if (last && Math.abs(x - last[0]) + Math.abs(y - last[1]) < min) continue;
          last = [x, y];
          d += `${kept++ ? 'L' : 'M'}${px([x + off, y])}`;
        }
        if (kept >= 3) land += `${d}Z`;
      }
    }
  }
  const route = legs.map((leg) => `M${leg.map(px).join('L')}`).join('');
  const dots = at.map((p, i) => { const [cx, cy] = px(p).split(' '); return `<circle cx="${cx}" cy="${cy}" r="11"/><text x="${cx}" y="${cy}">${i + 1}</text>`; }).join('');
  return `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-hidden="true"><path class="land" d="${land}"/><path class="way" d="${route}"/><g class="dots">${dots}</g></svg>`;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const TEXT = {
  fr: {
    states: { done: 'Fait', ongoing: 'En cours', planned: 'Prévu' }, steps: (n: number) => `${n} étape${n > 1 ? 's' : ''}`, noDates: 'Dates à venir', noSteps: 'Pas encore d’étape.',
    modes: { plane: 'Avion', train: 'Train', car: 'Voiture', bus: 'Bus', boat: 'Bateau', walk: 'À pied' } as Record<TransportMode, string>,
    foot: 'Voyage partagé en lecture seule avec Globrr.', other: 'English', day: 'j',
    gone: 'Ce lien n’existe pas ou plus.', goneHint: 'La personne qui l’a partagé l’a peut-être retiré.', busy: 'Trop de visites en ce moment. Réessaie dans une minute.', shared: 'Voyage partagé',
  },
  en: {
    states: { done: 'Done', ongoing: 'Ongoing', planned: 'Planned' }, steps: (n: number) => `${n} step${n === 1 ? '' : 's'}`, noDates: 'Dates to come', noSteps: 'No steps yet.',
    modes: { plane: 'Plane', train: 'Train', car: 'Car', bus: 'Bus', boat: 'Boat', walk: 'On foot' } as Record<TransportMode, string>,
    foot: 'Trip shared read-only with Globrr.', other: 'Français', day: 'd',
    gone: 'This link does not exist (any more).', goneHint: 'The person who shared it may have taken it back.', busy: 'Too many visits right now. Try again in a minute.', shared: 'Shared trip',
  },
};

const day = (date: string, lang: Lang): string => new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const range = (a: string | null, b: string | null, lang: Lang): string | null => (a && b && a !== b ? `${day(a, lang)} – ${day(b, lang)}` : a || b ? day((a ?? b)!, lang) : null);
function travelTime(minutes: number, lang: Lang): string {
  const h = Math.floor(minutes / 60), mn = minutes % 60;
  if (h === 0) return `${mn} min`;
  if (h >= 48) return `${Math.floor(h / 24)} ${TEXT[lang].day}${h % 24 ? ` ${h % 24} h` : ''}`;
  return mn ? `${h} h ${String(mn).padStart(2, '0')}` : `${h} h`;
}

const STYLE = `:root{color-scheme:light dark;--paper:#fff;--ink:#111;--muted:#6a6a6a;--surface:#f2f2f2;--line:#dedede;--land:#e9e9e9;--sea:#f8f8f8}
@media (prefers-color-scheme:dark){:root{--paper:#0c0c0c;--ink:#f4f4f4;--muted:#a0a0a0;--surface:#1b1b1b;--line:#2e2e2e;--land:#262626;--sea:#131313}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif}
.wrap{max-width:760px;margin:0 auto;padding:20px 20px 48px}
.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:28px}.mark{font-weight:800;font-size:22px;letter-spacing:-.03em}
.lang{padding:6px 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);font-size:14px;font-weight:600;text-decoration:none}
.sticker{display:inline-block;padding:4px 10px 5px;border-radius:8px 8px 8px 3px;background:#f5b921;color:#2a1f00;font-weight:700;font-size:13px;line-height:1;transform:rotate(-3deg)}
h1{margin:12px 0 6px;font-size:clamp(28px,6vw,40px);line-height:1.05;letter-spacing:-.03em;overflow-wrap:anywhere}
.when{margin:0;font-weight:600}.figures{margin:2px 0 0;color:var(--muted);font-size:14px}
.note{margin:18px 0 0;padding:14px 16px;border-radius:14px;background:var(--surface);white-space:pre-wrap;overflow-wrap:anywhere}
.map{display:block;width:100%;height:auto;max-height:70vh;margin:24px 0 0;border:1px solid var(--line);border-radius:18px;background:var(--sea)}
.land{fill:var(--land);stroke:var(--line);stroke-width:1;stroke-linejoin:round}.way{fill:none;stroke:#f5b921;stroke-width:4;stroke-linecap:round;stroke-linejoin:round}
.dots circle{fill:#f5b921;stroke:#2a1f00;stroke-width:2}.dots text{fill:#2a1f00;font:700 12px system-ui,sans-serif;text-anchor:middle;dominant-baseline:central}
ol{margin:26px 0 0;padding:0;list-style:none}li{position:relative;display:grid;grid-template-columns:26px minmax(0,1fr);column-gap:14px;padding-bottom:16px}
li:not(:last-child)::before{content:'';position:absolute;left:12px;top:30px;bottom:2px;border-left:2px solid var(--line)}
.n{display:grid;place-items:center;width:26px;height:26px;border:2px solid var(--ink);border-radius:50%;font-weight:700;font-size:12px}
.name{font-weight:600;overflow-wrap:anywhere}.sub,.leg{color:var(--muted);font-size:13.5px}.leg{grid-column:2;margin-bottom:6px;font-weight:500}
.text{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.foot{margin-top:28px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13.5px}
.gone{min-height:70vh;display:grid;place-content:center;text-align:center}.gone p{margin:6px 0 0;color:var(--muted)}`;

function page(lang: Lang, title: string, main: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${esc(title)} · Globrr</title><style>${STYLE}</style></head>
<body><div class="wrap"><header class="top"><span class="mark">Globrr</span><a class="lang" href="?lang=${lang === 'fr' ? 'en' : 'fr'}" hreflang="${lang === 'fr' ? 'en' : 'fr'}">${TEXT[lang].other}</a></header>${main}</div></body></html>`;
}

/** The read-only page of a shared trip. Only what the trip's owner already shows the other members, minus the photos. */
export function sharePage(trip: Trip, lang: Lang): string {
  const t = TEXT[lang];
  const km = Math.round(trip.steps.reduce((sum, s, i) => (i ? sum + haversineKm(trip.steps[i - 1], s) : sum), 0));
  const figures = trip.steps.length ? `${t.steps(trip.steps.length)}${trip.steps.length > 1 ? ` · ${new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-GB').format(km)} km` : ''}` : '';
  const steps = trip.steps.map((s, i) => {
    const when = range(s.arriveDate, s.leaveDate, lang);
    const leg = i > 0 && s.transport ? `<span class="leg">${t.modes[s.transport]}${s.transportMinutes !== null ? ` · ${travelTime(s.transportMinutes, lang)}` : ''}</span>` : '';
    return `<li>${leg}<span class="n">${i + 1}</span><div><div class="name">${esc(s.name)}</div>${when ? `<div class="sub">${when}</div>` : ''}${s.note.trim() ? `<p class="text">${esc(s.note)}</p>` : ''}</div></li>`;
  }).join('');
  const main = `<main><span class="sticker">${t.states[trip.state]}</span><h1>${esc(trip.title)}</h1>
<p class="when">${range(trip.startDate, trip.endDate, lang) ?? t.noDates}</p>${figures ? `<p class="figures">${figures}</p>` : ''}
${trip.notePublic.trim() ? `<p class="note">${esc(trip.notePublic)}</p>` : ''}
${shareMap(trip.steps)}
${trip.steps.length ? `<ol>${steps}</ol>` : `<p class="figures">${t.noSteps}</p>`}
<p class="foot">${t.foot}</p></main>`;
  return page(lang, trip.title, main);
}

const HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  // a page that runs nothing and loads nothing: its own style only
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** The page of a shared trip, read without a session: mounted before the sign-in guard. */
export function registerSharePage(app: Hono, { db, now, enabled }: { db: DatabaseSync; now: () => number; enabled: boolean }): void {
  const allowed = rateLimit(now, PAGES_PER_MINUTE, 60_000);
  app.get('/share/:token', (c) => {
    const asked = c.req.query('lang');
    const lang: Lang = asked === 'en' || asked === 'fr' ? asked : langOf(c);
    const t = TEXT[lang];
    const answer = (status: 200 | 404 | 429, html: string) => { const res = c.html(html, status); for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v); return res; };
    const gone = () => answer(404, page(lang, t.shared, `<main class="gone"><h1>${t.gone}</h1><p>${t.goneHint}</p></main>`));
    const token = c.req.param('token');
    if (!enabled || !TOKEN.test(token)) return gone();
    if (!allowed(0)) return answer(429, page(lang, t.shared, `<main class="gone"><h1>${t.busy}</h1></main>`));
    const row = db.prepare('SELECT id, user_id FROM trips WHERE share_token = ?').get(token) as { id: number; user_id: number } | undefined;
    const trip = row && tripsOf(db, row.user_id, todayOf(now())).find((x) => x.id === row.id);
    return trip ? answer(200, sharePage(trip, lang)) : gone();
  });
}

/** For the trip's owner: whether the trip has a public link, making one, taking it back. */
export function registerShare(app: Hono, ctx: Ctx): void {
  const { db, publicLinks: enabled } = ctx;
  const own = (c: Context) => db.prepare('SELECT id, share_token FROM trips WHERE id = ? AND user_id = ?').get(id(c.req.param('id') ?? ''), viewerOf(c).userId) as { id: number; share_token: string | null } | undefined;
  app.get('/api/trips/:id/share', (c) => {
    const trip = own(c);
    return trip ? c.json({ enabled, token: enabled ? trip.share_token : null }) : notFound(c);
  });
  app.post('/api/trips/:id/share', (c) => {
    const trip = own(c);
    if (!trip) return notFound(c);
    if (!enabled) return fail(c, 403, 'désactivé', m('Les liens publics sont désactivés sur ce serveur.', 'Public links are turned off on this server.'));
    const token = trip.share_token ?? newShareToken();
    if (!trip.share_token) db.prepare('UPDATE trips SET share_token = ? WHERE id = ?').run(token, trip.id);
    return c.json({ enabled, token }, trip.share_token ? 200 : 201);
  });
  app.delete('/api/trips/:id/share', (c) => {
    const trip = own(c);
    if (!trip) return notFound(c);
    db.prepare('UPDATE trips SET share_token = NULL WHERE id = ?').run(trip.id);
    return c.json({ enabled, token: null });
  });
}
