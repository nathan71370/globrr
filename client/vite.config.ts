import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { inkrr } from '@azrodorza/inkrr/vite';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stampServiceWorker } from './src/swStamp.ts';

// Ties the service worker's cache name to the build, so a new build drops the old hashed files from the devices.
const stampSw = () => ({
  name: 'stamp-sw',
  apply: 'build' as const,
  closeBundle() {
    const sw = join('dist', 'sw.js');
    writeFileSync(sw, stampServiceWorker(readFileSync(sw, 'utf8'), readdirSync(join('dist', 'assets'))));
  },
});

export default defineConfig({
  plugins: [react(), inkrr({ app: 'globrr' }), stampSw()],
  server: {
    port: 5189,
    strictPort: true,
    proxy: { '/api': 'http://localhost:3009', '/auth': 'http://localhost:3009' },
  },
  // MapLibre alone weighs about 1 MB minified; the globe is the home screen, so it is not split off.
  build: { sourcemap: false, chunkSizeWarningLimit: 1400 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
