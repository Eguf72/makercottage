import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In der Entwicklung wird /api an das Backend (Standard: 4000) weitergeleitet,
// so dass kein CORS-Problem entsteht.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
  build: {
    // Der 3D-Lazy-Chunk (three.js + Loader + occt-GLUE, F01) ist bewusst
    // groß (~680 kB – nur im „3D"-Tab geladen); die Standardwarnung (500 kB)
    // wäre sonst bei jedem Build ein Fehlalarm.
    chunkSizeWarningLimit: 900,
  },
});
