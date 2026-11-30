import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  HealthResponseSchema,
  type HealthResponse,
  type RegionSummary
} from '@orbitra/shared';
import { AuthProvider } from './auth/AuthContext.js';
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

function AppShell() {
  const { t } = useI18n();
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-blue-700 focus:px-4 focus:py-2 focus:text-white"
      >
        {t('nav.skipToMain')}
      </a>

      <header className="bg-slate-900 text-white shadow">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight">{t('app.name')}</h1>
            <p className="text-xs text-slate-300">
              {t('app.tagline')} — {t('app.phaseBadge')}
            </p>
          </div>
          <LanguageSwitcher />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        <nav aria-label="Citizen Shell Navigation" className="flex flex-wrap gap-2">
          <a
            href="#distress-report-section"
            className="min-h-[44px] rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-950 hover:bg-rose-100"
          >
            {t('nav.tabReportHelp')}
          </a>
          <a
            href="#track-request-section"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            {t('nav.tabTrackRequest')}
          </a>
          <a
            href="#alerts-section"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            {t('alerts.heading')}
          </a>
          <a
            href="#prep-section"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            {t('nav.tabPreparedness')}
          </a>
          <a
            href="#shelters-section"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            {t('nav.tabShelters')}
          </a>
          <a
            href="#family-card-section"
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            {t('nav.tabFamilyCard')}
          </a>
        </nav>

        <OfflineHonestyBanner
          isOnline={isOnline}
          hasLocalUnsyncedItems={!isOnline || totalQueuedCount > 0}
          queuedCount={totalQueuedCount}
          storageWarning={storageWarning}
          syncingNow={syncingNow}
          onSyncNow={() => void triggerSyncNow()}
        />

        <section
          aria-labelledby="health-heading"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="health-heading" className="text-lg font-bold text-slate-900">
              {t('health.heading')}
            </h2>
            <Button onClick={() => void checkReadiness()} disabled={loadingHealth}>
              {t('health.checkAction')}
            </Button>
          </div>

          {health ? (
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 p-3">
                <dt className="text-xs font-semibold text-slate-600">{t('health.database')}</dt>
                <dd className="mt-1">
                  <StatusBadge variant={health.checks.database} label={health.checks.database} />
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <dt className="text-xs font-semibold text-slate-600">{t('health.postgis')}</dt>
                <dd className="mt-1">
                  <StatusBadge variant={health.checks.postgis} label={health.checks.postgis} />
                </dd>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <dt className="text-xs font-semibold text-slate-600">{t('health.worker')}</dt>
                <dd className="mt-1">
                  <StatusBadge variant={health.checks.worker} label={health.checks.worker} />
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
          <h2 className="text-base font-bold text-slate-900">Design System & Safety Indicators</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
            <StatusBadge variant="OFFICIAL_ORIGINAL" label={t('tier.official')} />
            <StatusBadge variant="REVIEWED_SIMPLIFIED" label={t('tier.reviewedSimplified')} />
            <StatusBadge variant="TRANSLATED" label={t('tier.translated')} />
            <StatusBadge variant="SERVER_CONFIRMED" label={t('status.serverConfirmed')} />
          </div>
          <div className="mt-4 space-y-2">
            <AlertBanner
              tone="info"
              title="AI & Privacy Guardrail"
              description={`${t('tier.aiDisabledNote')} • ${t('privacy.notice')}`}
            />
          </div>
        </section>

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
          onUseTrackingCredentials={setActiveGuestCreds}
        />

        <GuestTrackerPanel isOnline={isOnline} initialCredentials={activeGuestCreds} />

        <PublicAlertsPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />

        <PreparednessPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />

        <SheltersPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />

        <FamilyCardPanel />

        <AuthPanel />

        <Suspense fallback={null}>
          <LazyCoordinatorAlertsPanel selectedRegionId={selectedRegionId} />
          <LazyCoordinatorConsolePanel selectedRegionId={selectedRegionId} />
          <LazyCoordinatorOpsPanel selectedRegionId={selectedRegionId} />
          <LazyResponderTasksPanel
            isOnline={isOnline}
            syncEpoch={syncEpoch}
            onResponderOutboxCountChange={setResponderOutboxCount}
          />
          <LazyNotificationsPanel />
          <LazyAnalyticsOverviewPanel />
          <LazyAdminGovernancePanel selectedRegionId={selectedRegionId} />
        </Suspense>

        <VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />
      </main>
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
