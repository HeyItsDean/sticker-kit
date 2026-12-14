import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Relative paths, so the same build works from any folder or host.
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Sticker Kit',
        short_name: 'Sticker Kit',
        description: 'Your own sticker and GIF library.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#1b1e29',
        theme_color: '#1b1e29',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest}'],
        // The cutout model and its runtime are large and rarely needed, so they are kept after first use instead of being downloaded with the app.
        runtimeCaching: [{ urlPattern: /\.(?:wasm|onnx)$/, handler: 'CacheFirst', options: { cacheName: 'cutout-model', expiration: { maxEntries: 12 } } }],
      },
    }),
  ],
});
