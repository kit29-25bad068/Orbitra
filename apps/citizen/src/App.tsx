import { useCallback, useEffect, useState } from 'react';
import { HealthResponseSchema, type HealthResponse, type RegionSummary } from '@orbitra/shared';
import {
  checkStoragePersistenceAndQuota,
  useHybridSyncScheduler
} from '@orbitra/api-client/syncEngine';
import { useAuth } from '@orbitra/authentication';
import {
  AccountRecoveryPage,
  Button,
  CitizenDashboard,
  CitizenEntryGatewayPage,
  CitizenHomePage,
  CitizenLoginPage,
  CitizenRegistrationPage,
  CitizenSheltersView,
  DistressReportPanel,
  FamilyCardPanel,
  GuestTrackerPanel,
  PortalLayout,
  PreparednessPanel,
  PublicAlertsPanel,
  QuickEmergencyPanel,
  useHashRoute,
  useI18n,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const CITIZEN_ROUTES: ReadonlySet<PageRoute> = new Set([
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
  const [regionsError, setRegionsError] = useState<string | null>(null);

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

  const loadRegions = useCallback(async () => {
    setRegionsError(null);
    try {
      const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
      const res = await fetch(`${apiBase}/regions`);
      if (!res.ok) {
        setRegionsError('Regional directory temporarily unavailable (server may be waking up).');
        return;
      }
      const data = (await res.json()) as { items?: RegionSummary[] };
      if (data?.items && data.items.length > 0) {
        setRegions(data.items);
        setSelectedRegionId((prev) => prev || data.items![0]!.id);
      }
    } catch {
      setRegionsError('Unable to load operational regions. Retry once connected.');
    }
  }, []);

  useEffect(() => {
    if (regions.length > 0) return;
    void loadRegions();
  }, [regions.length, loadRegions]);

  const isCitizenAuthed = session?.role === 'CITIZEN';
  if (
    !isCitizenAuthed &&
    (route === '/' ||
      route === '/citizen-login' ||
      route === '/citizen-register' ||
      route === '/citizen-recovery')
  ) {
    return (
      <CitizenEntryGatewayPage
        isOnline={isOnline}
        onNavigate={navigate}
        {...(route !== '/' ? { backRoute: '/' as PageRoute } : {})}
      >
        {route === '/citizen-login' ? (
          <CitizenLoginPage onNavigate={navigate} />
        ) : route === '/citizen-register' ? (
          <CitizenRegistrationPage onNavigate={navigate} />
        ) : route === '/citizen-recovery' ? (
          <AccountRecoveryPage onNavigate={navigate} />
        ) : undefined}
      </CitizenEntryGatewayPage>
    );
  }

  const navItems: NavItem[] = [
    { route: '/citizen-home', label: 'Home Overview' },
    { route: '/quick-emergency', label: 'Quick Emergency', accent: 'danger' },
    { route: '/report', label: t('nav.tabReportHelp') },
    { route: '/track', label: t('nav.tabTrackRequest') },
    { route: '/alerts', label: t('alerts.heading') },
    { route: '/preparedness', label: t('nav.tabPreparedness') },
    { route: '/shelters', label: t('nav.tabShelters') },
    { route: '/family-card', label: t('nav.tabFamilyCard') },
    {
      route: isCitizenAuthed ? '/account' : '/citizen-login',
      label: isCitizenAuthed ? 'My Account' : 'Citizen Account'
    }
  ];

  return (
    <PortalLayout
      portal="CITIZEN"
      portalLabel="Citizen Portal"
      portalAccentBg="bg-[#6257D9]"
      layoutMode="topbar"
      navItems={navItems}
      crossPortalLinks={[]}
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
      {regionsError && !selectedRegionId ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <span>{regionsError}</span>
          <Button type="button" variant="secondary" onClick={() => void loadRegions()}>
            Retry Loading Regions
          </Button>
        </div>
      ) : null}
      {(route === '/' || route === '/citizen-home') && (
        <CitizenHomePage
          selectedRegionId={selectedRegionId}
          onSelectRegion={setSelectedRegionId}
          onRegionsLoaded={setRegions}
          onNavigate={navigate}
          onTrackReferenceCode={(referenceCode) => {
            setActiveGuestCreds((prev) =>
              prev?.referenceCode === referenceCode ? prev : { referenceCode, trackingSecret: '' }
            );
            navigate('/track');
          }}
          showRolePortalCards={false}
          showRegionSelector={false}
          health={health}
          healthError={healthError}
          loadingHealth={loadingHealth}
          onCheckReadiness={() => void checkReadiness()}
        />
      )}

      {route === '/quick-emergency' && (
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
              prev?.referenceCode === referenceCode ? prev : { referenceCode, trackingSecret: '' }
            );
            navigate('/track');
          }}
        />
      )}

      {route === '/report' && (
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
          showRegionSelector={false}
        />
      )}
      {route === '/family-card' && <FamilyCardPanel />}
    </PortalLayout>
  );
}
