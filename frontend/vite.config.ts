import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Rewrite the SW cache VERSION at build time so every deploy invalidates
// the prior shell cache. Dev keeps the placeholder 'whysper-v1' (the SW is
// served verbatim from public/ in dev).
function swVersionPlugin(): Plugin {
  return {
    name: 'whysper-sw-version',
    apply: 'build',
    closeBundle() {
      const swPath = resolve(__dirname, 'dist', 'sw.js');
      if (!existsSync(swPath)) return;
      let tag: string;
      try {
        tag = execSync('git rev-parse --short HEAD', { cwd: __dirname }).toString().trim();
      } catch {
        tag = Date.now().toString(36);
      }
      const src = readFileSync(swPath, 'utf8');
      const next = src.replace(
        /const VERSION = 'whysper-v1';/,
        `const VERSION = 'whysper-${tag}';`
      );
      if (next !== src) writeFileSync(swPath, next);
    }
  };
}

export default defineConfig({
  plugins: [react(), swVersionPlugin()],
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
