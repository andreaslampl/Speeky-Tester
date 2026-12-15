import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages: /Speeky-Tester/ (Default, per BASE_PATH überschreibbar).
// Native App (Capacitor, `--mode native`): Assets liegen im Root.
export default defineConfig(({ mode }) => ({
  base: mode === 'native' ? '/' : (process.env.BASE_PATH ?? '/Speeky-Tester/'),
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons.svg'],
      manifest: {
        name: 'Speeky-Tester',
        short_name: 'Speeky',
        description:
          'Lautsprecher-Messung mit externem Testton – offline-fähige PWA',
        theme_color: '#1a2332',
        background_color: '#0f1419',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'de',
        // start_url/scope bewusst weggelassen: vite-plugin-pwa nimmt dann die
        // Build-Base (/Speeky-Tester/ bzw. / für die native App).
        icons: [
          {
            src: 'icons.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,ico,png,woff2}'],
        // pdf.js-Worker und Export-Bibliotheken sind groß, sollen aber offline verfügbar sein.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
}));
