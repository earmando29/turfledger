import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
  version: string;
};
const rawAppVersion = process.env.APP_VERSION?.trim() || `v${pkg.version}`;
const resolvedAppVersion = rawAppVersion.startsWith('v') || rawAppVersion.startsWith('edge')
  ? rawAppVersion
  : `v${rawAppVersion}`;

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(resolvedAppVersion),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'TurfLedger — Lawn Care Operations',
        short_name: 'TurfLedger',
        description: 'Field-ready scheduling, client ledger, and proof-of-work for lawn care pros.',
        theme_color: '#14532d',
        background_color: '#f3f5f4',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  build: {
    // Emit directly into Go's embed.FS directory for single-binary deployment
    outDir: path.resolve(__dirname, '../api/internal/webembed/dist'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
    },
  },
});
