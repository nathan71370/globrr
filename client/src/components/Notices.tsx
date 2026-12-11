import { useEffect } from 'react';
import { msgs, useT } from '../i18n.ts';
import { appStore, useApp } from '../store.ts';

const HIDE_AFTER_MS = 6000;
/** inputs one does not type into */
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);

const M = msgs({ undo: 'Annuler' }, { undo: 'Undo' });

/**
 * Shows the latest error of the app store as a toast that goes away by itself, and, above it, the delete that
 * can still be taken back (its button, or Ctrl/⌘ + Z outside a text field).
 */
export function Notices() {
  const t = useT(M);
  const error = useApp((s) => s.error);
  const clearError = useApp((s) => s.clearError);
  const undo = useApp((s) => s.undo);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(clearError, HIDE_AFTER_MS);
    return () => clearTimeout(id);
  }, [error, clearError]);
  // A delete waiting for its undo is sent when the page goes (closed, reloaded, sent to the background for good).
  useEffect(() => {
    const go = () => appStore.getState().flushDelete();
    window.addEventListener('pagehide', go);
    return () => window.removeEventListener('pagehide', go);
  }, []);
  useEffect(() => {
    if (!undo) return;
    const key = (e: KeyboardEvent) => {
      // Only a field that takes text keeps Ctrl/⌘ + Z for its own undo; on a checkbox or a button it takes the delete back.
      const el = e.target as HTMLElement | null;
      const typing = el instanceof HTMLTextAreaElement || el?.isContentEditable
        || (el instanceof HTMLInputElement && !NOT_TEXT.has(el.type));
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); appStore.getState().undoDelete(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [undo]);
  // The live region stays in the page, so what appears in it is read out.
  return (
    <div className="toasts">
      <div role="status" className="toast-slot">
        {undo && (
          <div key={undo.n} className="toast toast-undo">
            <span>{undo.message}</span>
            <button type="button" className="toast-btn" onClick={() => appStore.getState().undoDelete()}>{t.undo}</button>
            <span className="toast-clock" aria-hidden="true" />
          </div>
        )}
      </div>
      {error && <div className="toast" role="alert">{error}</div>}
    </div>
  );
}
