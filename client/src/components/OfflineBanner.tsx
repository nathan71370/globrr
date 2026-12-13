import { useSyncExternalStore } from 'react';
import { msgs, useT } from '../i18n.ts';

const M = msgs(
  { offline: 'Hors ligne', more: ' · dernière copie, lecture seule', label: 'Hors ligne : tu consultes la dernière copie de tes voyages et de leur organisation. Les modifications reviendront avec le réseau.' },
  { offline: 'Offline', more: ' · last copy, read-only', label: 'Offline: you are reading the last copy of your trips and their organisation. Editing comes back with the network.' },
);

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
};
/** Whether the device says it has a network. */
export const useOnline = (): boolean => useSyncExternalStore(subscribe, () => navigator.onLine);

/** A line at the top of the app while the device is offline. */
export function OfflineBanner() {
  const t = useT(M);
  if (useOnline()) return null;
  return <p className="offline-banner" role="status" aria-label={t.label} title={t.label}>{t.offline}<span className="offline-more">{t.more}</span></p>;
}
