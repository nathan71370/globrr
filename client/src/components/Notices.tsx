import { useEffect } from 'react';
import { useApp } from '../store.ts';

const HIDE_AFTER_MS = 6000;

/** Shows the latest error of the app store as a toast that goes away by itself. */
export function Notices() {
  const error = useApp((s) => s.error);
  const clearError = useApp((s) => s.clearError);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(clearError, HIDE_AFTER_MS);
    return () => clearTimeout(id);
  }, [error, clearError]);
  return error ? <div className="toast" role="alert">{error}</div> : null;
}
