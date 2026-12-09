import { useCallback, useEffect, useState } from 'react';
import { HealthResponseSchema, type HealthResponse, type RegionSummary } from '@orbitra/shared';
import {
  checkStoragePersistenceAndQuota,
  useHybridSyncScheduler
} from '@orbitra/api-client/syncEngine';
import { useAuth } from '@orbitra/authentication';
import { getPortalUrl } from '@orbitra/shared-config/portalUrls';
import {
  CitizenHomePage,
  CitizenSheltersView,
  DistressReportPanel,
  FamilyCardPanel,
  GuestTrackerPanel,
  PortalLayout,
  PreparednessPanel,
  PublicAlertsPanel,
  RegionsPanel,
  useHashRoute,
  useI18n,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const CITIZEN_ROUTES: ReadonlySet<PageRoute> = new Set([
  '/',
  '/report',
  '/track',
  '/alerts',
  '/preparedness',
  '/shelters',
  '/family-card'
]);

export function App() {
  const { t, locale } = useI18n();
  const { session, logout } = useAuth();
  const [rawRoute, navigate] = useHashRoute();
  const route: PageRoute = CITIZEN_ROUTES.has(rawRoute) ? rawRoute : '/';

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [selectedRegionId, setSelectedRegionId] = useState<string>('');
  const [regions, setRegions] = useState<RegionSummary[]>([]);
  const [queuedOutboxCount, setQueuedOutboxCount] = useState(0);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [syncEpoch, setSyncEpoch] = useState(0);
  const [activeGuestCreds, setActiveGuestCreds] = useState<{
    referenceCode: string;
    trackingSecret: string;
  } | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName = selectedRegion
    ? (selectedRegion.nameTranslations[locale] ?? selectedRegion.nameEn)
    : 'Select Region';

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

  useEffect(() => {
    void checkStoragePersistenceAndQuota().then((report) => {
      if (report.warning) setStorageWarning(report.warning);
    });
  }, []);

  const triggerQueuedSync = useCallback(() => setSyncEpoch((prev) => prev + 1), []);
  const { syncingNow, triggerSyncNow } = useHybridSyncScheduler({
    isOnline,
    hasQueuedItems: queuedOutboxCount > 0,
    onTriggerSync: triggerQueuedSync
  });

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

  const navItems: NavItem[] = [
    { route: '/', label: 'Home Overview' },
    { route: '/report', label: t('nav.tabReportHelp'), accent: 'danger' },
    { route: '/track', label: t('nav.tabTrackRequest') },
    { route: '/alerts', label: t('alerts.heading') },
    { route: '/preparedness', label: t('nav.tabPreparedness') },
    { route: '/shelters', label: t('nav.tabShelters') },
    { route: '/family-card', label: t('nav.tabFamilyCard') }
  ];

  const volunteerPortalHref = getPortalUrl('volunteer', import.meta.env);

  return (
    <PortalLayout
      portal="CITIZEN"
      portalLabel="Citizen Portal"
      portalAccentBg="bg-[#6257D9]"
      layoutMode="topbar"
      navItems={navItems}
      crossPortalLinks={[{ label: 'Volunteer Portal', href: volunteerPortalHref }]}
      showStaffPortalsButton={false}
      currentRoute={route}
      pageTitle="Citizen Emergency Portal"
      pageSubtitle={t('app.tagline')}
      isOnline={isOnline}
      totalQueuedCount={queuedOutboxCount}
      storageWarning={storageWarning}
      syncingNow={syncingNow}
      onSyncNow={triggerSyncNow}
      selectedRegionName={selectedRegionName}
      session={session}
      onLogout={() => void logout()}
      onNavigate={navigate}
    >
      {route === '/' && (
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

      {route !== '/' && (
        <RegionsPanel
          selectedRegionId={selectedRegionId}
          onSelectRegion={setSelectedRegionId}
          onRegionsLoaded={setRegions}
        />
      )}

      {route === '/report' && (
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
      )}
      {route === '/track' && (
        <GuestTrackerPanel isOnline={isOnline} initialCredentials={activeGuestCreds} />
      )}
      {route === '/alerts' && (
        <PublicAlertsPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
      )}
      {route === '/preparedness' && (
        <PreparednessPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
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
    </PortalLayout>
  );
}
