import React, { useCallback, useEffect, useState } from 'react';
import {
  AnalyticsOverviewResponseSchema,
  PERMISSION_CODES,
  type AnalyticsOverviewResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export function AnalyticsOverviewPanel() {
  const { t } = useI18n();
  const { session } = useAuth();
  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canViewAnalytics = Boolean(
    session &&
      (session.permissions.includes(PERMISSION_CODES.ANALYTICS_READ_REGION) ||
        session.permissions.includes(PERMISSION_CODES.ANALYTICS_READ_PLATFORM))
  );
  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));

  const loadAnalytics = useCallback(async () => {
    if (!session || !canViewAnalytics) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const sim = includeSimulated && canReadSim ? 'true' : 'false';
      const res = await apiRequest<unknown>(
        `/analytics/overview?includeSimulated=${sim}`
      );
      const parsed = AnalyticsOverviewResponseSchema.safeParse(res);
      if (parsed.success) {
        setOverview(parsed.data);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Analytics fetch failed.');
    } finally {
      setLoading(false);
    }
  }, [session, canViewAnalytics, includeSimulated, canReadSim]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  if (!session || !canViewAnalytics) return null;

  return (
    <section
      aria-labelledby="analytics-heading"
      className="rounded-xl border border-indigo-200 bg-white p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="analytics-heading" className="text-lg font-bold text-slate-900">
          {t('analytics.heading')}
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {canReadSim ? (
            <label className="inline-flex items-center gap-1.5 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={includeSimulated}
                onChange={(e) => setIncludeSimulated(e.target.checked)}
              />
              {t('alerts.includeSimulatedToggle')}
            </label>
          ) : null}
          <Button variant="secondary" disabled={loading} onClick={() => void loadAnalytics()}>
            Refresh Analytics
          </Button>
        </div>
      </div>

      {errorMsg ? <AlertBanner tone="warning" title={t('analytics.heading')} description={errorMsg} /> : null}

      {overview ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded border border-slate-200 p-3">
              <div className="text-slate-600">Open Distress / People</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {overview.totals.distressOpen} / {overview.totals.affectedPeopleOpen}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3">
              <div className="text-slate-600">Active Incidents (P1)</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {overview.totals.incidentsActive} ({overview.totals.p1CriticalActive})
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3">
              <div className="text-slate-600">Resources (Avail / Busy)</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {overview.totals.resourcesAvailable} / {overview.totals.resourcesAssigned}
              </div>
            </div>
            <div className="rounded border border-slate-200 p-3">
              <div className="text-slate-600">Active Tasks / Conflicts</div>
              <div className="mt-1 text-lg font-bold text-slate-900">
                {overview.totals.assignmentsActive} / {overview.totals.preservedConflictsPending}
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            {overview.regions.map((r) => (
              <div key={`${r.regionId}:${String(r.isSimulated)}`} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2.5">
                <div className="flex items-center gap-2">
                  {r.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}
                  <span className="font-bold text-slate-900">
                    {r.regionNameEn} ({r.regionCode})
                  </span>
                </div>
                <span className="text-slate-700">
                  Distress {r.distressOpen}/{r.distressTotal} • Incidents {r.incidentsActive}/{r.incidentsTotal} •
                  Alerts {r.alertsPublished}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

export default AnalyticsOverviewPanel;
