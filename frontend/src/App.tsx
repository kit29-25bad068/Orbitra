import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  HealthResponseSchema,
  PERMISSION_CODES,
  type HealthResponse,
  type RegionSummary
} from '@orbitra/shared';
import { AuthProvider, useAuth } from './auth/AuthContext.js';
import {
  getDefaultRouteForRole,
  getPortalForRoute,
  useHashRoute
} from './app/routes.js';
import { AlertBanner } from './components/AlertBanner.js';
import { Button } from './components/Button.js';
import { DistressReportPanel } from './components/DistressReportPanel.js';
import { FamilyCardPanel } from './components/FamilyCardPanel.js';
import { GuestTrackerPanel } from './components/GuestTrackerPanel.js';
import { PreparednessPanel } from './components/PreparednessPanel.js';
import { PublicAlertsPanel } from './components/PublicAlertsPanel.js';
import { RegionsPanel } from './components/RegionsPanel.js';
import { VolunteerOnboardingPanel } from './components/VolunteerOnboardingPanel.js';
import { AdminAuditExplorerView, AdminOverviewView, AdminRolesGovernanceView } from './features/administrator/AdminPortalViews.js';
import { RoleLoginPage } from './features/auth/RoleLoginPage.js';
import {
  CitizenHomePage,
  CitizenSheltersView,
  PortalGatewayPage
} from './features/citizen/CitizenPortalViews.js';
import { QuickEmergencyPanel } from './features/citizen/QuickEmergencyPanel.js';
import {
  AccountRecoveryPage,
  CitizenLoginPage,
  CitizenRegistrationPage
} from './features/citizen/CitizenAuthAndRecoveryViews.js';
import { CitizenDashboard } from './features/citizen/CitizenAccountViews.js';
import {
  CoordinatorAnalyticsView,
  CoordinatorCommandOverview,
  CoordinatorOperationsMapView
} from './features/coordinator/CoordinatorPortalViews.js';
import { ResponderHomeView, ResponderMapView } from './features/responder/ResponderPortalViews.js';
import {
  VolunteerDashboardView,
  VolunteerProfileView,
  VolunteerTasksAndNotificationsView
} from './features/volunteer/VolunteerPortalViews.js';
import { useI18n } from './i18n/I18nProvider.js';
import { PortalLayout, type NavItem } from './layouts/PortalLayouts.js';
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
const LazyNotificationsPanel = React.lazy(
  () => import('./components/NotificationsPanel.js')
);
const LazyAdminGovernancePanel = React.lazy(
  () => import('./components/AdminGovernancePanel.js')
);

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
      if (report.warning) setStorageWarning(report.warning);
    });
  }, []);

  const totalQueuedCount = queuedOutboxCount + responderOutboxCount;
  const triggerQueuedSync = useCallback(() => setSyncEpoch((prev) => prev + 1), []);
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
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [regions.length]);

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName =
    selectedRegion?.nameTranslations[locale] ?? selectedRegion?.nameEn ?? 'Select Region';

  // Separate Staff Login Pages (4 distinct entry points using centralized AuthContext)
  if (route === '/volunteer-login' || route === '/staff') {
    return (
      <RoleLoginPage
        expectedRole="VOLUNTEER"
        portalTitle="Volunteer Portal Login"
        portalDescription="Sign in as a registered ORBITRA volunteer to check your verification status, manage availability, and access verified community tasks."
        accentClass="bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950"
        badgeLabel="Volunteer Portal"
        onNavigate={navigate}
        disableAutoRedirect={route === '/staff'}
        extraContent={<VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />}
      />
    );
  }
  if (route === '/coordinator-login') {
    return (
      <RoleLoginPage
        expectedRole="COORDINATOR"
        portalTitle="Coordinator Command Login"
        portalDescription="Sign in as a Regional Coordinator to manage alerts (two-person DEC-06 approval), distress triage, incidents, resources, and assignments."
        accentClass="bg-gradient-to-br from-blue-950 via-slate-900 to-slate-950"
        badgeLabel="Coordinator Dashboard"
        onNavigate={navigate}
      />
    );
  }
  if (route === '/responder-login') {
    return (
      <RoleLoginPage
        expectedRole="FIELD_RESPONDER"
        portalTitle="Field Responder Login"
        portalDescription="Mobile-first access for deployed Field Responders to accept assignments, submit offline progress notes, and complete household outcomes."
        accentClass="bg-gradient-to-br from-amber-950 via-slate-900 to-slate-950"
        badgeLabel="Field Responder Interface"
        onNavigate={navigate}
      />
    );
  }
  if (route === '/admin-login') {
    return (
      <RoleLoginPage
        expectedRole="ADMINISTRATOR"
        portalTitle="Administrator Governance Login"
        portalDescription="Restricted platform governance access for user provisioning, 5-role/36-permission oversight, immutable audit logs, DLQ, and simulation purge."
        accentClass="bg-gradient-to-br from-indigo-950 via-slate-900 to-slate-950"
        badgeLabel="Administrator Dashboard"
        onNavigate={navigate}
      />
    );
  }

  const portal = getPortalForRoute(route);
  const perms = session?.permissions ?? [];

  // Role-specific Portal Navigation & Layout Configuration
  const portalConfigs: Record<
    typeof portal,
    {
      label: string;
      accentBg: string;
      nav: NavItem[];
      secondaryTitle: string;
      secondaryNav: NavItem[];
      mobileBottomBar?: boolean;
    }
  > = {
    CITIZEN: {
      label: 'Citizen Portal',
      accentBg: 'bg-gradient-to-br from-blue-500 to-indigo-600',
      nav: [
        { route: '/', label: 'Home Overview' },
        { route: '/quick-emergency', label: 'Quick Emergency', accent: 'danger' },
        { route: '/report', label: t('nav.tabReportHelp') },
        { route: '/track', label: t('nav.tabTrackRequest') },
        { route: '/alerts', label: t('alerts.heading') },
        { route: '/preparedness', label: t('nav.tabPreparedness') },
        { route: '/shelters', label: t('nav.tabShelters') },
        { route: '/family-card', label: t('nav.tabFamilyCard') },
        {
          route: session?.role === 'CITIZEN' ? '/account' : '/citizen-login',
          label: session?.role === 'CITIZEN' ? 'My Account' : 'Citizen Account'
        }
      ],
      secondaryTitle: 'Portal Gateway',
      secondaryNav: [{ route: '/portals', label: 'Staff Portals' }]
    },
    VOLUNTEER: {
      label: 'Volunteer Portal',
      accentBg: 'bg-gradient-to-br from-emerald-500 to-teal-600',
      nav: [
        { route: '/volunteer', label: 'Volunteer Dashboard' },
        { route: '/volunteer/profile', label: 'Profile & Availability' },
        { route: '/volunteer/tasks', label: 'Verified Tasks' },
        { route: '/volunteer/notifications', label: 'Notifications' }
      ],
      secondaryTitle: 'Switch Portal',
      secondaryNav: [{ route: '/', label: 'Public Citizen Portal' }]
    },
    COORDINATOR: {
      label: 'Coordinator Command',
      accentBg: 'bg-gradient-to-br from-blue-600 to-cyan-600',
      nav: [
        { route: '/coordinator', label: 'Command Overview' },
        { route: '/coordinator/map', label: 'Operations Map' },
        { route: '/coordinator/incidents', label: 'Distress & Incidents' },
        { route: '/coordinator/alerts', label: 'Alerts & Verification' },
        { route: '/coordinator/ops', label: 'Ops & Dispatch' },
        { route: '/coordinator/analytics', label: 'Analytics' },
        { route: '/coordinator/notifications', label: 'Notifications' }
      ],
      secondaryTitle: 'Switch Portal',
      secondaryNav: [
        { route: '/', label: 'Public Citizen Portal' },
        { route: '/admin-login', label: 'Admin Login' }
      ]
    },
    FIELD_RESPONDER: {
      label: 'Field Responder',
      accentBg: 'bg-gradient-to-br from-amber-500 to-orange-600',
      nav: [
        { route: '/responder', label: 'Assigned Tasks' },
        { route: '/responder/map', label: 'Incident Map' },
        { route: '/responder/notifications', label: 'Notifications' }
      ],
      secondaryTitle: 'Switch Portal',
      secondaryNav: [{ route: '/', label: 'Public Citizen Portal' }],
      mobileBottomBar: true
    },
    ADMINISTRATOR: {
      label: 'Admin Governance',
      accentBg: 'bg-gradient-to-br from-indigo-500 to-violet-600',
      nav: [
        { route: '/admin', label: 'System Overview' },
        { route: '/admin/users', label: 'User Management' },
        { route: '/admin/roles', label: 'Roles & Permissions' },
        { route: '/admin/regions', label: 'Region Management' },
        { route: '/admin/audit', label: 'Audit Log Explorer' },
        { route: '/admin/system', label: 'DLQ & Simulation Purge' }
      ],
      secondaryTitle: 'Switch Portal',
      secondaryNav: [
        { route: '/', label: 'Public Citizen Portal' },
        { route: '/coordinator-login', label: 'Coordinator Login' }
      ]
    }
  };

  const activeCfg = portalConfigs[portal];
  const requiresAuth = portal !== 'CITIZEN';
  const showUnauthorizedNotice =
    requiresAuth &&
    session &&
    ((portal === 'VOLUNTEER' && session.role !== 'VOLUNTEER' && session.role !== 'COORDINATOR') ||
      (portal === 'FIELD_RESPONDER' &&
        session.role !== 'FIELD_RESPONDER' &&
        session.role !== 'VOLUNTEER') ||
      (portal === 'COORDINATOR' &&
        !perms.includes(PERMISSION_CODES.INCIDENTS_MANAGE_REGION) &&
        !perms.includes(PERMISSION_CODES.ALERTS_AUTHOR) &&
        !perms.includes(PERMISSION_CODES.DISTRESS_READ_REGION)) ||
      (portal === 'ADMINISTRATOR' &&
        !perms.includes(PERMISSION_CODES.ADMIN_USERS_MANAGE) &&
        !perms.includes(PERMISSION_CODES.ADMIN_AUDIT_READ) &&
        !perms.includes(PERMISSION_CODES.ADMIN_SYSTEM_MANAGE)));

  return (
    <PortalLayout
      portal={portal}
      portalLabel={activeCfg.label}
      portalAccentBg={activeCfg.accentBg}
      layoutMode={
        portal === 'COORDINATOR' || portal === 'ADMINISTRATOR'
          ? 'sidebar'
          : portal === 'FIELD_RESPONDER'
            ? 'mobile-first'
            : 'topbar'
      }
      navItems={activeCfg.nav}
      secondaryNavItems={activeCfg.secondaryNav}
      secondaryNavTitle={activeCfg.secondaryTitle}
      currentRoute={route}
      pageTitle={activeCfg.label}
      pageSubtitle={t('app.tagline')}
      isOnline={isOnline}
      totalQueuedCount={totalQueuedCount}
      storageWarning={storageWarning}
      syncingNow={syncingNow}
      onSyncNow={() => void triggerSyncNow()}
      selectedRegionName={selectedRegionName}
      session={session}
      onLogout={() => void logout().then(() => navigate('/'))}
      onNavigate={navigate}
      mobileBottomBar={activeCfg.mobileBottomBar}
    >
      {/* Protected Route Gate */}
      {requiresAuth && !session ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <AlertBanner
            tone="warning"
            title="Authentication Required"
            description={`You must sign in to access the ${activeCfg.label}. Permissions are verified by the backend.`}
          />
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              onClick={() =>
                navigate(
                  portal === 'VOLUNTEER'
                    ? '/volunteer-login'
                    : portal === 'COORDINATOR'
                      ? '/coordinator-login'
                      : portal === 'FIELD_RESPONDER'
                        ? '/responder-login'
                        : '/admin-login'
                )
              }
            >
              Go to {activeCfg.label} Login →
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigate('/')}>
              Return to Citizen Portal
            </Button>
          </div>
        </div>
      ) : showUnauthorizedNotice && session ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <AlertBanner
            tone="error"
            title="Access Denied for Current Role"
            description={`Your authenticated role (${session.role}) is not authorized for the ${activeCfg.label}.`}
          />
          <Button type="button" onClick={() => navigate(getDefaultRouteForRole(session.role))}>
            Go to Your {session.role} Workspace →
          </Button>
        </div>
      ) : (
        <Suspense
          fallback={
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
              Loading portal module...
            </div>
          }
        >
          {/* CITIZEN PORTAL ROUTES */}
          {(route === '/' || route === '/citizen-home') && (
            <CitizenHomePage
              selectedRegionId={selectedRegionId}
              onSelectRegion={setSelectedRegionId}
              onRegionsLoaded={setRegions}
              onNavigate={navigate}
              health={health}
              healthError={healthError}
              loadingHealth={loadingHealth}
              onCheckReadiness={() => void checkReadiness()}
            />
          )}
          {route === '/quick-emergency' && (
            <div className="space-y-5">
              <RegionsPanel
                selectedRegionId={selectedRegionId}
                onSelectRegion={setSelectedRegionId}
                onRegionsLoaded={setRegions}
              />
              <QuickEmergencyPanel
                selectedRegionId={selectedRegionId}
                isOnline={isOnline}
                syncEpoch={syncEpoch}
                session={session}
                onQueuedCountChange={setQueuedOutboxCount}
                onUseTrackingCredentials={(creds) => {
                  setActiveGuestCreds(creds);
                  navigate('/track');
                }}
                onOpenCitizenAuth={() => navigate('/citizen-login')}
              />
            </div>
          )}
          {route === '/citizen-login' && <CitizenLoginPage onNavigate={navigate} />}
          {route === '/citizen-register' && <CitizenRegistrationPage onNavigate={navigate} />}
          {route === '/citizen-recovery' && <AccountRecoveryPage onNavigate={navigate} />}
          {(route === '/account' ||
            route === '/account/profile' ||
            route === '/account/locations' ||
            route === '/account/history') && (
            <CitizenDashboard
              session={session}
              activeTab={
                route === '/account/locations'
                  ? 'locations'
                  : route === '/account/history'
                    ? 'history'
                    : 'profile'
              }
              onNavigate={navigate}
              onTrackReferenceCode={(referenceCode) => {
                setActiveGuestCreds((prev) =>
                  prev?.referenceCode === referenceCode
                    ? prev
                    : { referenceCode, trackingSecret: '' }
                );
                navigate('/track');
              }}
            />
          )}
          {route === '/portals' && <PortalGatewayPage onNavigate={navigate} />}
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
                session={session}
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
            <CitizenSheltersView
              selectedRegionId={selectedRegionId}
              isOnline={isOnline}
              onSelectRegion={setSelectedRegionId}
              onRegionsLoaded={setRegions}
            />
          )}
          {route === '/family-card' && <FamilyCardPanel />}

          {/* VOLUNTEER PORTAL ROUTES */}
          {route === '/volunteer' && (
            <VolunteerDashboardView selectedRegionId={selectedRegionId} onNavigate={navigate} />
          )}
          {route === '/volunteer/profile' && <VolunteerProfileView />}
          {route === '/volunteer/tasks' && (
            <VolunteerTasksAndNotificationsView
              mode="tasks"
              isOnline={isOnline}
              syncEpoch={syncEpoch}
              onResponderOutboxCountChange={setResponderOutboxCount}
            />
          )}
          {route === '/volunteer/notifications' && (
            <VolunteerTasksAndNotificationsView
              mode="notifications"
              isOnline={isOnline}
              syncEpoch={syncEpoch}
              onResponderOutboxCountChange={setResponderOutboxCount}
            />
          )}

          {/* COORDINATOR PORTAL ROUTES */}
          {route === '/coordinator' && (
            <div className="space-y-6">
              <CoordinatorCommandOverview
                selectedRegionId={selectedRegionId}
                onNavigate={navigate}
              />
              <LazyCoordinatorConsolePanel selectedRegionId={selectedRegionId} />
            </div>
          )}
          {route === '/coordinator/map' && (
            <CoordinatorOperationsMapView selectedRegionId={selectedRegionId} />
          )}
          {route === '/coordinator/incidents' && (
            <LazyCoordinatorConsolePanel selectedRegionId={selectedRegionId} />
          )}
          {(route === '/coordinator/alerts' || route === '/coord-alerts') && (
            <div className="space-y-6">
              <LazyCoordinatorAlertsPanel selectedRegionId={selectedRegionId} />
              <VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />
            </div>
          )}
          {(route === '/coordinator/ops' || route === '/ops') && (
            <LazyCoordinatorOpsPanel selectedRegionId={selectedRegionId} />
          )}
          {(route === '/coordinator/analytics' || route === '/analytics') && (
            <CoordinatorAnalyticsView />
          )}
          {(route === '/coordinator/notifications' || route === '/notifications') && (
            <LazyNotificationsPanel />
          )}

          {/* FIELD RESPONDER PORTAL ROUTES */}
          {route === '/responder' && (
            <ResponderHomeView
              isOnline={isOnline}
              syncEpoch={syncEpoch}
              onResponderOutboxCountChange={setResponderOutboxCount}
            />
          )}
          {route === '/responder/map' && <ResponderMapView isOnline={isOnline} />}
          {route === '/responder/notifications' && <LazyNotificationsPanel />}

          {/* ADMINISTRATOR PORTAL ROUTES */}
          {route === '/admin' && (
            <div className="space-y-6">
              <AdminOverviewView health={health} />
              <LazyAdminGovernancePanel selectedRegionId={selectedRegionId} />
            </div>
          )}
          {(route === '/admin/users' || route === '/admin/system') && (
            <LazyAdminGovernancePanel selectedRegionId={selectedRegionId} />
          )}
          {route === '/admin/roles' && <AdminRolesGovernanceView />}
          {route === '/admin/regions' && (
            <RegionsPanel
              selectedRegionId={selectedRegionId}
              onSelectRegion={setSelectedRegionId}
              onRegionsLoaded={setRegions}
            />
          )}
          {route === '/admin/audit' && <AdminAuditExplorerView />}
        </Suspense>
      )}
    </PortalLayout>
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
