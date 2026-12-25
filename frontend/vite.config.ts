import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),

    // ── PWA (offline-first) ────────────────────────────────
    VitePWA({
      registerType: 'autoUpdate',   // silently apply new SW versions
      includeAssets: [               // static files NOT in the Vite bundle graph
        'favicon.svg',
        'icons.svg',
      ],

      // ── App Manifest ──────────────────────────────────────
      manifest: {
        name: 'Dairy Manager',
        short_name: 'DairyMgr',
        description:
          'Offline-first dairy route management, billing & ledger app.',
        start_url: '/',
        display: 'standalone',
        orientation: 'portrait',
        theme_color: '#FFFCF5',       // --color-surface (Buttery Caramel bg)
        background_color: '#FFFCF5',  // --color-surface (Buttery Caramel bg)
        icons: [
          {
            src: 'favicon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: 'icons.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable',
          },
        ],
      },

      // ── Workbox — strict CacheFirst for app shell ─────────
      workbox: {
        // Precache the entire build output (index.html + JS/CSS bundles).
        // Note: locale JSONs are bundled into the JS via static imports in
        // i18n.ts, so they're already inside the precached JS chunk.
        globPatterns: [
          '**/*.{js,css,html}',         // compiled TSX/CSS bundles + index.html
        ],

        // SPA navigation: serve index.html for client-side routes,
        // but NEVER intercept /api/ calls — those must hit the network.
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],

        // Runtime caching for assets loaded outside the bundle graph
        runtimeCaching: [
          {
            // Cache the SVG icons / any other static assets
            urlPattern: /\.(?:svg|png|jpg|jpeg|webp|ico)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'static-assets',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
              },
            },
          },
          {
            // Google Fonts (if added later)
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets',
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-webfonts',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
              },
            },
          },
        ],
      },
    }),
  ],
})
