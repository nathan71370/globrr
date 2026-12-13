/**
 * Replaces the placeholders of the service worker: `__BUILD__` with a short id of the build's files, `__ASSETS__`
 * with the list of those files (as JSON), which the worker keeps on the device so the app opens offline.
 */
export function stampServiceWorker(source: string, assetNames: string[]): string {
  const names = [...assetNames].sort();
  // FNV-1a over the sorted names: the hashed file names change whenever their content does.
  let h = 0x811c9dc5;
  for (const ch of names.join('\n')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  // file names only (letters, digits, dots, dashes): nothing that could end the quoted text they are put in
  const assets = JSON.stringify(names.filter((n) => /^[\w.-]+$/.test(n)).map((n) => `/assets/${n}`));
  return source.replaceAll('__BUILD__', h.toString(36)).replaceAll('__ASSETS__', assets);
}
