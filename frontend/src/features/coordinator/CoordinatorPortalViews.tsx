import React, { useCallback, useEffect, useState } from 'react';
import {
  AnalyticsOverviewResponseSchema,
  PERMISSION_CODES,
  type AnalyticsOverviewResponse,
  type AssignmentSummary,
  type CoordinatorDistressDetail,
  type IncidentSummary,
  type ResourceSummary,
  type ShelterSummary,
  type StaffAlertDetail
} from '@orbitra/shared';
import type { PageRoute } from '../../app/routes.js';
import { apiRequest } from '../../api/client.js';
import { useAuth } from '../../auth/AuthContext.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { AnalyticsOverviewPanel } from '../../components/AnalyticsOverviewPanel.js';
import { Button } from '../../components/Button.js';
import { BarChart, DonutChart } from '../../design-system/Charts.js';
import { DataCard } from '../../design-system/DataCard.js';
import { OperationsMap, type MapMarkerItem } from '../../design-system/OperationsMap.js';
import { useI18n } from '../../i18n/I18nProvider.js';

export function CoordinatorCommandOverview({
  selectedRegionId,
  onNavigate
}: {
  selectedRegionId: string;
  onNavigate: (route: PageRoute) => void;
}) {
  const { session } = useAuth();
  const [alerts, setAlerts] = useState<StaffAlertDetail[]>([]);
  const [distress, setDistress] = useState<CoordinatorDistressDetail[]>([]);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [resources, setResources] = useState<ResourceSummary[]>([]);
  const [assignments, setAssignments] = useState<AssignmentSummary[]>([]);
  const [loading, setLoading] = useState(false);

  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));
  const simParam = canReadSim ? 'true' : 'false';

  const loadMetrics = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    const [al, dr, inc, res, asn] = await Promise.allSettled([
      apiRequest<{ items?: StaffAlertDetail[] }>(
        `/coordinator/alerts?includeSimulated=${simParam}&limit=25`
      ),
      apiRequest<{ items?: CoordinatorDistressDetail[] }>(
        `/coordinator/distress-requests?includeSimulated=${simParam}&limit=25`
      ),
      apiRequest<{ items?: IncidentSummary[] }>(`/incidents?includeSimulated=${simParam}&limit=25`),
      apiRequest<{ items?: ResourceSummary[] }>(`/resources?includeSimulated=${simParam}&limit=25`),
      apiRequest<{ items?: AssignmentSummary[] }>(
        `/assignments?includeSimulated=${simParam}&limit=25`
      )
    ]);
    if (al.status === 'fulfilled') setAlerts(al.value.items ?? []);
    if (dr.status === 'fulfilled') setDistress(dr.value.items ?? []);
    if (inc.status === 'fulfilled') setIncidents(inc.value.items ?? []);
    if (res.status === 'fulfilled') setResources(res.value.items ?? []);
    if (asn.status === 'fulfilled') setAssignments(asn.value.items ?? []);
    setLoading(false);
  }, [session, simParam]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics, selectedRegionId]);

  if (!session) return null;

  const activeAlerts = alerts.filter((a) => a.status === 'PUBLISHED').length;
  const pendingAlerts = alerts.filter(
    (a) => a.status === 'REVIEW' || a.status === 'VALIDATION'
  ).length;
  const openIncidents = incidents.filter(
    (i) => i.status !== 'CLOSED' && i.status !== 'INVALID' && i.status !== 'DUPLICATE_CLOSED'
  ).length;
  const p1Incidents = incidents.filter((i) => i.priorityBand === 'P1_CRITICAL').length;
  const availableRes = resources.filter((r) => r.currentStatus === 'AVAILABLE').length;
  const activeAsn = assignments.filter(
    (a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED'
  ).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Regional Command Overview</h3>
          <p className="text-xs text-slate-600">
            Live metrics aggregated strictly from authorized backend endpoints
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void loadMetrics()} disabled={loading}>
          {loading ? 'Refreshing...' : 'Refresh Overview'}
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DataCard
          label="Published Alerts"
          value={activeAlerts}
          sublabel={`${pendingAlerts} awaiting review/validation`}
          accent="indigo"
        />
        <DataCard
          label="Incoming Distress"
          value={distress.length}
          sublabel="Recent regional submissions"
          accent="rose"
        />
        <DataCard
          label="Open Incidents"
          value={openIncidents}
          sublabel={`${p1Incidents} P1 critical priority`}
          accent="amber"
        />
        <DataCard
          label="Active Assignments"
          value={activeAsn}
          sublabel={`${availableRes} / ${resources.length} resources available`}
          accent="emerald"
        />
      </div>

      {/* Geographic Operations Map Centerpiece */}
      <CoordinatorOperationsMapView selectedRegionId={selectedRegionId} />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[
          {
            route: '/coordinator/incidents' as PageRoute,
            title: 'Distress & Incident Triage',
            desc: 'Review incoming distress requests, cluster duplicates, verify incidents, and review priority scores.'
          },
          {
            route: '/coordinator/map' as PageRoute,
            title: 'Operations Map',
            desc: 'Inspect live geocoded distress reports and shelters by layer.'
          },
          {
            route: '/coordinator/alerts' as PageRoute,
            title: 'Alerts & Volunteer Verification',
            desc: 'Author/review/publish alerts (two-person DEC-06) and verify regional volunteers.'
          },
          {
            route: '/coordinator/ops' as PageRoute,
            title: 'Resources, Inventory & Dispatch',
            desc: 'Manage reusable assets, consumable stock movements, teams, and responder assignments.'
          },
          {
            route: '/coordinator/analytics' as PageRoute,
            title: 'Regional Analytics',
            desc: 'View PII-free operational metrics separated by simulated vs. real data.'
          },
          {
            route: '/coordinator/notifications' as PageRoute,
            title: 'Notifications',
            desc: 'Inspect regional notifications, delivery logs, and offline conflict alerts.'
          }
        ].map((item) => (
          <button
            key={item.route}
            type="button"
            onClick={() => onNavigate(item.route)}
            className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-blue-500 hover:shadow-md"
          >
            <div>
              <h4 className="text-base font-bold text-slate-900">{item.title}</h4>
              <p className="mt-1 text-xs text-slate-600">{item.desc}</p>
            </div>
            <span className="mt-4 text-xs font-semibold text-blue-700">Open Workspace →</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function CoordinatorOperationsMapView({ selectedRegionId }: { selectedRegionId: string }) {
  const { locale } = useI18n();
  const { session } = useAuth();
  const [markers, setMarkers] = useState<MapMarkerItem[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [loading, setLoading] = useState(false);

  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));

  const loadMapData = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    const sim = includeSimulated && canReadSim ? 'true' : 'false';
    const [dr, sh] = await Promise.allSettled([
      apiRequest<{ items?: CoordinatorDistressDetail[] }>(
        `/coordinator/distress-requests?includeSimulated=${sim}&limit=50`
      ),
      selectedRegionId
        ? apiRequest<{ items?: ShelterSummary[] }>(`/shelters?regionId=${selectedRegionId}&limit=50`)
        : Promise.resolve({ items: [] })
    ]);

    const next: MapMarkerItem[] = [];
    if (dr.status === 'fulfilled') {
      for (const item of dr.value.items ?? []) {
        const lat = item.location?.lat;
        const lng = item.location?.lng;
        if (typeof lat === 'number' && typeof lng === 'number') {
          next.push({
            id: `dr-${item.id}`,
            layer: 'DISTRESS',
            title: item.referenceCode,
            subtitle: item.addressText ?? item.landmarkText ?? 'No address text',
            latitude: lat,
            longitude: lng,
            status: item.status,
            isSimulated: item.isSimulated,
            details: {
              Urgency: item.effectiveUrgencyLevel,
              Affected: item.effectiveAffectedCount
            }
          });
        }
      }
    }
    if (sh.status === 'fulfilled') {
      for (const item of sh.value.items ?? []) {
        next.push({
          id: `sh-${item.id}`,
          layer: 'SHELTER',
          title:
            item.nameTranslations[locale] ?? item.nameTranslations['en'] ?? item.addressText,
          subtitle: item.addressText,
          latitude: item.location.lat,
          longitude: item.location.lng,
          status: item.operationalStatus
        });
      }
    }

    setMarkers(next);
    setLoading(false);
  }, [session, includeSimulated, canReadSim, selectedRegionId, locale]);

  useEffect(() => {
    void loadMapData();
  }, [loadMapData]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          {canReadSim && (
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={includeSimulated}
                onChange={(e) => setIncludeSimulated(e.target.checked)}
              />
              Include [SIMULATED] markers
            </label>
          )}
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void loadMapData()}
          disabled={loading}
        >
          {loading ? 'Refreshing Map...' : 'Refresh Map Layers'}
        </Button>
      </div>

      <OperationsMap
        title="Coordinator Geographic Operations Map"
        markers={markers}
        enabledLayers={['DISTRESS', 'SHELTER']}
      />
    </div>
  );
}

export function CoordinatorAnalyticsView() {
  const { session } = useAuth();
  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    setLoading(true);
    setErrorMsg(null);
    void apiRequest<unknown>('/analytics/overview?includeSimulated=false')
      .then((res) => {
        const parsed = AnalyticsOverviewResponseSchema.safeParse(res);
        if (parsed.success) {
          setOverview(parsed.data);
        }
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load analytics.');
      })
      .finally(() => setLoading(false));
  }, [session]);

  const totals = overview?.totals;

  return (
    <div className="space-y-5">
      {errorMsg && <AlertBanner tone="warning" title="Analytics" description={errorMsg} />}

      <div className="grid gap-5 xl:grid-cols-2">
        <BarChart
          title="Operational Volume (Real Non-Simulated Data)"
          loading={loading}
          data={
            totals
              ? [
                  { label: 'Distress Requests', value: totals.distressTotal, colorClass: 'bg-rose-600' },
                  { label: 'Total Incidents', value: totals.incidentsTotal, colorClass: 'bg-amber-500' },
                  { label: 'Published Alerts', value: totals.alertsPublished, colorClass: 'bg-indigo-600' },
                  { label: 'Active Assignments', value: totals.assignmentsActive, colorClass: 'bg-emerald-600' }
                ]
              : []
          }
        />
        <DonutChart
          title="Incident Lifecycle Split"
          loading={loading}
          data={
            totals
              ? [
                  { label: 'Active Incidents', value: totals.incidentsActive, color: '#f59e0b' },
                  { label: 'Closed Incidents', value: totals.incidentsClosed, color: '#10b981' }
                ]
              : []
          }
        />
      </div>

      <AnalyticsOverviewPanel />
    </div>
  );
}
