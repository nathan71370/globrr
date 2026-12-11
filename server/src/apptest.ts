import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { createApp, ctxOf, type AppOptions, type Ctx } from './app.ts';
import type { AuthState } from './auth.ts';
import { openDb } from './db.ts';
import type { Member } from './members.ts';

export const T0 = Date.parse('2026-12-03T10:00:00Z');
export const DAY = 86_400_000;

export type Res = { status: number; body: any; headers: Headers };
export type Rig = {
  app: Hono;
  ctx: Ctx;
  db: DatabaseSync;
  /** change d'utilisateur connecté */
  as(userId: number, pseudo?: string): void;
  setAuth(state: AuthState | null): void;
  setMembers(m: Member[] | null): void;
  advance(ms: number): void;
  now(): number;
  get(path: string): Promise<Res>;
  post(path: string, body?: unknown): Promise<Res>;
  patch(path: string, body?: unknown): Promise<Res>;
  put(path: string, body?: unknown): Promise<Res>;
  del(path: string): Promise<Res>;
};

/** Monte l'application sur une base en mémoire ; horloge, hasard et services externes pilotés par le test. */
export function rig(overrides: Partial<AppOptions> = {}): Rig {
  const db = openDb(':memory:');
  let viewer = { userId: 1, pseudo: 'Camille', isAdmin: false };
  let forced: AuthState | null = null;
  let members: Member[] | null = [
    { userId: 1, pseudo: 'Camille' },
    { userId: 2, pseudo: 'Bob' },
    { userId: 3, pseudo: 'Alice' },
  ];
  let clock = T0;
  const app = createApp({
    db,
    auth: async () => forced ?? { status: 'ok', viewer },
    members: async () => members,
    now: () => clock,
    random: () => 0,
    ...overrides,
  });
  const call = async (method: string, path: string, body?: unknown): Promise<Res> => {
    const res = await app.request(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* pas du JSON */ }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  return {
    app,
    ctx: ctxOf(app),
    db,
    as(userId, pseudo = `user${userId}`) { viewer = { userId, pseudo, isAdmin: false }; },
    setAuth(state) { forced = state; },
    setMembers(m) { members = m; },
    advance(ms) { clock += ms; },
    now: () => clock,
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b ?? {}),
    put: (p, b) => call('PUT', p, b ?? {}),
    del: (p) => call('DELETE', p),
  };
}
