import type { Context } from 'hono';

export type Member = { userId: number; pseudo: string; avatarUrl?: string | null };
/** The group's members; `null` when the identity service does not answer. */
export type MembersResolver = (c: Context) => Promise<Member[] | null>;

/** `DEV_MEMBERS=1:Camille,2:Bob` — hors production seulement. */
export function parseDevMembers(raw: string): Member[] {
  return raw.split(',').flatMap((part) => {
    const [id, pseudo] = part.trim().split(':');
    const userId = Number(id);
    return id && Number.isInteger(userId) && pseudo ? [{ userId, pseudo }] : [];
  });
}
