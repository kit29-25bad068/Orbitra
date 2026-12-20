import { useEffect, useState } from 'react';
import { HealthResponseSchema, type HealthResponse, type RegionSummary } from '@orbitra/shared';
import { RoleLoginPage, useAuth } from '@orbitra/authentication';
import { getPortalUrl } from '@orbitra/shared-config/portalUrls';
import {
  AdminAuditExplorerView,
  AdminGovernancePanel,
  AdminOverviewView,
  AdminRolesGovernanceView,
  AlertBanner,
  Button,
  PortalLayout,
  RegionsPanel,
  useHashRoute,
  useI18n,
  type NavItem,
  type PageRoute
} from '@orbitra/shared-ui';

const ADMIN_ROUTES: ReadonlySet<PageRoute> = new Set([
  '/admin',
  '/admin/users',
  '/admin/roles',
  '/admin/regions',
  '/admin/audit',
  '/admin/system',
  '/admin-login'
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
  const [health, setHealth] = useState<HealthResponse | null>(null);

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
    const apiBase = import.meta.env.VITE_API_BASE_URL ?? '/api/v1';
    void fetch(`${apiBase}/health/ready`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: unknown) => {
        const parsed = HealthResponseSchema.safeParse(data);
        if (parsed.success) setHealth(parsed.data);
      })
      .catch(() => {
        setHealth(null);
      });
  }, []);

  const selectedRegion = regions.find((r) => r.id === selectedRegionId);
  const selectedRegionName = selectedRegion
    ? (selectedRegion.nameTranslations[locale] ?? selectedRegion.nameEn)
    : 'All Operational Regions';
  const citizenPortalHref = getPortalUrl('citizen', import.meta.env);

  const route: PageRoute =
    rawRoute === '/' || !ADMIN_ROUTES.has(rawRoute) ? '/admin' : rawRoute;
  const isAdminSession = session?.role === 'ADMINISTRATOR';

  if (!loading && (!isAdminSession || route === '/admin-login')) {
    return (
      <RoleLoginPage
        expectedRole="ADMINISTRATOR"
        portalTitle="Administrator Governance Login"
        portalDescription="Restricted platform governance for user accounts, 5-role/36-permission RBAC, regions, immutable audit logs, DLQ, and simulation purge."
        accentClass="bg-gradient-to-br from-[#25263A] to-[#D94B55]"
        badgeLabel="Administrator Portal"
        citizenPortalHref={citizenPortalHref}
        hideSiblingRoleLinks
        onNavigate={(target) => {
          if (target.startsWith('/admin')) {
            navigate(target);
          } else {
            navigate('/admin');
          }
        }}
      />
    );
  }

  const navItems: NavItem[] = [
    { route: '/admin', label: 'System Overview' },
    { route: '/admin/users', label: 'User Management' },
    { route: '/admin/roles', label: 'Roles & Permissions' },
    { route: '/admin/regions', label: 'Regions & Districts' },
    { route: '/admin/audit', label: 'Audit Logs' },
    { route: '/admin/system', label: 'System & DLQ' }
  ];

  return (
    <PortalLayout
      portal="ADMINISTRATOR"
      portalLabel="Administrator Governance"
      portalAccentBg="bg-[#25263A]"
      layoutMode="sidebar"
      navItems={navItems}
      crossPortalLinks={[
        { label: 'Citizen Portal', href: citizenPortalHref },
        { label: 'Volunteer Portal', href: getPortalUrl('volunteer', import.meta.env) },
        { label: 'Coordinator Portal', href: getPortalUrl('coordinator', import.meta.env) },
        { label: 'Responder Portal', href: getPortalUrl('responder', import.meta.env) }
      ]}
      showStaffPortalsButton={false}
      currentRoute={route}
      pageTitle="Administrator Governance Dashboard"
      pageSubtitle="Centralized RBAC, regions, immutable audit logs & platform guardrails"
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
          Verifying administrator session...
        </div>
      ) : !session ? null : session.role !== 'ADMINISTRATOR' ? (
        <div className="space-y-4 rounded-2xl border border-[#EAE8F1] bg-white p-6 shadow-sm">
          <AlertBanner
            tone="error"
            title="Access Denied for Current Role"
            description={`You are signed in as ${session.role}. Only ADMINISTRATOR accounts can access Governance & System Settings.`}
          />
          <Button type="button" variant="secondary" onClick={() => void logout()}>
            Sign Out &amp; Switch Account
          </Button>
        </div>
      ) : (
        <>
          {route !== '/admin/regions' && (
            <RegionsPanel
              selectedRegionId={selectedRegionId}
              onSelectRegion={setSelectedRegionId}
              onRegionsLoaded={setRegions}
            />
          )}
          {route === '/admin' && (
            <div className="space-y-6">
              <AdminOverviewView health={health} />
              <AdminGovernancePanel selectedRegionId={selectedRegionId} />
            </div>
          )}
          {(route === '/admin/users' || route === '/admin/system') && (
            <AdminGovernancePanel selectedRegionId={selectedRegionId} />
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
        </>
      )}
    </PortalLayout>
  );
}
