import { defineConfig, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export interface PortalViteOptions {
  portalTitle: string;
  shortName: string;
  description: string;
  port: number;
  themeColor?: string;
  offlinePublicCaching?: boolean;
}

export function createPortalViteConfig(opts: PortalViteOptions): UserConfig {
  const apiTarget = process.env['VITE_API_PROXY_TARGET'] ?? 'http://127.0.0.1:4000';

  return defineConfig({
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: opts.portalTitle,
          short_name: opts.shortName,
          description: opts.description,
          theme_color: opts.themeColor ?? '#6257D9',
          background_color: '#F4F2FA',
          display: 'standalone',
          start_url: '/',
          icons: [
            {
              src: '/icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable'
            },
            {
              src: '/icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable'
            }
          ]
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ['**/*.{js,css,html,png,svg,json,woff2}'],
          navigateFallbackDenylist: [/^\/api\//],
          runtimeCaching: [
            {
              urlPattern:
                /^\/api\/v1\/(auth|citizens|volunteers|coordinator|admin|incidents|resources|inventory|teams|assignments|notifications|analytics)\//i,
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
            ...(opts.offlinePublicCaching
              ? [
                  {
                    urlPattern: /^\/api\/v1\/alerts/i,
                    method: 'GET' as const,
                    handler: 'NetworkFirst' as const,
                    options: {
                      cacheName: 'orbitra-public-alerts',
                      networkTimeoutSeconds: 3,
                      expiration: { maxEntries: 30, maxAgeSeconds: 3600 }
                    }
                  },
                  {
                    urlPattern: /^\/api\/v1\/(regions|preparedness|shelters)/i,
                    method: 'GET' as const,
                    handler: 'StaleWhileRevalidate' as const,
                    options: {
                      cacheName: 'orbitra-public-reference',
                      expiration: { maxEntries: 50, maxAgeSeconds: 86400 }
                    }
                  }
                ]
              : [])
          ]
        }
      })
    ],
    server: {
      port: opts.port,
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true
        }
      }
    }
  });
}
