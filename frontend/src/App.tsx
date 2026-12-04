import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  HealthResponseSchema,
  PERMISSION_CODES,
  type HealthResponse,
  type RegionSummary
} from '@orbitra/shared';
import { AuthProvider, useAuth } from './auth/AuthContext.js';
import { AlertBanner } from './components/AlertBanner.js';
import { AuthPanel } from './components/AuthPanel.js';
import { Button } from './components/Button.js';
import { DistressReportPanel } from './components/DistressReportPanel.js';
import { FamilyCardPanel } from './components/FamilyCardPanel.js';
import { GuestTrackerPanel } from './components/GuestTrackerPanel.js';
import { LanguageSwitcher } from './components/LanguageSwitcher.js';
import { OfflineHonestyBanner } from './components/OfflineHonestyBanner.js';
import { PreparednessPanel } from './components/PreparednessPanel.js';
import { PublicAlertsPanel } from './components/PublicAlertsPanel.js';
import { RegionsPanel } from './components/RegionsPanel.js';
import { SheltersPanel } from './components/SheltersPanel.js';
import { StatusBadge } from './components/StatusBadge.js';
import { VolunteerOnboardingPanel } from './components/VolunteerOnboardingPanel.js';
import { useI18n } from './i18n/I18nProvider.js';
import { checkStoragePersistenceAndQuota, useHybridSyncScheduler } from './offline/syncEngine.js';

const LazyCoordinatorAlertsPanel = React.lazy(
  () => import('./components/CoordinatorAlertsPanel.js')
);
const LazyCoordinatorConsolePanel = React.lazy(
  () => import('./components/CoordinatorConsolePanel.js')
);
const LazyCoordinatorOpsPanel = React.lazy(
  () => import('./components/CoordinatorOpsPanel.js')
);
const LazyResponderTasksPanel = React.lazy(
  () => import('./components/ResponderTasksPanel.js')
);
const LazyNotificationsPanel = React.lazy(
  () => import('./components/NotificationsPanel.js')
);
const LazyAnalyticsOverviewPanel = React.lazy(
  () => import('./components/AnalyticsOverviewPanel.js')
);
const LazyAdminGovernancePanel = React.lazy(
  () => import('./components/AdminGovernancePanel.js')
);

type PageRoute =
  | '/'
  | '/report'
  | '/track'
  | '/alerts'
  | '/preparedness'
  | '/shelters'
  | '/family-card'
  | '/volunteer-login'
  | '/admin-login'
  | '/staff'
  | '/coordinator'
  | '/coord-alerts'
  | '/ops'
  | '/responder'
  | '/notifications'
  | '/analytics'
  | '/admin';

const VALID_ROUTES = new Set<PageRoute>([
  '/',
  '/report',
  '/track',
  '/alerts',
  '/preparedness',
  '/shelters',
  '/family-card',
  '/volunteer-login',
  '/admin-login',
  '/staff',
  '/coordinator',
  '/coord-alerts',
  '/ops',
  '/responder',
  '/notifications',
  '/analytics',
  '/admin'
]);

function parseHashRoute(hash: string): PageRoute {
  const cleaned = hash.replace(/^#/, '') || '/';
  const normalized = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return VALID_ROUTES.has(normalized as PageRoute) ? (normalized as PageRoute) : '/';
}

function useHashRoute(): [PageRoute, (route: PageRoute) => void] {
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

function AppShell() {
  const { t, locale } = useI18n();
  const { session, logout } = useAuth();
  const [route, navigate] = useHashRoute();
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [regions, setRegions] = useState<RegionSummary[]>([]);
  const [selectedRegionId, setSelectedRegionId] = useState('');
  const [queuedOutboxCount, setQueuedOutboxCount] = useState(0);
  const [responderOutboxCount, setResponderOutboxCount] = useState(0);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [syncEpoch, setSyncEpoch] = useState(0);
  const [activeGuestCreds, setActiveGuestCreds] = useState<{
    referenceCode: string;
    trackingSecret: string;
  } | null>(null);

  useEffect(() => {
    void checkStoragePersistenceAndQuota().then((report) => {
      if (report.warning) {
        setStorageWarning(report.warning);
      }
    });
  }, []);

  const totalQueuedCount = queuedOutboxCount + responderOutboxCount;
  const triggerQueuedSync = useCallback(() => {
    setSyncEpoch((prev) => prev + 1);
  }, []);
  const { syncingNow, triggerSyncNow } = useHybridSyncScheduler({
    isOnline,
    hasQueuedItems: totalQueuedCount > 0,
    onTriggerSync: triggerQueuedSync
  });

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const checkReadiness = useCallback(async () => {
    setLoadingHealth(true);
    setHealthError(null);
    try {
      const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
      const resp = await fetch(`${apiBase}/health/ready`, { cache: 'no-store' });
      const data: unknown = await resp.json();
      const parsed = HealthResponseSchema.safeParse(data);
      if (!parsed.success) {
        setHealth(null);
        setHealthError('Unexpected readiness payload.');
      } else {
        setHealth(parsed.data);
      }
    } catch {
      setHealth(null);
      setHealthError('Backend API unreachable from current shell.');
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void checkReadiness();
  }, [checkReadiness]);

  useEffect(() => {
    if (regions.length > 0) return;
    let cancelled = false;
    const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
    void fetch(`${apiBase}/regions`)
      .then((res) => (res.ok ? (res.json() as Promise<{ items?: RegionSummary[] }>) : null))
      .then((data) => {
        if (cancelled || !data?.items || data.items.length === 0) return;
        setRegions(data.items);
        setSelectedRegionId((prev) => prev || data.items![0]!.id);
      })
      .catch(() => {
        // RegionsPanel surfaces offline/network errors when mounted.
      });
    return () => {
      cancelled = true;
    };
  }, [regions.length]);

  const perms = session?.permissions ?? [];
  const canCoordIncidents =
    perms.includes(PERMISSION_CODES.INCIDENTS_MANAGE_REGION) ||
    perms.includes(PERMISSION_CODES.DISTRESS_READ_REGION);
  const canCoordAlerts =
    perms.includes(PERMISSION_CODES.ALERTS_AUTHOR) ||
    perms.includes(PERMISSION_CODES.ALERTS_REVIEW) ||
    perms.includes(PERMISSION_CODES.ALERTS_AUTHORIZE_PUBLISH);
  const canCoordOps =
    perms.includes(PERMISSION_CODES.RESOURCES_MANAGE_REGION) ||
    perms.includes(PERMISSION_CODES.INVENTORY_MOVE_REGION) ||
    perms.includes(PERMISSION_CODES.ASSIGNMENTS_DISPATCH);
  const canResponder =
    perms.includes(PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED) ||
    perms.includes(PERMISSION_CODES.VOLUNTEERS_EXECUTE_TASK);
  const canNotifications = perms.includes(PERMISSION_CODES.NOTIFICATIONS_READ_OWN);
  const canAnalytics =
    perms.includes(PERMISSION_CODES.ANALYTICS_READ_REGION) ||
    perms.includes(PERMISSION_CODES.ANALYTICS_READ_PLATFORM);
  const canAdmin =
    perms.includes(PERMISSION_CODES.ADMIN_USERS_MANAGE) ||
    perms.includes(PERMISSION_CODES.ADMIN_AUDIT_READ) ||
    perms.includes(PERMISSION_CODES.ADMIN_SYSTEM_MANAGE);

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName =
    selectedRegion?.nameTranslations[locale] ?? selectedRegion?.nameEn ?? 'Select Region';

  const sidebarLinkClass = (target: PageRoute, accent: 'default' | 'danger' | 'indigo' = 'default') => {
    const active = route === target || (target === '/volunteer-login' && route === '/staff');
    if (active) {
      if (accent === 'danger') {
        return 'flex w-full items-center gap-2.5 rounded-lg border border-rose-500/40 bg-rose-600/20 px-3 py-2.5 text-sm font-semibold text-rose-200';
      }
      return 'flex w-full items-center gap-2.5 rounded-lg border border-blue-500/40 bg-blue-600/20 px-3 py-2.5 text-sm font-semibold text-blue-200';
    }
    if (accent === 'danger') {
      return 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-rose-300 hover:bg-rose-950/50 hover:text-rose-100';
    }
    return 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800/80 hover:text-white';
  };

  const pageMeta: Record<PageRoute, { title: string; subtitle: string }> = {
    '/': {
      title: 'Emergency Command & Citizen Hub',
      subtitle: t('app.tagline')
    },
    '/report': {
      title: t('nav.tabReportHelp'),
      subtitle: 'Structured offline-capable emergency distress submission'
    },
    '/track': {
      title: t('nav.tabTrackRequest'),
      subtitle: 'Secure reference lookup & non-destructive relative updates'
    },
    '/alerts': {
      title: t('alerts.heading'),
      subtitle: 'Verified official regional advisories and live updates'
    },
    '/preparedness': {
      title: t('nav.tabPreparedness'),
      subtitle: 'Offline-cached action checklists & official helplines'
    },
    '/shelters': {
      title: t('nav.tabShelters'),
      subtitle: 'Regional shelter directory with freshness verification'
    },
    '/family-card': {
      title: t('nav.tabFamilyCard'),
      subtitle: 'Device-only emergency profile (never uploaded to servers)'
    },
    '/volunteer-login': {
      title: 'Volunteer & Field Responder Portal',
      subtitle: 'Dedicated sign-in for volunteers & responders plus volunteer registration'
    },
    '/staff': {
      title: 'Volunteer & Field Responder Portal',
      subtitle: 'Dedicated sign-in for volunteers & responders plus volunteer registration'
    },
    '/admin-login': {
      title: 'Coordinator & Administrator Portal',
      subtitle: 'Dedicated governance & regional operations sign-in'
    },
    '/coordinator': {
      title: 'Coordinator Incidents',
      subtitle: 'Distress triage, incident clustering & priority review'
    },
    '/coord-alerts': {
      title: 'Coordinator Alerts',
      subtitle: 'Two-person alert authoring, review, translation & publishing'
    },
    '/ops': {
      title: 'Operations & Dispatch',
      subtitle: 'Resources, consumable inventory & responder assignments'
    },
    '/responder': {
      title: 'Field Responder Tasks',
      subtitle: 'Active assigned field operations & offline sync status'
    },
    '/notifications': {
      title: 'Notifications',
      subtitle: 'In-app operational notifications & delivery log'
    },
    '/analytics': {
      title: 'Analytics Overview',
      subtitle: 'PII-free regional & platform metrics'
    },
    '/admin': {
      title: 'Admin Governance',
      subtitle: 'User provisioning, audit logs, DLQ & system guardrails'
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#0B1120] text-slate-900 lg:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-blue-700 focus:px-4 focus:py-2 focus:text-white"
      >
        {t('nav.skipToMain')}
      </a>

      {/* Left Fixed Command Sidebar */}
      <aside className="flex w-full flex-col justify-between border-b border-slate-800 bg-[#0B1120] text-slate-200 lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div>
          {/* Brand */}
          <div className="border-b border-slate-800 px-4 py-4">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex w-full items-center gap-3 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-lg font-extrabold text-white shadow-md">
                O
              </span>
              <div>
                <h1 className="text-base font-bold tracking-tight text-white">{t('app.name')}</h1>
                <p className="text-[11px] text-slate-400">{t('app.tagline')}</p>
              </div>
            </button>
          </div>

          {/* Primary Navigation */}
          <nav aria-label="Citizen Shell Navigation" className="space-y-5 px-3 py-4">
            <div>
              <p className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Citizen Portal
              </p>
              <div className="space-y-1">
                <a
                  href="#/"
                  aria-current={route === '/' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/');
                  }}
                  className={sidebarLinkClass('/')}
                >
                  Home Overview
                </a>
                <a
                  href="#/report"
                  aria-current={route === '/report' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/report');
                  }}
                  className={sidebarLinkClass('/report', 'danger')}
                >
                  {t('nav.tabReportHelp')}
                </a>
                <a
                  href="#/track"
                  aria-current={route === '/track' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/track');
                  }}
                  className={sidebarLinkClass('/track')}
                >
                  {t('nav.tabTrackRequest')}
                </a>
                <a
                  href="#/alerts"
                  aria-current={route === '/alerts' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/alerts');
                  }}
                  className={sidebarLinkClass('/alerts')}
                >
                  {t('alerts.heading')}
                </a>
                <a
                  href="#/preparedness"
                  aria-current={route === '/preparedness' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/preparedness');
                  }}
                  className={sidebarLinkClass('/preparedness')}
                >
                  {t('nav.tabPreparedness')}
                </a>
                <a
                  href="#/shelters"
                  aria-current={route === '/shelters' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/shelters');
                  }}
                  className={sidebarLinkClass('/shelters')}
                >
                  {t('nav.tabShelters')}
                </a>
                <a
                  href="#/family-card"
                  aria-current={route === '/family-card' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/family-card');
                  }}
                  className={sidebarLinkClass('/family-card')}
                >
                  {t('nav.tabFamilyCard')}
                </a>
              </div>
            </div>

            {/* Separate Login Portals */}
            <div>
              <p className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Role Login Portals
              </p>
              <div className="space-y-1">
                <a
                  href="#/volunteer-login"
                  aria-current={
                    route === '/volunteer-login' || route === '/staff' ? 'page' : undefined
                  }
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/volunteer-login');
                  }}
                  className={sidebarLinkClass('/volunteer-login')}
                >
                  Volunteer &amp; Responder
                </a>
                <a
                  href="#/admin-login"
                  aria-current={route === '/admin-login' ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate('/admin-login');
                  }}
                  className={sidebarLinkClass('/admin-login')}
                >
                  Admin &amp; Coordinator
                </a>
              </div>
            </div>

            {/* Authenticated Role Workspace */}
            {session && (
              <div>
                <p className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Operations Workspace
                </p>
                <div className="space-y-1">
                  {canCoordIncidents && (
                    <a
                      href="#/coordinator"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/coordinator');
                      }}
                      className={sidebarLinkClass('/coordinator')}
                    >
                      Coordinator Incidents
                    </a>
                  )}
                  {canCoordAlerts && (
                    <a
                      href="#/coord-alerts"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/coord-alerts');
                      }}
                      className={sidebarLinkClass('/coord-alerts')}
                    >
                      Coordinator Alerts
                    </a>
                  )}
                  {canCoordOps && (
                    <a
                      href="#/ops"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/ops');
                      }}
                      className={sidebarLinkClass('/ops')}
                    >
                      Ops &amp; Dispatch
                    </a>
                  )}
                  {canResponder && (
                    <a
                      href="#/responder"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/responder');
                      }}
                      className={sidebarLinkClass('/responder')}
                    >
                      Field Tasks
                    </a>
                  )}
                  {canNotifications && (
                    <a
                      href="#/notifications"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/notifications');
                      }}
                      className={sidebarLinkClass('/notifications')}
                    >
                      Notifications
                    </a>
                  )}
                  {canAnalytics && (
                    <a
                      href="#/analytics"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/analytics');
                      }}
                      className={sidebarLinkClass('/analytics')}
                    >
                      Analytics
                    </a>
                  )}
                  {canAdmin && (
                    <a
                      href="#/admin"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('/admin');
                      }}
                      className={sidebarLinkClass('/admin')}
                    >
                      Admin Governance
                    </a>
                  )}
                </div>
              </div>
            )}
          </nav>
        </div>

        {/* Bottom Sidebar Session & Privacy Bar */}
        <div className="border-t border-slate-800 bg-slate-950/80 p-3">
          {session ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">{session.fullName}</p>
                <p className="truncate text-[10px] font-medium text-emerald-400">{session.role}</p>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Log Out
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-200">Citizen / Guest Mode</p>
                <p className="text-[10px] text-emerald-400">PRIVACY MINIMIZED</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/volunteer-login')}
                className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Portal Login
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Right Full-Width Content Column */}
      <div className="flex min-w-0 flex-1 flex-col bg-slate-100">
        {/* Top Command Header Bar */}
        <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#0B1120] px-4 py-3 text-white shadow-sm sm:px-6">
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold tracking-tight text-white sm:text-lg">
                {pageMeta[route].title}
              </h2>
              <p className="text-xs text-slate-400">{pageMeta[route].subtitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  isOnline
                    ? 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700'
                    : 'bg-amber-950 text-amber-300 ring-1 ring-amber-700'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`}
                />
                {isOnline ? 'Online' : 'Offline Mode'}
              </span>
              {selectedRegionId && (
                <span className="hidden rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 md:inline-flex">
                  {selectedRegionName}
                </span>
              )}
              <LanguageSwitcher />
            </div>
          </div>
        </header>

        {/* Full-Width Workspace */}
        <main id="main-content" className="w-full flex-1 space-y-5 px-4 py-5 sm:px-6 lg:px-8">
          <OfflineHonestyBanner
            isOnline={isOnline}
            hasLocalUnsyncedItems={!isOnline || totalQueuedCount > 0}
            queuedCount={totalQueuedCount}
            storageWarning={storageWarning}
            syncingNow={syncingNow}
            onSyncNow={() => void triggerSyncNow()}
          />

          {route !== '/' && (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                ← Back to Home Dashboard
              </button>
              <span className="text-xs font-medium text-slate-500">
                Active Region: <strong className="text-slate-800">{selectedRegionName}</strong>
              </span>
            </div>
          )}

          {/* HOME OVERVIEW DASHBOARD */}
          {route === '/' && (
            <div className="space-y-5">
              {/* Top Hero + Region Selector (Full Width 12-Col Grid) */}
              <section className="grid gap-5 xl:grid-cols-12">
                <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0B1120] via-slate-900 to-blue-950 p-6 text-white shadow-md xl:col-span-8">
                  <div>
                    <span className="inline-flex items-center rounded-full bg-blue-500/20 px-3 py-1 text-xs font-semibold text-blue-200 ring-1 ring-blue-400/30">
                      Emergency Response &amp; Action Mobilization
                    </span>
                    <h3 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
                      {t('app.tagline')}
                    </h3>
                    <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
                      Submit offline-capable distress requests, track response updates with your
                      reference key, monitor verified regional alerts, locate relief shelters, or
                      sign in through your dedicated Volunteer or Administrator portal.
                    </p>
                  </div>

                  <div className="mt-6 flex flex-wrap gap-3">
                    <Button
                      type="button"
                      onClick={() => navigate('/report')}
                      className="border-rose-700 bg-rose-600 text-white hover:bg-rose-700"
                    >
                      {t('nav.tabReportHelp')}
                    </Button>
                    <Button
                      type="button"
                      variant="darkSecondary"
                      onClick={() => navigate('/track')}
                    >
                      {t('nav.tabTrackRequest')}
                    </Button>
                    <Button
                      type="button"
                      variant="darkSecondary"
                      onClick={() => navigate('/alerts')}
                    >
                      {t('alerts.heading')}
                    </Button>
                  </div>
                </div>

                <div className="xl:col-span-4">
                  <RegionsPanel
                    selectedRegionId={selectedRegionId}
                    onSelectRegion={setSelectedRegionId}
                    onRegionsLoaded={setRegions}
                  />
                </div>
              </section>

              {/* Separate Role Access Portals (User / Volunteer / Admin) */}
              <section aria-label="Role Access Portals">
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-600">
                  Dedicated Access Portals
                </h3>
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="flex flex-col justify-between rounded-xl border border-rose-200 bg-white p-5 shadow-sm">
                    <div>
                      <span className="inline-block rounded-md bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                        Citizen / Guest
                      </span>
                      <h4 className="mt-3 text-base font-bold text-slate-900">
                        Emergency Help &amp; Tracking
                      </h4>
                      <p className="mt-1 text-sm text-slate-600">
                        No account required. Submit distress reports offline or track status with
                        your reference code.
                      </p>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button type="button" onClick={() => navigate('/report')}>
                        Request Help
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => navigate('/track')}
                      >
                        Track Request
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
                    <div>
                      <span className="inline-block rounded-md bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800">
                        Volunteer &amp; Responder
                      </span>
                      <h4 className="mt-3 text-base font-bold text-slate-900">
                        Volunteer &amp; Field Responder Login
                      </h4>
                      <p className="mt-1 text-sm text-slate-600">
                        Sign in to access assigned field tasks and shelter updates, or apply as a new
                        volunteer.
                      </p>
                    </div>
                    <div className="mt-4">
                      <Button type="button" onClick={() => navigate('/volunteer-login')}>
                        Open Volunteer Portal →
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-indigo-200 bg-white p-5 shadow-sm">
                    <div>
                      <span className="inline-block rounded-md bg-indigo-100 px-2.5 py-0.5 text-xs font-bold text-indigo-800">
                        Coordinator &amp; Admin
                      </span>
                      <h4 className="mt-3 text-base font-bold text-slate-900">
                        Admin &amp; Coordinator Login
                      </h4>
                      <p className="mt-1 text-sm text-slate-600">
                        Sign in for incident triage, two-person alerts, dispatch, analytics, and
                        governance controls.
                      </p>
                    </div>
                    <div className="mt-4">
                      <Button type="button" onClick={() => navigate('/admin-login')}>
                        Open Admin Portal →
                      </Button>
                    </div>
                  </div>
                </div>
              </section>

              {/* Full-Width Citizen Services Grid */}
              <section aria-label="Citizen Services Directory">
                <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-600">
                  Citizen &amp; Preparedness Modules
                </h3>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {[
                    {
                      route: '/report' as PageRoute,
                      title: t('nav.tabReportHelp'),
                      desc: 'Submit structured emergency distress requests with offline IndexedDB queuing.',
                      badge: 'Offline Queue'
                    },
                    {
                      route: '/track' as PageRoute,
                      title: t('nav.tabTrackRequest'),
                      desc: 'Look up status with your reference code & secret or post relative updates.',
                      badge: 'Guest Token'
                    },
                    {
                      route: '/alerts' as PageRoute,
                      title: t('alerts.heading'),
                      desc: 'Live region-scoped emergency alerts with two-person official verification.',
                      badge: 'Live Feed'
                    },
                    {
                      route: '/preparedness' as PageRoute,
                      title: t('nav.tabPreparedness'),
                      desc: 'Hazard checklists, emergency helplines, and cached offline instructions.',
                      badge: 'Offline Ready'
                    },
                    {
                      route: '/shelters' as PageRoute,
                      title: t('nav.tabShelters'),
                      desc: 'Operational relief shelters with verification timestamps & capacity.',
                      badge: 'Directory'
                    },
                    {
                      route: '/family-card' as PageRoute,
                      title: t('nav.tabFamilyCard'),
                      desc: 'Private device-only household card stored locally with one-tap deletion.',
                      badge: 'Device Only'
                    }
                  ].map((card) => (
                    <button
                      key={card.route}
                      type="button"
                      onClick={() => navigate(card.route)}
                      className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-blue-500 hover:shadow-md"
                    >
                      <div>
                        <span className="inline-block rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-700">
                          {card.badge}
                        </span>
                        <h4 className="mt-3 text-base font-bold text-slate-900 group-hover:text-blue-700">
                          {card.title}
                        </h4>
                        <p className="mt-1.5 text-sm text-slate-600">{card.desc}</p>
                      </div>
                      <span className="mt-4 text-xs font-semibold text-blue-700">
                        Open page →
                      </span>
                    </button>
                  ))}
                </div>
              </section>

              {/* Full-Width System Readiness & Safety Indicators */}
              <div className="grid gap-5 xl:grid-cols-2">
                <section
                  aria-labelledby="health-heading"
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="health-heading" className="text-base font-bold text-slate-900">
                      {t('health.heading')}
                    </h2>
                    <Button onClick={() => void checkReadiness()} disabled={loadingHealth}>
                      {t('health.checkAction')}
                    </Button>
                  </div>

                  {health ? (
                    <dl className="mt-4 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-lg border border-slate-200 p-3">
                        <dt className="text-xs font-semibold text-slate-600">
                          {t('health.database')}
                        </dt>
                        <dd className="mt-1">
                          <StatusBadge
                            variant={health.checks.database}
                            label={health.checks.database}
                          />
                        </dd>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3">
                        <dt className="text-xs font-semibold text-slate-600">
                          {t('health.postgis')}
                        </dt>
                        <dd className="mt-1">
                          <StatusBadge
                            variant={health.checks.postgis}
                            label={health.checks.postgis}
                          />
                        </dd>
                      </div>
                      <div className="rounded-lg border border-slate-200 p-3">
                        <dt className="text-xs font-semibold text-slate-600">
                          {t('health.worker')}
                        </dt>
                        <dd className="mt-1">
                          <StatusBadge
                            variant={health.checks.worker}
                            label={health.checks.worker}
                          />
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <div className="mt-4">
                      <AlertBanner
                        tone="warning"
                        title={t('health.heading')}
                        description={healthError ?? '...'}
                      />
                    </div>
                  )}
                </section>

                <section
                  aria-label="Design System Badges"
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <h2 className="text-base font-bold text-slate-900">
                    Design System &amp; Safety Indicators
                  </h2>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
                    <StatusBadge variant="OFFICIAL_ORIGINAL" label={t('tier.official')} />
                    <StatusBadge
                      variant="REVIEWED_SIMPLIFIED"
                      label={t('tier.reviewedSimplified')}
                    />
                    <StatusBadge variant="TRANSLATED" label={t('tier.translated')} />
                    <StatusBadge variant="SERVER_CONFIRMED" label={t('status.serverConfirmed')} />
                  </div>
                  <div className="mt-4">
                    <AlertBanner
                      tone="info"
                      title="AI & Privacy Guardrail"
                      description={`${t('tier.aiDisabledNote')} • ${t('privacy.notice')}`}
                    />
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* DEDICATED CITIZEN PAGES */}
          {route === '/report' && (
            <div className="space-y-5">
              <RegionsPanel
                selectedRegionId={selectedRegionId}
                onSelectRegion={setSelectedRegionId}
                onRegionsLoaded={setRegions}
              />
              <DistressReportPanel
                selectedRegionId={selectedRegionId}
                isOnline={isOnline}
                syncEpoch={syncEpoch}
                onQueuedCountChange={setQueuedOutboxCount}
                onUseTrackingCredentials={(creds) => {
                  setActiveGuestCreds(creds);
                  navigate('/track');
                }}
              />
            </div>
          )}

          {route === '/track' && (
            <GuestTrackerPanel isOnline={isOnline} initialCredentials={activeGuestCreds} />
          )}

          {route === '/alerts' && (
            <div className="space-y-5">
              <RegionsPanel
                selectedRegionId={selectedRegionId}
                onSelectRegion={setSelectedRegionId}
                onRegionsLoaded={setRegions}
              />
              <PublicAlertsPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
            </div>
          )}

          {route === '/preparedness' && (
            <div className="space-y-5">
              <RegionsPanel
                selectedRegionId={selectedRegionId}
                onSelectRegion={setSelectedRegionId}
                onRegionsLoaded={setRegions}
              />
              <PreparednessPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
            </div>
          )}

          {route === '/shelters' && (
            <div className="space-y-5">
              <RegionsPanel
                selectedRegionId={selectedRegionId}
                onSelectRegion={setSelectedRegionId}
                onRegionsLoaded={setRegions}
              />
              <SheltersPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
            </div>
          )}

          {route === '/family-card' && <FamilyCardPanel />}

          {/* VOLUNTEER & RESPONDER PORTAL */}
          {(route === '/volunteer-login' || route === '/staff') && (
            <div className="space-y-5">
              <AuthPanel
                heading="Volunteer & Field Responder Sign In"
                subtitle="Sign in with your verified volunteer or field responder credentials, or submit a new volunteer application below."
              />
              {session && canResponder && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
                  <p className="text-sm font-semibold text-blue-950">
                    Your account has active Field Operations permissions.
                  </p>
                  <Button type="button" onClick={() => navigate('/responder')}>
                    Go to Field Tasks →
                  </Button>
                </div>
              )}
              <VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />
            </div>
          )}

          {/* ADMIN & COORDINATOR PORTAL */}
          {route === '/admin-login' && (
            <div className="space-y-5">
              <AuthPanel
                heading="Coordinator & Administrator Sign In"
                subtitle="Dedicated access for Regional Coordinators and Platform Administrators."
              />
              {session && (
                <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h3 className="text-base font-bold text-slate-900">
                    Authorized Governance &amp; Command Modules
                  </h3>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {canCoordIncidents && (
                      <Button type="button" onClick={() => navigate('/coordinator')}>
                        Coordinator Incidents
                      </Button>
                    )}
                    {canCoordAlerts && (
                      <Button type="button" onClick={() => navigate('/coord-alerts')}>
                        Coordinator Alerts
                      </Button>
                    )}
                    {canCoordOps && (
                      <Button type="button" onClick={() => navigate('/ops')}>
                        Ops &amp; Dispatch
                      </Button>
                    )}
                    {canAnalytics && (
                      <Button type="button" onClick={() => navigate('/analytics')}>
                        Analytics Overview
                      </Button>
                    )}
                    {canAdmin && (
                      <Button type="button" onClick={() => navigate('/admin')}>
                        Admin Governance
                      </Button>
                    )}
                    {canNotifications && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => navigate('/notifications')}
                      >
                        Notifications
                      </Button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* ROLE-SCOPED OPERATIONAL PAGES */}
          <Suspense
            fallback={
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
                Loading workspace module...
              </div>
            }
          >
            {route === '/coordinator' && (
              <LazyCoordinatorConsolePanel selectedRegionId={selectedRegionId} />
            )}
            {route === '/coord-alerts' && (
              <LazyCoordinatorAlertsPanel selectedRegionId={selectedRegionId} />
            )}
            {route === '/ops' && <LazyCoordinatorOpsPanel selectedRegionId={selectedRegionId} />}
            {route === '/responder' && (
              <LazyResponderTasksPanel
                isOnline={isOnline}
                syncEpoch={syncEpoch}
                onResponderOutboxCountChange={setResponderOutboxCount}
              />
            )}
            {route === '/notifications' && <LazyNotificationsPanel />}
            {route === '/analytics' && <LazyAnalyticsOverviewPanel />}
            {route === '/admin' && <LazyAdminGovernancePanel selectedRegionId={selectedRegionId} />}
          </Suspense>
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex w-full flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
            <span>
              {t('app.name')} — {t('app.tagline')}
            </span>
            <span>Deterministic Mode (AI Disabled) • SMS Deferred • Privacy Minimized</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
export default App;
