import { useCallback, useEffect, useState } from 'react';
import type { PrimaryRole } from '@orbitra/shared';

export type PageRoute =
  | '/'
  | '/citizen-home'
  | '/quick-emergency'
  | '/citizen-login'
  | '/citizen-register'
  | '/citizen-recovery'
  | '/account'
  | '/account/profile'
  | '/account/locations'
  | '/account/history'
  | '/portals'
  | '/report'
  | '/track'
  | '/alerts'
  | '/preparedness'
  | '/shelters'
  | '/family-card'
  | '/volunteer-login'
  | '/volunteer'
  | '/volunteer/profile'
  | '/volunteer/tasks'
  | '/volunteer/notifications'
  | '/coordinator-login'
  | '/coordinator'
  | '/coordinator/map'
  | '/coordinator/alerts'
  | '/coordinator/incidents'
  | '/coordinator/ops'
  | '/coordinator/analytics'
  | '/coordinator/notifications'
  | '/responder-login'
  | '/responder'
  | '/responder/map'
  | '/responder/notifications'
  | '/admin-login'
  | '/admin'
  | '/admin/users'
  | '/admin/roles'
  | '/admin/regions'
  | '/admin/audit'
  | '/admin/system'
  // Preserved legacy aliases for backward compatibility with existing tests & bookmarks
  | '/staff'
  | '/coord-alerts'
  | '/ops'
  | '/notifications'
  | '/analytics';

const VALID_ROUTES = new Set<PageRoute>([
  '/',
  '/citizen-home',
  '/quick-emergency',
  '/citizen-login',
  '/citizen-register',
  '/citizen-recovery',
  '/account',
  '/account/profile',
  '/account/locations',
  '/account/history',
  '/portals',
  '/report',
  '/track',
  '/alerts',
  '/preparedness',
  '/shelters',
  '/family-card',
  '/volunteer-login',
  '/volunteer',
  '/volunteer/profile',
  '/volunteer/tasks',
  '/volunteer/notifications',
  '/coordinator-login',
  '/coordinator',
  '/coordinator/map',
  '/coordinator/alerts',
  '/coordinator/incidents',
  '/coordinator/ops',
  '/coordinator/analytics',
  '/coordinator/notifications',
  '/responder-login',
  '/responder',
  '/responder/map',
  '/responder/notifications',
  '/admin-login',
  '/admin',
  '/admin/users',
  '/admin/roles',
  '/admin/regions',
  '/admin/audit',
  '/admin/system',
  '/staff',
  '/coord-alerts',
  '/ops',
  '/notifications',
  '/analytics'
]);

export type PortalKind =
  | 'CITIZEN'
  | 'VOLUNTEER'
  | 'COORDINATOR'
  | 'FIELD_RESPONDER'
  | 'ADMINISTRATOR';

export function getPortalForRoute(route: PageRoute): PortalKind {
  if (
    route === '/volunteer-login' ||
    route === '/staff' ||
    route === '/volunteer' ||
    route.startsWith('/volunteer/')
  ) {
    return 'VOLUNTEER';
  }
  if (
    route === '/coordinator-login' ||
    route === '/coordinator' ||
    route.startsWith('/coordinator/') ||
    route === '/coord-alerts' ||
    route === '/ops' ||
    route === '/analytics'
  ) {
    return 'COORDINATOR';
  }
  if (
    route === '/responder-login' ||
    route === '/responder' ||
    route.startsWith('/responder/')
  ) {
    return 'FIELD_RESPONDER';
  }
  if (route === '/admin-login' || route === '/admin' || route.startsWith('/admin/')) {
    return 'ADMINISTRATOR';
  }
  return 'CITIZEN';
}

export function getDefaultRouteForRole(role: PrimaryRole): PageRoute {
  switch (role) {
    case 'VOLUNTEER':
      return '/volunteer';
    case 'COORDINATOR':
      return '/coordinator';
    case 'FIELD_RESPONDER':
      return '/responder';
    case 'ADMINISTRATOR':
      return '/admin';
    case 'CITIZEN':
      return '/account';
    default:
      return '/';
  }
}

export function getLoginRouteForPortal(portal: PortalKind): PageRoute {
  switch (portal) {
    case 'VOLUNTEER':
      return '/volunteer-login';
    case 'COORDINATOR':
      return '/coordinator-login';
    case 'FIELD_RESPONDER':
      return '/responder-login';
    case 'ADMINISTRATOR':
      return '/admin-login';
    case 'CITIZEN':
      return '/citizen-login';
    default:
      return '/';
  }
}

export function parseHashRoute(hash: string): PageRoute {
  const cleaned = hash.replace(/^#/, '') || '/';
  const normalized = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return VALID_ROUTES.has(normalized as PageRoute) ? (normalized as PageRoute) : '/';
}

export function useHashRoute(): [PageRoute, (route: PageRoute) => void] {
  const [route, setRoute] = useState<PageRoute>(() =>
    typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : '/'
  );

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((nextRoute: PageRoute) => {
    if (typeof window !== 'undefined') {
      const targetHash = `#${nextRoute}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setRoute(nextRoute);
  }, []);

  return [route, navigate];
}
