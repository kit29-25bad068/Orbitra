import { useCallback, useEffect, useState } from 'react';
import type { NotificationItem, RegionSummary } from '@orbitra/shared';
import { apiRequest } from '@orbitra/api-client';
import { useHybridSyncScheduler } from '@orbitra/api-client/syncEngine';
import { RoleLoginPage, useAuth } from '@orbitra/authentication';
import { getPortalUrl } from '@orbitra/shared-config/portalUrls';
import {
  AlertBanner,
  Button,
  PortalLayout,
  RegionsPanel,
  VolunteerDashboardView,
  VolunteerOnboardingPanel,
  VolunteerProfileView,
  VolunteerTasksAndNotificationsView,
  useHashRoute,
  useI18n,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const VOLUNTEER_ROUTES: ReadonlySet<PageRoute> = new Set([
  '/volunteer',
  '/volunteer/profile',
  '/volunteer/tasks',
  '/volunteer/notifications',
  '/volunteer-login'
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
  const [responderOutboxCount, setResponderOutboxCount] = useState(0);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [syncEpoch, setSyncEpoch] = useState(0);

  useEffect(() => {
    if (!session || (session.role !== 'VOLUNTEER' && session.role !== 'COORDINATOR')) {
      setUnreadNotifCount(0);
      return;
    }
    let cancelled = false;
    const pollUnread = async () => {
      try {
        const res = await apiRequest<{ items?: NotificationItem[] }>(
          '/notifications?includeSimulated=false&unreadOnly=true&limit=50'
        );
        if (!cancelled) {
          setUnreadNotifCount(res.items?.length ?? 0);
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    void pollUnread();
    const timer = setInterval(() => void pollUnread(), 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [session]);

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

  const triggerQueuedSync = useCallback(() => setSyncEpoch((prev) => prev + 1), []);
  const { syncingNow, triggerSyncNow } = useHybridSyncScheduler({
    isOnline,
    hasQueuedItems: responderOutboxCount > 0,
    onTriggerSync: triggerQueuedSync
  });

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName = selectedRegion
    ? (selectedRegion.nameTranslations[locale] ?? selectedRegion.nameEn)
    : 'Assigned Region';
  const citizenPortalHref = getPortalUrl('citizen', import.meta.env);

  const route: PageRoute =
    rawRoute === '/' || !VOLUNTEER_ROUTES.has(rawRoute) ? '/volunteer' : rawRoute;
  const hasVolunteerAccess =
    Boolean(session) && (session!.role === 'VOLUNTEER' || session!.role === 'COORDINATOR');

  if (!loading && (!hasVolunteerAccess || route === '/volunteer-login')) {
    return (
      <RoleLoginPage
        expectedRole="VOLUNTEER"
        portalTitle="Volunteer Portal Login"
        portalDescription="Sign in as a registered ORBITRA volunteer to check your verification status, manage availability, and access verified community tasks."
        accentClass="bg-gradient-to-br from-[#25263A] to-[#239B73]"
        badgeLabel="Volunteer Portal"
        citizenPortalHref={citizenPortalHref}
        hideSiblingRoleLinks
        onNavigate={(target) => {
          if (target.startsWith('/volunteer')) {
            navigate(target);
          } else {
            navigate('/volunteer');
          }
        }}
        extraContent={
          <div className="rounded-2xl border border-[#EAE8F1] bg-white p-4 text-[#25263A] shadow-sm">
            <RegionsPanel
              selectedRegionId={selectedRegionId}
              onSelectRegion={setSelectedRegionId}
              onRegionsLoaded={setRegions}
            />
            <div className="mt-4">
              <VolunteerOnboardingPanel regions={regions} defaultRegionId={selectedRegionId} />
            </div>
          </div>
        }
      />
    );
  }

  const navItems: NavItem[] = [
    { route: '/volunteer', label: 'Volunteer Overview' },
    { route: '/volunteer/profile', label: 'Profile & Availability' },
    { route: '/volunteer/tasks', label: 'Verified Tasks' },
    { route: '/volunteer/notifications', label: 'Notifications', badgeCount: unreadNotifCount }
  ];

  return (
    <PortalLayout
      portal="VOLUNTEER"
      portalLabel="Volunteer Portal"
      portalAccentBg="bg-[#239B73]"
      layoutMode="sidebar"
      navItems={navItems}
      crossPortalLinks={[{ label: 'Citizen Public Portal', href: citizenPortalHref }]}
      showStaffPortalsButton={false}
      currentRoute={route}
      pageTitle="Volunteer Workspace"
      pageSubtitle="Personal verification, availability & verified task participation"
      isOnline={isOnline}
      totalQueuedCount={responderOutboxCount}
      storageWarning={null}
      syncingNow={syncingNow}
      onSyncNow={triggerSyncNow}
      selectedRegionName={selectedRegionName}
      session={session}
      onLogout={() => void logout()}
      onNavigate={navigate}
    >
      {loading ? (
        <div className="rounded-2xl border border-[#EAE8F1] bg-white p-6 text-sm text-[#77798B]">
          Verifying volunteer session...
        </div>
      ) : !session ? null : session.role !== 'VOLUNTEER' && session.role !== 'COORDINATOR' ? (
        <div className="space-y-4 rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm">
          <AlertBanner
            tone="error"
            title="Access Denied for Current Role"
            description={`You are signed in as ${session.role}. Only VOLUNTEER accounts can access the Volunteer Workspace.`}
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
          {route === '/volunteer' && (
            <VolunteerDashboardView
              selectedRegionId={selectedRegionId}
              onNavigate={navigate}
              onUnreadCountChange={setUnreadNotifCount}
            />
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
        </>
      )}
    </PortalLayout>
  );
}
