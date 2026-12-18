import { routes, type VercelConfig } from '@vercel/config/v1';

const backendOrigin = process.env['ORBITRA_BACKEND_URL']?.trim().replace(/\/+$/, '');

export const config: VercelConfig = {
  rewrites: [
    ...(backendOrigin
      ? [routes.rewrite('/api/(.*)', `${backendOrigin}/api/$1`)]
      : []),
    routes.rewrite('/(.*)', '/index.html')
  ],
  headers: [
    routes.cacheControl('/sw.js', { noCache: true, mustRevalidate: true })
  ]
};
