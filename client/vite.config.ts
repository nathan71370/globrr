import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5189,
    strictPort: true,
    proxy: { '/api': 'http://localhost:3009', '/auth': 'http://localhost:3009' },
  },
  // MapLibre alone weighs about 1 MB minified; the globe is the home screen, so it is not split off.
  build: { sourcemap: false, chunkSizeWarningLimit: 1400 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
