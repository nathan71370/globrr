/** Replaces the `__BUILD__` placeholder of the service worker with a short id of the build's files. */
export function stampServiceWorker(source: string, assetNames: string[]): string {
  // FNV-1a over the sorted names: the hashed file names change whenever their content does.
  let h = 0x811c9dc5;
  for (const ch of [...assetNames].sort().join('\n')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return source.replaceAll('__BUILD__', h.toString(36));
}
