import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    // allow the Islo preview proxy (*.share.islo.dev) to reach the dev server
    allowedHosts: ['.islo.dev', 'localhost', '127.0.0.1'],
    proxy: { '/api': 'http://127.0.0.1:3001', '/dashboard': 'http://127.0.0.1:3001', '/artifacts': 'http://127.0.0.1:3001' },
  },
  preview: { host: '0.0.0.0', port: 4173 },
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  test: { root: '.', include: ['tests/unit/**/*.test.ts'], environment: 'node' },
} as any);
