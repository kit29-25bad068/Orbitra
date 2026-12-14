import { useEffect, useState } from 'react';
import { PERMISSION_CODES, type RegionSummary } from '@orbitra/shared';
import { RoleLoginPage, useAuth } from '@orbitra/authentication';
import { getPortalUrl } from '@orbitra/shared-config/portalUrls';
import {
  AlertBanner,
  Button,
  CoordinatorAlertsPanel,
  CoordinatorAnalyticsView,
  CoordinatorCommandOverview,
  CoordinatorConsolePanel,
  CoordinatorOperationsMapView,
  CoordinatorOpsPanel,
  NotificationsPanel,
  PortalLayout,
  RegionsPanel,
  VolunteerOnboardingPanel,
  useHashRoute,
  useI18n,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const COORDINATOR_ROUTES: ReadonlySet<PageRoute> = new Set([
  '/coordinator',
  '/coordinator/map',
  '/coordinator/incidents',
  '/coordinator/alerts',
  '/coordinator/ops',
  '/coordinator/analytics',
  '/coordinator/notifications',
  '/coordinator-login'
]);

export function App() {
  const { locale } = useI18n();
  const { session, loading, logout } = useAuth();
  const [rawRoute, navigate] = useHashRoute();
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [selectedRegionId, setSelectedRegionId] = useState<string>('');
  const [regions, setRegions] = useState<RegionSummary[]>([]);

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

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName = selectedRegion
    ? (selectedRegion.nameTranslations[locale] ?? selectedRegion.nameEn)
    : 'Assigned Region';
  const citizenPortalHref = getPortalUrl('citizen', import.meta.env);
  const responderPortalHref = getPortalUrl('responder', import.meta.env);

  const route: PageRoute =
    rawRoute === '/' || !COORDINATOR_ROUTES.has(rawRoute) ? '/coordinator' : rawRoute;

  const perms = session?.permissions ?? [];
  const isAuthorized =
    Boolean(session) &&
    (perms.includes(PERMISSION_CODES.INCIDENTS_MANAGE_REGION) ||
      perms.includes(PERMISSION_CODES.ALERTS_AUTHOR) ||
      perms.includes(PERMISSION_CODES.DISTRESS_READ_REGION));

  if (!loading && (!isAuthorized || route === '/coordinator-login')) {
    return (
      <RoleLoginPage
        expectedRole="COORDINATOR"
        portalTitle="Coordinator Command Login"
        portalDescription="Authorize regional emergency alerts (two-person approval), triage distress reports, manage incidents, and coordinate field dispatch."
        accentClass="bg-gradient-to-br from-[#25263A] to-[#6257D9]"
        badgeLabel="Coordinator Portal"
        citizenPortalHref={citizenPortalHref}
        hideSiblingRoleLinks
        onNavigate={(target) => {
          if (target.startsWith('/coordinator')) {
            navigate(target);
          } else {
            navigate('/coordinator');
          }
        }}
      />
    );
  }

  const navItems: NavItem[] = [
    { route: '/coordinator', label: 'Command Overview' },
    { route: '/coordinator/map', label: 'Operations Map' },
    { route: '/coordinator/incidents', label: 'Distress & Incidents' },
    { route: '/coordinator/alerts', label: 'Alerts & Approvals' },
    { route: '/coordinator/ops', label: 'Resources & Dispatch' },
    { route: '/coordinator/analytics', label: 'Regional Analytics' },
    { route: '/coordinator/notifications', label: 'Notifications' }
  ];

  return (
    <PortalLayout
      portal="COORDINATOR"
      portalLabel="Coordinator Command"
      portalAccentBg="bg-[#6257D9]"
      layoutMode="sidebar"
      navItems={navItems}
      crossPortalLinks={[
        { label: 'Citizen Public Alerts', href: `${citizenPortalHref}/#/alerts` },
        { label: 'Responder Portal', href: responderPortalHref }
      ]}
      showStaffPortalsButton={false}
      currentRoute={route}
      pageTitle="Coordinator Command Centre"
      pageSubtitle="Regional incident coordination, two-person alert approvals & dispatch"
      isOnline={isOnline}
      totalQueuedCount={0}
      storageWarning={null}
      syncingNow={false}
      onSyncNow={() => undefined}
      selectedRegionName={selectedRegionName}
      session={session}
      onLogout={() => void logout()}
      onNavigate={navigate}
    >
      {loading ? (
        <div className="rounded-2xl border border-[#EAE8F1] bg-white p-6 text-sm text-[#77798B]">
          Verifying coordinator session...
        </div>
      ) : !session ? null : !isAuthorized ? (
        <div className="space-y-4 rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm">
          <AlertBanner
            tone="error"
            title="Access Denied for Current Role"
            description={`You are signed in as ${session.role}. Only COORDINATOR or ADMINISTRATOR accounts can access the Coordinator Command Centre.`}
          />
          <Button type="button" variant="secondary" onClick={() => void logout()}>
            Sign Out &amp; Switch Account
          </Button>
        </div>
      ) : (
        <>
          <RegionsPanel
            selectedRegionId={selectedRegionId}
            onSelectRegion={setSelectedRegionId}
            onRegionsLoaded={setRegions}
          />
          {route === '/coordinator' && (
            <div className="space-y-6">
              <CoordinatorCommandOverview
                selectedRegionId={selectedRegionId}
                onNavigate={navigate}
              />
              <CoordinatorConsolePanel selectedRegionId={selectedRegionId} />
            </div>
          )}
          {route === '/coordinator/map' && (
            <CoordinatorOperationsMapView selectedRegionId={selectedRegionId} />
          )}
          {route === '/coordinator/incidents' && (
            <CoordinatorConsolePanel selectedRegionId={selectedRegionId} />
          )}
          {route === '/coordinator/alerts' && (
            <div className="space-y-6">
              <CoordinatorAlertsPanel selectedRegionId={selectedRegionId} />
              <VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />
            </div>
          )}
          {route === '/coordinator/ops' && (
            <CoordinatorOpsPanel selectedRegionId={selectedRegionId} />
          )}
          {route === '/coordinator/analytics' && <CoordinatorAnalyticsView />}
          {route === '/coordinator/notifications' && <NotificationsPanel />}
        </>
      )}
    </PortalLayout>
  );
}
