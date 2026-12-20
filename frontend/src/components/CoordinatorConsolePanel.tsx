import React, { useCallback, useEffect, useState } from 'react';
import {
  ALLOWED_INCIDENT_STATUS_TRANSITIONS,
  INCIDENT_HAZARD_CATEGORIES,
  PERMISSION_CODES,
  PRIORITY_BANDS,
  type CoordinatorDistressDetail,
  type DistressCreateResponse,
  type DuplicateSuggestionItem,
  type IncidentHazardCategory,
  type IncidentMutationAck,
  type IncidentStatus,
  type IncidentSummary,
  type PriorityBand,
  type RevokeTokenResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface CoordinatorConsolePanelProps {
  selectedRegionId: string;
}

const TERMINAL_INCIDENT_STATUSES = new Set<IncidentStatus>([
  'CLOSED',
  'INVALID',
  'DUPLICATE_CLOSED'
]);

export function CoordinatorConsolePanel({ selectedRegionId }: CoordinatorConsolePanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [distressList, setDistressList] = useState<CoordinatorDistressDetail[]>([]);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(true);
  const [selectedDistressIds, setSelectedDistressIds] = useState<string[]>([]);
  const [incidentTitle, setIncidentTitle] = useState('');
  const [hazardCategory, setHazardCategory] = useState<IncidentHazardCategory>('FLOOD');
  const [incidentIsSim, setIncidentIsSim] = useState(false);

  const [simAddress, setSimAddress] = useState('[SIMULATED] Drill Zone A');
  const [simDistrictId, setSimDistrictId] = useState('');
  const [simReceipt, setSimReceipt] = useState<DistressCreateResponse | null>(null);
  const [reissuedNotice, setReissuedNotice] = useState<string | null>(null);
  const [suggestionsByIncident, setSuggestionsByIncident] = useState<
    Record<string, DuplicateSuggestionItem[]>
  >({});
  const [linkRequestByIncident, setLinkRequestByIncident] = useState<Record<string, string>>({});
  const [unlinkReasonByIncident, setUnlinkReasonByIncident] = useState<Record<string, string>>({});
  const [overrideScoreByIncident, setOverrideScoreByIncident] = useState<Record<string, number>>({});
  const [overrideBandByIncident, setOverrideBandByIncident] = useState<Record<string, PriorityBand>>({});
  const [overrideReasonByIncident, setOverrideReasonByIncident] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const canReadDistress = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.DISTRESS_READ_REGION)
  );
  const canVerifyDistress = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.DISTRESS_VERIFY_REGION)
  );
  const canManageIncidents = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.INCIDENTS_MANAGE_REGION)
  );
  const canOverridePriority = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.INCIDENTS_OVERRIDE_PRIORITY)
  );
  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));
  const canCreateSim = Boolean(
    session &&
      session.role === 'COORDINATOR' &&
      session.permissions.includes(PERMISSION_CODES.SIMULATION_CREATE)
  );

  const loadData = useCallback(async () => {
    if (!session || session.role !== 'COORDINATOR') return;
    setLoading(true);
    setErrorMsg(null);
    const simParam = includeSimulated && canReadSim ? 'true' : 'false';
    try {
      if (canReadDistress) {
        const dRes = await apiRequest<{ items: CoordinatorDistressDetail[] }>(
          `/coordinator/distress-requests?includeSimulated=${simParam}`
        );
        setDistressList(dRes.items ?? []);
        if (!simDistrictId && dRes.items?.[0]?.districtId) {
          setSimDistrictId(dRes.items[0].districtId);
        }
      }
      if (canManageIncidents) {
        const iRes = await apiRequest<{ items: IncidentSummary[] }>(
          `/incidents?includeSimulated=${simParam}`
        );
        setIncidents(iRes.items ?? []);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading coordinator data.'
      );
    } finally {
      setLoading(false);
    }
  }, [session, includeSimulated, canReadSim, canReadDistress, canManageIncidents, simDistrictId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!session || session.role !== 'COORDINATOR' || (!canReadDistress && !canManageIncidents)) {
    return null;
  }

  const toggleDistressSelection = (id: string) => {
    setSelectedDistressIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreateSimulatedDistress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreateSim) return;
    setBusyAction(true);
    setErrorMsg(null);
    setSimReceipt(null);
    const regionId = selectedRegionId || session.regionIds[0] || '';
    const subId = crypto.randomUUID();
    try {
      const created = await apiRequest<DistressCreateResponse>(
        '/coordinator/distress-requests/simulated',
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          headers: { 'Idempotency-Key': subId },
          body: {
            clientSubmissionId: subId,
            regionId,
            districtId: simDistrictId,
            isSimulated: true,
            categoryCode: 'EVACUATION',
            affectedCount: 3,
            urgencyLevel: 'HIGH',
            addressText: simAddress.trim()
          }
        }
      );
      setSimReceipt(created);
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Simulation create failed.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageIncidents || selectedDistressIds.length === 0) return;
    if (incidentTitle.trim().length < 4) {
      setErrorMsg('Incident title must be at least 4 characters.');
      return;
    }
    const first = distressList.find((d) => d.id === selectedDistressIds[0]);
    if (!first) return;
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const created = await apiRequest<IncidentSummary | IncidentMutationAck>('/incidents', {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {
          regionId: first.regionId,
          districtId: first.districtId,
          title: incidentTitle.trim(),
          hazardCategory,
          isSimulated: incidentIsSim,
          distressRequestIds: selectedDistressIds
        }
      });
      setIncidentTitle('');
      setSelectedDistressIds([]);
      setActionMsg(`Incident ${created.id.slice(0, 8)} created (${created.status}).`);
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Incident create failed.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeReissue = async (requestId: string) => {
    if (!canVerifyDistress) return;
    setBusyAction(true);
    setErrorMsg(null);
    setReissuedNotice(null);
    try {
      const res = await apiRequest<RevokeTokenResponse>(
        `/coordinator/distress-requests/${requestId}/revoke-token`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          body: { reissue: true, reason: 'Coordinator manual replacement' }
        }
      );
      setReissuedNotice(
        res.newTrackingSecret
          ? `One-time replacement secret for ${requestId.slice(0, 8)}: ${res.newTrackingSecret}`
          : `Token revoked for ${requestId.slice(0, 8)}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Revoke failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleVerifyIncident = async (inc: IncidentSummary) => {
    if (!canManageIncidents || TERMINAL_INCIDENT_STATUSES.has(inc.status)) return;
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const verified = await apiRequest<IncidentSummary | IncidentMutationAck>(
        `/incidents/${inc.id}/verify`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          body: { verificationMethod: 'FIELD_CALL', notes: 'Verified via coordinator desk' }
        }
      );
      setActionMsg(`Incident ${inc.incidentCode} verified (${verified.status}).`);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Verify failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStatusPatch = async (inc: IncidentSummary, status: IncidentStatus) => {
    if (!canManageIncidents) return;
    const allowed = ALLOWED_INCIDENT_STATUS_TRANSITIONS[inc.status];
    if (!allowed.includes(status)) {
      setErrorMsg(`Invalid transition: ${inc.status} -> ${status} is not permitted.`);
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const updated = await apiRequest<IncidentSummary | IncidentMutationAck>(
        `/incidents/${inc.id}/status`,
        {
          method: 'PATCH',
          csrfToken: session.csrfToken,
          body: { status, version: inc.version }
        }
      );
      setActionMsg(`Incident ${inc.incidentCode} moved to ${updated.status} (v${updated.version}).`);
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Status patch failed.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleLinkRequest = async (inc: IncidentSummary) => {
    if (!canManageIncidents || TERMINAL_INCIDENT_STATUSES.has(inc.status)) return;
    const targetRequestId = linkRequestByIncident[inc.id]?.trim() ?? '';
    if (!targetRequestId) {
      setErrorMsg('Select a distress request to link.');
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<{ message: string }>(`/incidents/${inc.id}/requests`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: { distressRequestId: targetRequestId }
      });
      setActionMsg(res.message);
      setLinkRequestByIncident((prev) => ({ ...prev, [inc.id]: '' }));
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Link failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnlinkRequest = async (inc: IncidentSummary, distressRequestId: string) => {
    if (!canManageIncidents) return;
    const reason = (unlinkReasonByIncident[inc.id] ?? '').trim();
    if (reason.length < 5) {
      setErrorMsg('Unlink reason must be at least 5 characters.');
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/incidents/${inc.id}/requests/${distressRequestId}`,
        {
          method: 'DELETE',
          csrfToken: session.csrfToken,
          body: { reason }
        }
      );
      setActionMsg(res.message);
      setUnlinkReasonByIncident((prev) => ({ ...prev, [inc.id]: '' }));
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Unlink failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePriorityOverride = async (inc: IncidentSummary) => {
    if (!canOverridePriority || TERMINAL_INCIDENT_STATUSES.has(inc.status)) return;
    const reason = (overrideReasonByIncident[inc.id] ?? '').trim();
    if (reason.length < 5) {
      setErrorMsg('Priority override reason must be at least 5 characters.');
      return;
    }
    const band = overrideBandByIncident[inc.id] ?? inc.priorityBand;
    const score = overrideScoreByIncident[inc.id] ?? 75;
    setBusyAction(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<IncidentSummary | IncidentMutationAck>(
        `/incidents/${inc.id}/priority-review`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          body: {
            overrideScore: Math.min(100, Math.max(0, Number(score) || 0)),
            overrideBand: band,
            overrideReason: reason
          }
        }
      );
      setActionMsg(
        'priorityBand' in res
          ? `Incident ${inc.incidentCode} priority set to ${res.priorityBand} (${res.effectivePriorityScore ?? score}, v${res.version}).`
          : `Incident ${inc.incidentCode} priority updated (v${res.version}).`
      );
      setOverrideReasonByIncident((prev) => ({ ...prev, [inc.id]: '' }));
      await loadData();
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError
          ? `${err.code}: ${err.message}`
          : 'Priority override failed.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleFetchSuggestions = async (inc: IncidentSummary) => {
    setBusyAction(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ items: DuplicateSuggestionItem[] }>(
        `/incidents/${inc.id}/duplicate-suggestions?includeSimulated=${includeSimulated && canReadSim ? 'true' : 'false'}`
      );
      setSuggestionsByIncident((prev) => ({ ...prev, [inc.id]: res.items ?? [] }));
    } catch (err) {
      setErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Suggestions failed.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <section
      aria-labelledby="coord-incidents-heading"
      className="rounded-xl border border-indigo-200 bg-white p-5 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="coord-incidents-heading" className="text-lg font-bold text-slate-900">
          {t('incidents.coordinatorHeading')}
        </h2>
        <div className="flex items-center gap-3">
          {loading || busyAction ? (
            <span className="text-xs font-medium text-indigo-700" role="status">
              Syncing...
            </span>
          ) : null}
          {canReadSim ? (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={includeSimulated}
                onChange={(e) => setIncludeSimulated(e.target.checked)}
              />
              {t('alerts.includeSimulatedToggle')}
            </label>
          ) : null}
        </div>
      </div>

      {errorMsg ? <AlertBanner tone="warning" title="Coordinator Console" description={errorMsg} /> : null}
      {actionMsg ? <AlertBanner tone="info" title={t('status.serverConfirmed')} description={actionMsg} /> : null}
      {reissuedNotice ? <AlertBanner tone="info" title="Guest Secret Reissued" description={reissuedNotice} /> : null}

      {canCreateSim ? (
        <form onSubmit={(e) => void handleCreateSimulatedDistress(e)} className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
            <span className="text-xs font-bold text-amber-950">Create Simulated Distress Drill</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={simDistrictId}
              onChange={(e) => setSimDistrictId(e.target.value)}
              placeholder="District UUID"
              className="min-h-[40px] rounded border border-amber-300 bg-white px-2 text-xs font-mono"
              required
            />
            <input
              type="text"
              value={simAddress}
              onChange={(e) => setSimAddress(e.target.value)}
              placeholder="[SIMULATED] Address"
              className="min-h-[40px] rounded border border-amber-300 bg-white px-2 text-xs"
              required
            />
          </div>
          <Button type="submit" variant="secondary" disabled={busyAction}>
            Submit [SIMULATED] Drill Request
          </Button>
          {simReceipt ? (
            <p className="text-xs font-mono text-amber-950">
              {t('status.simulatedBadge')} {simReceipt.referenceCode} / {simReceipt.trackingSecret}
            </p>
          ) : null}
        </form>
      ) : null}

      {canReadDistress ? (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Regional Distress Queue ({distressList.length})</h3>
          {distressList.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2 text-xs">
              <label className="inline-flex items-center gap-2 font-medium text-slate-900">
                <input
                  type="checkbox"
                  checked={selectedDistressIds.includes(d.id)}
                  onChange={() => toggleDistressSelection(d.id)}
                />
                {d.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}
                <span className="font-mono font-bold">{d.referenceCode}</span>
                <span>
                  {d.categoryCode} • {d.effectiveUrgencyLevel} • Count {d.effectiveAffectedCount} • {d.status}
                </span>
              </label>
              {canVerifyDistress ? (
                <Button variant="secondary" disabled={busyAction} onClick={() => void handleRevokeReissue(d.id)}>
                  Revoke &amp; Reissue Secret
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {canManageIncidents ? (
        <>
          <form onSubmit={(e) => void handleCreateIncident(e)} className="rounded-lg border border-slate-200 p-3 space-y-2">
            <h3 className="text-sm font-bold text-slate-900">{t('incidents.createAction')}</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                minLength={4}
                value={incidentTitle}
                onChange={(e) => setIncidentTitle(e.target.value)}
                placeholder="Incident operational title"
                className="min-h-[40px] rounded border border-slate-300 px-2 text-xs sm:col-span-2"
                required
              />
              <select
                value={hazardCategory}
                onChange={(e) => setHazardCategory(e.target.value as IncidentHazardCategory)}
                className="min-h-[40px] rounded border border-slate-300 bg-white px-2 text-xs"
              >
                {INCIDENT_HAZARD_CATEGORIES.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </div>
            {canCreateSim ? (
              <label className="inline-flex items-center gap-2 text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={incidentIsSim}
                  onChange={(e) => setIncidentIsSim(e.target.checked)}
                />
                {t('status.simulatedBadge')} Exercise Incident
              </label>
            ) : null}
            <div>
              <Button type="submit" disabled={busyAction || selectedDistressIds.length === 0}>
                {t('incidents.createAction')} ({selectedDistressIds.length})
              </Button>
            </div>
          </form>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Active Regional Incidents ({incidents.length})</h3>
            {incidents.map((inc) => {
              const permittedTransitions = ALLOWED_INCIDENT_STATUS_TRANSITIONS[inc.status];
              const isTerminal = TERMINAL_INCIDENT_STATUSES.has(inc.status);
              const linkableRequests = distressList.filter(
                (d) =>
                  d.regionId === inc.regionId &&
                  d.isSimulated === inc.isSimulated &&
                  !d.activeIncidentId &&
                  d.status !== 'CLOSED' &&
                  d.status !== 'DUPLICATE_CLOSED'
              );
              const linkedRequests = distressList.filter((d) => d.activeIncidentId === inc.id);

              return (
                <div key={inc.id} className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {inc.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}
                      <span className="font-mono font-bold text-slate-900">{inc.incidentCode}</span>
                      <span className="font-semibold text-slate-900">{inc.title}</span>
                      <span className="text-slate-600">
                        {inc.hazardCategory} • {inc.priorityBand} • v{inc.version}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">ID: {inc.id}</span>
                    </div>
                    <StatusBadge variant="SERVER_CONFIRMED" label={inc.status} />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {inc.status === 'OPEN' ? (
                      <Button variant="secondary" disabled={busyAction} onClick={() => void handleVerifyIncident(inc)}>
                        {t('incidents.verifyAction')}
                      </Button>
                    ) : null}
                    {permittedTransitions.map((nextSt) => (
                      <Button
                        key={nextSt}
                        variant="secondary"
                        disabled={busyAction}
                        onClick={() => void handleStatusPatch(inc, nextSt)}
                      >
                        {nextSt === 'IN_PROGRESS' && inc.status === 'RESOLVED' ? 'Reopen (IN_PROGRESS)' : nextSt}
                      </Button>
                    ))}
                    <Button variant="secondary" disabled={busyAction} onClick={() => void handleFetchSuggestions(inc)}>
                      Duplicate Check
                    </Button>
                  </div>

                  {canOverridePriority && !isTerminal ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                      <select
                        aria-label={`Priority band override for ${inc.incidentCode}`}
                        value={overrideBandByIncident[inc.id] ?? inc.priorityBand}
                        onChange={(e) =>
                          setOverrideBandByIncident((prev) => ({
                            ...prev,
                            [inc.id]: e.target.value as PriorityBand
                          }))
                        }
                        className="min-h-[36px] rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        {PRIORITY_BANDS.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        aria-label={`Priority score override for ${inc.incidentCode}`}
                        value={overrideScoreByIncident[inc.id] ?? 75}
                        onChange={(e) =>
                          setOverrideScoreByIncident((prev) => ({
                            ...prev,
                            [inc.id]: Number(e.target.value)
                          }))
                        }
                        className="min-h-[36px] w-20 rounded border border-slate-300 px-2 text-xs"
                      />
                      <input
                        type="text"
                        aria-label={`Priority override reason for ${inc.incidentCode}`}
                        value={overrideReasonByIncident[inc.id] ?? ''}
                        onChange={(e) =>
                          setOverrideReasonByIncident((prev) => ({ ...prev, [inc.id]: e.target.value }))
                        }
                        placeholder="Override reason (>=5 chars)"
                        className="min-h-[36px] min-w-[180px] flex-1 rounded border border-slate-300 px-2 text-xs"
                      />
                      <Button variant="secondary" disabled={busyAction} onClick={() => void handlePriorityOverride(inc)}>
                        {t('incidents.priorityOverrideAction')}
                      </Button>
                    </div>
                  ) : null}

                  {!isTerminal && linkableRequests.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                      <select
                        aria-label={`Select distress request to link to ${inc.incidentCode}`}
                        value={linkRequestByIncident[inc.id] ?? ''}
                        onChange={(e) =>
                          setLinkRequestByIncident((prev) => ({ ...prev, [inc.id]: e.target.value }))
                        }
                        className="min-h-[36px] rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        <option value="">Link distress request...</option>
                        {linkableRequests.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.referenceCode} ({d.categoryCode})
                          </option>
                        ))}
                      </select>
                      <Button variant="secondary" disabled={busyAction} onClick={() => void handleLinkRequest(inc)}>
                        Link Request
                      </Button>
                    </div>
                  ) : null}

                  {linkedRequests.length > 0 ? (
                    <div className="space-y-1 border-t border-slate-100 pt-2">
                      <input
                        type="text"
                        aria-label={`Unlink reason for ${inc.incidentCode}`}
                        value={unlinkReasonByIncident[inc.id] ?? ''}
                        onChange={(e) =>
                          setUnlinkReasonByIncident((prev) => ({ ...prev, [inc.id]: e.target.value }))
                        }
                        placeholder="Reason to unlink household (>=5 chars)"
                        className="min-h-[36px] w-full rounded border border-slate-300 px-2 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        {linkedRequests.map((lr) => (
                          <Button
                            key={lr.id}
                            variant="secondary"
                            disabled={busyAction}
                            onClick={() => void handleUnlinkRequest(inc, lr.id)}
                          >
                            Unlink {lr.referenceCode}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {suggestionsByIncident[inc.id] ? (
                    <div className="text-xs text-slate-700">
                      Suggestions:{' '}
                      {suggestionsByIncident[inc.id]!.length === 0
                        ? 'None nearby'
                        : suggestionsByIncident[inc.id]!
                            .map((s) => `${s.relatedIncidentCode ?? s.relatedIncidentId.slice(0, 8)} (${Math.round(s.similarityScore * 100)}%)`)
                            .join(', ')}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      ) : null}
    </section>
  );
}

export default CoordinatorConsolePanel;
