import { useCallback, useEffect, useState } from 'react';
import {
  checkStoragePersistenceAndQuota,
  useHybridSyncScheduler
} from '@orbitra/api-client/syncEngine';
import { RoleLoginPage, useAuth } from '@orbitra/authentication';
import { getPortalUrl } from '@orbitra/shared-config/portalUrls';
import {
  AlertBanner,
  Button,
  NotificationsPanel,
  PortalLayout,
  ResponderHomeView,
  ResponderMapView,
  useHashRoute,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const RESPONDER_ROUTES: ReadonlySet<PageRoute> = new Set([
  '/responder',
  '/responder/map',
  '/responder/notifications',
  '/responder-login'
]);

export function App() {
  const { session, loading, logout } = useAuth();
  const [rawRoute, navigate] = useHashRoute();
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [responderOutboxCount, setResponderOutboxCount] = useState(0);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [syncEpoch, setSyncEpoch] = useState(0);

  const citizenPortalHref = getPortalUrl('citizen', import.meta.env);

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
    hasQueuedItems: responderOutboxCount > 0,
    onTriggerSync: triggerQueuedSync
  });

  const route: PageRoute =
    rawRoute === '/' || !RESPONDER_ROUTES.has(rawRoute) ? '/responder' : rawRoute;

  const isAuthorized =
    session?.role === 'FIELD_RESPONDER' ||
    session?.role === 'VOLUNTEER' ||
    session?.role === 'COORDINATOR' ||
    session?.role === 'ADMINISTRATOR';

  if (!loading && (!isAuthorized || route === '/responder-login')) {
    return (
      <RoleLoginPage
        expectedRole="FIELD_RESPONDER"
        portalTitle="Field Responder Login"
        portalDescription="Mobile-first workspace for assigned field tasks, offline progress updates, conflict resolution, and completion reports."
        accentClass="bg-gradient-to-br from-[#25263A] to-[#E5A33B]"
        badgeLabel="Field Responder Portal"
        citizenPortalHref={citizenPortalHref}
        hideSiblingRoleLinks
        onNavigate={(target) => {
          if (target.startsWith('/responder')) {
            navigate(target);
          } else {
            navigate('/responder');
          }
        }}
      />
    );
  }

  const navItems: NavItem[] = [
    { route: '/responder', label: 'My Tasks' },
    { route: '/responder/map', label: 'Field Locations' },
    { route: '/responder/notifications', label: 'Notifications' }
  ];

  return (
    <PortalLayout
      portal="FIELD_RESPONDER"
      portalLabel="Field Responder"
      portalAccentBg="bg-[#E5A33B]"
      layoutMode="mobile-first"
      mobileBottomBar
      navItems={navItems}
      crossPortalLinks={[{ label: 'Citizen Public Portal', href: citizenPortalHref }]}
      showStaffPortalsButton={false}
      currentRoute={route}
      pageTitle="Field Responder Workspace"
      pageSubtitle="Mobile-first task execution & offline field synchronization"
      isOnline={isOnline}
      totalQueuedCount={responderOutboxCount}
      storageWarning={storageWarning}
      syncingNow={syncingNow}
      onSyncNow={triggerSyncNow}
      selectedRegionName="Field Assignment Scope"
      session={session}
      onLogout={() => void logout()}
      onNavigate={navigate}
    >
      {loading ? (
        <div className="rounded-2xl border border-[#EAE8F1] bg-white p-6 text-sm text-[#77798B]">
          Verifying responder session...
        </div>
      ) : !session ? null : !isAuthorized ? (
        <div className="space-y-4 rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm">
          <AlertBanner
            tone="error"
            title="Access Denied for Current Role"
            description={`You are signed in as ${session.role}. Only FIELD_RESPONDER accounts can access the Field Responder Portal.`}
          />
          <Button type="button" variant="secondary" onClick={() => void logout()}>
            Sign Out &amp; Switch Account
          </Button>
        </div>
      ) : (
        <>
          {route === '/responder' && (
            <ResponderHomeView
              isOnline={isOnline}
              syncEpoch={syncEpoch}
              onResponderOutboxCountChange={setResponderOutboxCount}
            />
          )}
          {route === '/responder/map' && <ResponderMapView isOnline={isOnline} />}
          {route === '/responder/notifications' && <NotificationsPanel />}
        </>
      )}
    </PortalLayout>
  );
}
