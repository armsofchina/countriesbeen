/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

/** Version from package.json, shown as major.minor ("1.1.0" → "1.1"). Each release to main adds 0.1. */
const PKG_VERSION = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;
const APP_VERSION = PKG_VERSION.replace(/\.0$/, '');

export default defineConfig({
  resolve: {
    alias: {
      // Hex layers are unused; see src/stubs/h3-js.ts.
      'h3-js': fileURLToPath(new URL('./src/stubs/h3-js.ts', import.meta.url)),
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // Reference data is emitted as hashed JSON assets, never inlined.
    assetsInlineLimit: (file) => (file.endsWith('.json') ? false : undefined),
  },
  plugins: [
    react(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'prompt',
      injectRegister: false,
      filename: 'sw.js',
      includeAssets: ['favicon.svg', 'icons/*.png', 'robots.txt'],
      manifest: {
        id: '/',
        name: 'Country Tracker',
        short_name: 'Countries',
        description: 'Track the countries you have visited, explore a 3D globe offline, and compare flights.',
        start_url: '/?source=pwa',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#07111f',
        theme_color: '#07111f',
        categories: ['travel', 'lifestyle'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Explicitly precache non-default file types (JSON reference data, webmanifest, txt).
        globPatterns: ['**/*.{js,css,html,json,svg,png,ico,webmanifest,txt,woff2}'],
        globIgnores: ['**/node_modules/**', 'sw.js', 'workbox-*.js'],
        // Largest bundled file is the airport directory (~0.5 MB); keep headroom but bounded.
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: '/index.html',
        // API endpoints must never receive the cached app shell.
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: false,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly',
            method: 'POST',
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
            handler: 'NetworkOnly',
            method: 'GET',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 20000,
  },
});
