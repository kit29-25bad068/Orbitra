import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'ORBITRA Emergency Coordination',
        short_name: 'ORBITRA',
        description: 'Connect • Inform • Protect — Multilingual Offline-First Disaster Coordination',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/'
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,svg,json,woff2}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/coordinator/i, /^\/admin/i],
        runtimeCaching: [
          {
            urlPattern:
              /^\/api\/v1\/(auth|coordinator|admin|incidents|resources|inventory|teams|assignments|notifications|analytics)\//i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^\/api\/v1\/distress-requests\/track/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^\/api\/v1\/distress-requests$/i,
            method: 'POST',
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^\/api\/v1\/alerts/i,
            method: 'GET',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'orbitra-public-alerts',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 30, maxAgeSeconds: 3600 }
            }
          },
          {
            urlPattern: /^\/api\/v1\/(regions|preparedness|shelters)/i,
            method: 'GET',
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'orbitra-public-reference',
              expiration: { maxEntries: 50, maxAgeSeconds: 86400 }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true
      }
    }
  }
});
