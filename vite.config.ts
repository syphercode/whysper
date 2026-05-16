import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api':       { target: 'http://localhost:3001', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:3001', ws: true, changeOrigin: true }
    }
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          // Group heavy third-party deps into stable, cacheable chunks.
          // Keeps the main app bundle smaller and allows parallel download.
          react:    ['react', 'react-dom', 'react-router-dom'],
          tiptap:   [
            '@tiptap/react', '@tiptap/core', '@tiptap/starter-kit',
            '@tiptap/extension-link', '@tiptap/extension-placeholder',
            '@tiptap/extension-mention', '@tiptap/suggestion',
            'tiptap-markdown', 'tippy.js'
          ],
          livekit:  ['livekit-client', '@livekit/components-react'],
          icons:    ['lucide-react'],
          socket:   ['socket.io-client'],
          qrcode:   ['qrcode'],
          state:    ['zustand']
        }
      }
    }
  }
});
