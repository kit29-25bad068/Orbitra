import React, { useEffect, useState } from 'react';
import type {
  HealthResponse,
  PublicAlertSummary,
  RegionSummary,
  ShelterSummary
} from '@orbitra/shared';
import type { PageRoute } from '../../app/routes.js';
import { apiRequest } from '../../api/client.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { RegionsPanel } from '../../components/RegionsPanel.js';
import { SheltersPanel } from '../../components/SheltersPanel.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { DataCard } from '../../design-system/DataCard.js';
import { OperationsMap, type MapMarkerItem } from '../../design-system/OperationsMap.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  listRecentDistressReceipts,
  type RecentDistressReceiptSummary
} from '../../offline/recentRequestsStore.js';

export interface CitizenHomePageProps {
  selectedRegionId: string;
  onSelectRegion: (id: string) => void;
  onRegionsLoaded: (regions: RegionSummary[]) => void;
  onNavigate: (route: PageRoute) => void;
  onTrackReferenceCode?: (referenceCode: string) => void;
  showRolePortalCards?: boolean;
  showRegionSelector?: boolean;
  health: HealthResponse | null;
  healthError: string | null;
  loadingHealth: boolean;
  onCheckReadiness: () => void;
}

export function CitizenHomePage({
  selectedRegionId,
  onSelectRegion,
  onRegionsLoaded,
  onNavigate,
  onTrackReferenceCode,
  showRolePortalCards = true,
  showRegionSelector = true,
  health,
  healthError,
  loadingHealth,
  onCheckReadiness
}: CitizenHomePageProps) {
  const { t, locale } = useI18n();
  const [recentAlerts, setRecentAlerts] = useState<PublicAlertSummary[]>([]);
  const [nearbyShelters, setNearbyShelters] = useState<ShelterSummary[]>([]);
  const [recentRequests] = useState<RecentDistressReceiptSummary[]>(() =>
    listRecentDistressReceipts()
  );

  useEffect(() => {
    if (!selectedRegionId) return;
    let cancelled = false;
    void Promise.allSettled([
      apiRequest<{ items?: PublicAlertSummary[] }>(`/alerts?regionId=${selectedRegionId}&limit=3`),
      apiRequest<{ items?: ShelterSummary[] }>(`/shelters?regionId=${selectedRegionId}&limit=5`)
    ]).then(([alertsRes, sheltersRes]) => {
      if (cancelled) return;
      if (alertsRes.status === 'fulfilled') {
        setRecentAlerts(alertsRes.value.items ?? []);
      }
      if (sheltersRes.status === 'fulfilled') {
        setNearbyShelters(sheltersRes.value.items ?? []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId]);

  const openSheltersCount = nearbyShelters.filter((s) => s.operationalStatus === 'OPEN').length;

  return (
    <div className="space-y-6">
      {/* Emergency Command Hero (+ optional Region Selector) */}
      <section className="grid gap-5 xl:grid-cols-12">
        <div
          className={`flex flex-col justify-between rounded-2xl border border-[#6257D9]/25 bg-gradient-to-br from-[#25263A] via-[#312E59] to-[#6257D9] p-6 text-white shadow-sm ${
            showRegionSelector ? 'xl:col-span-8' : 'xl:col-span-12'
          }`}
        >
          <div>
            <span className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white ring-1 ring-white/25">
              Public Emergency &amp; Citizen Assistance Portal
            </span>
            <h3 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
              {t('app.tagline')}
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-200">
              No account is needed for citizen emergency access. Submit offline-capable distress
              requests, track response updates with your secret key, monitor official regional
              alerts, and locate relief shelters.
            </p>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              type="button"
              variant="danger"
              onClick={() => onNavigate('/quick-emergency')}
            >
              Quick Emergency Help
            </Button>
            <Button
              type="button"
              variant="darkSecondary"
              onClick={() => onNavigate('/report')}
            >
              {t('nav.tabReportHelp')}
            </Button>
            <Button type="button" variant="darkSecondary" onClick={() => onNavigate('/track')}>
              {t('nav.tabTrackRequest')}
            </Button>
            <Button type="button" variant="darkSecondary" onClick={() => onNavigate('/alerts')}>
              {t('alerts.heading')}
            </Button>
          </div>
        </div>

        {showRegionSelector ? (
          <div className="xl:col-span-4">
            <RegionsPanel
              selectedRegionId={selectedRegionId}
              onSelectRegion={onSelectRegion}
              onRegionsLoaded={onRegionsLoaded}
            />
          </div>
        ) : null}
      </section>

      {/* Real-Data Public Snapshot Row */}
      {recentRequests.length > 0 && (
        <section
          aria-label="Recent Submitted Requests"
          className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-emerald-950">
                Your Submitted Emergency Requests ({recentRequests.length})
              </h3>
              <p className="text-xs text-emerald-900">
                Saved locally in this browser so your reference codes stay visible when you return.
              </p>
            </div>
            <Button type="button" variant="secondary" onClick={() => onNavigate('/report')}>
              Submit Another Request
            </Button>
          </div>
          <ul className="mt-3 grid gap-2.5 md:grid-cols-2">
            {recentRequests.map((item) => (
              <li
                key={item.requestId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white p-3 text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{item.referenceCode}</span>
                    <StatusBadge variant="SERVER_CONFIRMED" label={item.status} />
                  </div>
                  <p className="mt-1 text-slate-700">
                    {item.categoryCode} ({item.urgencyLevel}) •{' '}
                    {item.localityName ? `${item.districtName} • ${item.localityName}` : item.districtName}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    if (onTrackReferenceCode) {
                      onTrackReferenceCode(item.referenceCode);
                    } else {
                      onNavigate('/track');
                    }
                  }}
                >
                  Track Request →
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Regional Snapshot" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DataCard
          label="Active Public Alerts"
          value={recentAlerts.length}
          sublabel={
            recentAlerts.length > 0
              ? `Latest: ${
                  recentAlerts[0]!.translations.find((tr) => tr.languageCode === locale)
                    ?.translatedTitle ?? recentAlerts[0]!.officialTitle
                }`
              : 'No active published alerts in selected region'
          }
          accent="amber"
        />
        <DataCard
          label="Shelters Listed"
          value={nearbyShelters.length}
          sublabel={`${openSheltersCount} marked OPEN (verify freshness before travel)`}
          accent="emerald"
        />
        <DataCard
          label="Guest Reporting"
          value="No Login"
          sublabel="Offline IndexedDB queue + sealed recovery"
          accent="rose"
        />
        <DataCard
          label="Supported Languages"
          value="6 Locales"
          sublabel="Tamil, English, Hindi, Telugu, Malayalam, Kannada"
          accent="blue"
        />
      </section>

      {/* Four Dedicated Role Portals (Separate Login & Workspaces) */}
      {showRolePortalCards && (
        <section aria-label="Role Access Portals">
          <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-600">
            Authorized Role Portals (Separate Login Pages)
          </h3>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="flex flex-col justify-between rounded-xl border border-emerald-200 bg-white p-5 shadow-sm">
              <div>
                <span className="inline-block rounded-md bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  Volunteer Portal
                </span>
                <h4 className="mt-3 text-base font-bold text-slate-900">Volunteer Login</h4>
                <p className="mt-1 text-xs text-slate-600">
                  Apply as a volunteer, check verification status, manage availability, and view
                  verified field tasks.
                </p>
              </div>
              <div className="mt-4">
                <Button type="button" onClick={() => onNavigate('/volunteer-login')}>
                  Volunteer Login →
                </Button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
              <div>
                <span className="inline-block rounded-md bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800">
                  Coordinator Portal
                </span>
                <h4 className="mt-3 text-base font-bold text-slate-900">Coordinator Login</h4>
                <p className="mt-1 text-xs text-slate-600">
                  Command overview, operations map, two-person alerts, distress triage, incidents, and
                  dispatch.
                </p>
              </div>
              <div className="mt-4">
                <Button type="button" onClick={() => onNavigate('/coordinator-login')}>
                  Coordinator Login →
                </Button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-amber-200 bg-white p-5 shadow-sm">
              <div>
                <span className="inline-block rounded-md bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                  Field Responder Portal
                </span>
                <h4 className="mt-3 text-base font-bold text-slate-900">Responder Login</h4>
                <p className="mt-1 text-xs text-slate-600">
                  Mobile-first active task list, offline field updates, conflict preservation, and
                  completion reports.
                </p>
              </div>
              <div className="mt-4">
                <Button type="button" onClick={() => onNavigate('/responder-login')}>
                  Responder Login →
                </Button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-indigo-200 bg-white p-5 shadow-sm">
              <div>
                <span className="inline-block rounded-md bg-indigo-100 px-2.5 py-0.5 text-xs font-bold text-indigo-800">
                  Administrator Portal
                </span>
                <h4 className="mt-3 text-base font-bold text-slate-900">Administrator Login</h4>
                <p className="mt-1 text-xs text-slate-600">
                  User governance, 5-role/36-permission matrix, regions, immutable audit logs, DLQ &amp;
                  simulation purge.
                </p>
              </div>
              <div className="mt-4">
                <Button type="button" onClick={() => onNavigate('/admin-login')}>
                  Admin Login →
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Citizen Services Directory */}
      <section aria-label="Citizen Services Directory">
        <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-slate-600">
          Citizen &amp; Preparedness Services
        </h3>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[
            {
              route: '/report' as PageRoute,
              title: t('nav.tabReportHelp'),
              desc: 'Multi-step distress submission with optional GPS coordinates and offline queue.',
              badge: 'Offline Queue'
            },
            {
              route: '/track' as PageRoute,
              title: t('nav.tabTrackRequest'),
              desc: 'Reference code & tracking secret status lookup plus relative updates.',
              badge: 'Guest Token'
            },
            {
              route: '/alerts' as PageRoute,
              title: t('alerts.heading'),
              desc: 'Verified official regional emergency advisories with live polling/SSE updates.',
              badge: 'Live Feed'
            },
            {
              route: '/preparedness' as PageRoute,
              title: t('nav.tabPreparedness'),
              desc: 'Hazard checklists, emergency helplines, and offline cached guidance.',
              badge: 'Offline Ready'
            },
            {
              route: '/shelters' as PageRoute,
              title: t('nav.tabShelters'),
              desc: 'Shelter directory with interactive coordinate map and freshness warnings.',
              badge: 'Map & Directory'
            },
            {
              route: '/family-card' as PageRoute,
              title: t('nav.tabFamilyCard'),
              desc: 'Device-only IndexedDB emergency profile with one-tap deletion (zero upload).',
              badge: 'Device Only'
            }
          ].map((card) => (
            <button
              key={card.route}
              type="button"
              onClick={() => onNavigate(card.route)}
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
              <span className="mt-4 text-xs font-semibold text-blue-700">Open page →</span>
            </button>
          ))}
        </div>
      </section>

      {/* Nearby Shelters Quick Preview (when loaded) */}
      {nearbyShelters.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900">Nearby Shelters in Region</h3>
            <Button type="button" variant="secondary" onClick={() => onNavigate('/shelters')}>
              View Full Shelter Map &amp; Directory →
            </Button>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {nearbyShelters.slice(0, 3).map((s) => (
              <div key={s.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <p className="font-bold text-slate-900">
                  {s.nameTranslations[locale] ?? s.nameTranslations['en'] ?? s.addressText}
                </p>
                <p className="mt-1 text-slate-600">{s.addressText}</p>
                <p className="mt-1 font-semibold text-slate-800">Status: {s.operationalStatus}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* System Readiness & Safety Indicators */}
      <div className="grid gap-5 xl:grid-cols-2">
        <section
          aria-labelledby="health-heading"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="health-heading" className="text-base font-bold text-slate-900">
              {t('health.heading')}
            </h2>
            <Button onClick={onCheckReadiness} disabled={loadingHealth}>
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
          <h2 className="text-base font-bold text-slate-900">Design System &amp; Safety Indicators</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
            <StatusBadge variant="OFFICIAL_ORIGINAL" label={t('tier.official')} />
            <StatusBadge variant="REVIEWED_SIMPLIFIED" label={t('tier.reviewedSimplified')} />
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
  );
}

export interface CitizenSheltersViewProps {
  selectedRegionId: string;
  isOnline: boolean;
  onSelectRegion: (id: string) => void;
  onRegionsLoaded: (regions: RegionSummary[]) => void;
  showRegionSelector?: boolean;
}

export function CitizenSheltersView({
  selectedRegionId,
  isOnline,
  onSelectRegion,
  onRegionsLoaded,
  showRegionSelector = true
}: CitizenSheltersViewProps) {
  const { locale } = useI18n();
  const [shelters, setShelters] = useState<ShelterSummary[]>([]);

  useEffect(() => {
    if (!selectedRegionId) return;
    let cancelled = false;
    void apiRequest<{ items?: ShelterSummary[] }>(`/shelters?regionId=${selectedRegionId}&limit=25`)
      .then((res) => {
        if (!cancelled) setShelters(res.items ?? []);
      })
      .catch(() => {
        // SheltersPanel handles offline snapshot fallback
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId]);

  const markers: MapMarkerItem[] = shelters.map((s) => ({
    id: s.id,
    layer: 'SHELTER',
    title: s.nameTranslations[locale] ?? s.nameTranslations['en'] ?? s.addressText,
    subtitle: s.addressText,
    latitude: s.location.lat,
    longitude: s.location.lng,
    status: s.operationalStatus,
    details: {
      Capacity:
        s.capacityTotal !== null && s.capacityTotal !== undefined
          ? `${s.capacityOccupied ?? 0} / ${s.capacityTotal}`
          : 'Unverified',
      Freshness: s.isStale ? 'Stale / Unverified' : 'Recently Verified'
    }
  }));

  return (
    <div className="space-y-5">
      {showRegionSelector ? (
        <RegionsPanel
          selectedRegionId={selectedRegionId}
          onSelectRegion={onSelectRegion}
          onRegionsLoaded={onRegionsLoaded}
        />
      ) : null}
      <OperationsMap
        title="Regional Shelter Locations"
        markers={markers}
        enabledLayers={['SHELTER']}
        emptyMessage="No shelter coordinates loaded for this region yet."
      />
      <SheltersPanel selectedRegionId={selectedRegionId} isOnline={isOnline} />
    </div>
  );
}

export function PortalGatewayPage({ onNavigate }: { onNavigate: (route: PageRoute) => void }) {
  const portals: {
    title: string;
    role: string;
    desc: string;
    route: PageRoute;
    accent: string;
    action: string;
  }[] = [
    {
      title: 'Citizen Public Portal',
      role: 'Public Access • No Login',
      desc: 'Report emergencies offline, track distress requests with a secret key, view published alerts, and locate shelters.',
      route: '/',
      accent: 'border-rose-200',
      action: 'Open Citizen Portal →'
    },
    {
      title: 'Volunteer Portal',
      role: 'Volunteer Login & Onboarding',
      desc: 'Apply as a volunteer, monitor verification status, update skills/availability, and view verified tasks.',
      route: '/volunteer-login',
      accent: 'border-emerald-200',
      action: 'Volunteer Login →'
    },
    {
      title: 'Coordinator Command Centre',
      role: 'Coordinator Login',
      desc: 'Manage regional alerts (two-person approval), distress triage, incidents, operations map, and dispatch.',
      route: '/coordinator-login',
      accent: 'border-blue-200',
      action: 'Coordinator Login →'
    },
    {
      title: 'Field Responder Interface',
      role: 'Responder Login',
      desc: 'Mobile-first task execution, offline field progress notes, conflict resolution, and completion reports.',
      route: '/responder-login',
      accent: 'border-amber-200',
      action: 'Responder Login →'
    },
    {
      title: 'Administrator Dashboard',
      role: 'Administrator Login',
      desc: 'User management, 5-role/36-permission governance, regions, immutable audit logs, DLQ, and simulation purge.',
      route: '/admin-login',
      accent: 'border-indigo-200',
      action: 'Admin Login →'
    }
  ];

  return (
    <section className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">ORBITRA Portal Gateway</h2>
        <p className="mt-1 text-sm text-slate-600">
          Select the portal for your role. Staff portals use centralized session authentication and
          server-side RBAC enforcement.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {portals.map((p) => (
          <div
            key={p.route}
            className={`flex flex-col justify-between rounded-xl border bg-white p-5 shadow-sm ${p.accent}`}
          >
            <div>
              <span className="inline-block rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                {p.role}
              </span>
              <h3 className="mt-3 text-base font-bold text-slate-900">{p.title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{p.desc}</p>
            </div>
            <div className="mt-4">
              <Button type="button" onClick={() => onNavigate(p.route)}>
                {p.action}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
