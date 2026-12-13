import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api.ts';
import { ago } from '../format.ts';
import { msgs, useLang, useT } from '../i18n.ts';
import { appStore, useMe } from '../store.ts';
import type { MemberSummary, Trip, TripComment } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { usePeople } from './Companions.tsx';

const M = msgs(
  {
    title: 'Commentaires', none: 'Pas encore de commentaire.', placeholder: 'Un mot sur ce voyage…', send: 'Envoyer', sending: 'Envoi…',
    about: 'À propos de', whole: 'Tout le voyage', on: (step: string) => `sur ${step}`, remove: 'Supprimer', removeOf: (pseudo: string) => `Supprimer le commentaire de ${pseudo}`,
    gone: 'Ancien membre', failed: 'Les commentaires n’ont pas pu être chargés.',
  },
  {
    title: 'Comments', none: 'No comments yet.', placeholder: 'A word about this trip…', send: 'Send', sending: 'Sending…',
    about: 'About', whole: 'The whole trip', on: (step) => `on ${step}`, remove: 'Delete', removeOf: (pseudo) => `Delete ${pseudo}’s comment`,
    gone: 'Former member', failed: 'The comments could not be loaded.',
  },
);
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Under a trip's steps: what the members said about the trip or one of its steps, and a field to add a word.
 * One's own comments can be deleted; on one's own trip (`own`), any of them.
 */
export function Comments({ trip, own }: { trip: Trip; own: boolean }) {
  const t = useT(M);
  const lang = useLang();
  const me = useMe();
  const people = usePeople();
  const [comments, setComments] = useState<TripComment[] | null | 'error'>(null);
  const [text, setText] = useState('');
  const [stepId, setStepId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    setComments(null);
    setText('');
    setStepId(null);
    api.comments(trip.id).then((c) => { if (on) setComments(c); }).catch(() => { if (on) setComments('error'); });
    return () => { on = false; };
  }, [trip.id]);
  const who = new Map<number, MemberSummary>((people ?? []).map((p) => [p.userId, p]));
  const about = stepId !== null && trip.steps.some((s) => s.id === stepId) ? stepId : null;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const made = await api.addComment(trip.id, text.trim(), about);
      setComments((cur) => (Array.isArray(cur) ? [...cur, made] : [made]));
      setText('');
      setStepId(null);
    } catch (err) { appStore.getState().notify(messageOf(err)); } finally { setBusy(false); }
  };
  const remove = async (c: TripComment) => {
    const before = comments;
    setComments((cur) => (Array.isArray(cur) ? cur.filter((x) => x.id !== c.id) : cur));
    try { await api.deleteComment(c.id); } catch (err) { setComments(before); appStore.getState().notify(messageOf(err)); }
  };
  const now = Date.now();
  const list = Array.isArray(comments) ? comments : [];
  return (
    <section className="comments" aria-labelledby="comments-title">
      <h3 id="comments-title">{t.title}{list.length > 0 && <span className="count">{list.length}</span>}</h3>
      {comments === 'error' ? <p className="muted">{t.failed}</p> : comments !== null && list.length === 0 && <p className="muted comments-none">{t.none}</p>}
      {list.length > 0 && (
        <ul className="comment-list">
          {list.map((c) => {
            const p = who.get(c.userId) ?? { userId: c.userId, pseudo: t.gone, avatarUrl: null };
            const step = c.stepId !== null ? trip.steps.find((s) => s.id === c.stepId) : undefined;
            return (
              <li key={c.id} className="comment">
                <Avatar m={p} />
                <div className="comment-body">
                  <p className="comment-head"><b>{p.pseudo}</b>{step && <span className="comment-step">{t.on(step.name)}</span>}<span className="muted">{ago(c.at, now, lang === 'fr' ? 'fr-FR' : 'en-GB')}</span></p>
                  <p className="comment-text">{c.body}</p>
                </div>
                {(c.userId === me.userId || own) && (
                  <button type="button" className="comment-remove" title={t.remove} aria-label={t.removeOf(p.pseudo)} onClick={() => void remove(c)}>
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form className="comment-form" onSubmit={send}>
        <textarea className="textarea" rows={2} maxLength={1000} placeholder={t.placeholder} aria-label={t.placeholder} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(e); }} />
        <div className="comment-form-row">
          {trip.steps.length > 0 && (
            <select className="field" aria-label={t.about} value={about === null ? '' : String(about)} onChange={(e) => setStepId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{t.whole}</option>
              {trip.steps.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
          <button type="submit" className="btn btn-small" disabled={!text.trim() || busy}>{busy ? t.sending : t.send}</button>
        </div>
      </form>
    </section>
  );
}
