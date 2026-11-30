import React, { useCallback, useEffect, useState } from 'react';
import {
  COMPLETION_HOUSEHOLD_OUTCOME_STATUSES,
  PERMISSION_CODES,
  type AssignmentSummary,
  type HouseholdOutcomeStatus
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import {
  enqueueResponderOutboxItem,
  listResponderOutboxItems,
  loadResponderActiveTasks,
  purgeAllResponderOfflineData,
  purgeResponderTaskCache,
  removeResponderOutboxItem,
  saveResponderActiveTasks,
  type QueuedResponderOutboxItem
} from '../offline/orbitraOfflineDb.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface ResponderTasksPanelProps {
  isOnline: boolean;
  syncEpoch?: number;
  onResponderOutboxCountChange?: (count: number) => void;
}

export function ResponderTasksPanel({
  isOnline,
  syncEpoch = 0,
  onResponderOutboxCountChange
}: ResponderTasksPanelProps) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [tasks, setTasks] = useState<AssignmentSummary[]>([]);
  const [outbox, setOutbox] = useState<QueuedResponderOutboxItem[]>([]);
  const [cachedSyncedAt, setCachedSyncedAt] = useState<string | null>(null);
  const [noteByAsn, setNoteByAsn] = useState<Record<string, string>>({});
  const [summaryByAsn, setSummaryByAsn] = useState<Record<string, string>>({});
  const [outcomesByAsnReq, setOutcomesByAsnReq] = useState<
    Record<string, Exclude<HouseholdOutcomeStatus, 'PENDING'>>
  >({});
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isEligibleResponder = Boolean(
    session &&
      session.permissions.includes(PERMISSION_CODES.ASSIGNMENTS_EXECUTE_ASSIGNED) &&
      (session.role === 'FIELD_RESPONDER' ||
        (session.role === 'VOLUNTEER' && session.volunteerVerificationStatus === 'VERIFIED'))
  );

  const refreshOutbox = useCallback(async () => {
    const items = await listResponderOutboxItems();
    setOutbox(items);
    onResponderOutboxCountChange?.(items.length);
    return items;
  }, [onResponderOutboxCountChange]);

  const loadTasks = useCallback(async () => {
    if (!session || !isEligibleResponder) {
      await purgeAllResponderOfflineData();
      setTasks([]);
      setOutbox([]);
      onResponderOutboxCountChange?.(0);
      return;
    }
    try {
      const res = await apiRequest<{ items: AssignmentSummary[] }>('/assignments');
      const activeRealOnly = (res.items ?? []).filter((a) => !a.isSimulated);
      setTasks(activeRealOnly);
      const syncedAt = await saveResponderActiveTasks(session.userId, activeRealOnly);
      setCachedSyncedAt(syncedAt);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
        await purgeAllResponderOfflineData();
        setTasks([]);
        setErrorMsg(`${err.code}: ${err.message}`);
        return;
      }
      const cached = await loadResponderActiveTasks(session.userId);
      if (cached) {
        setTasks(cached.tasks);
        setCachedSyncedAt(cached.syncedAtIso);
      }
    }
    await refreshOutbox();
  }, [session, isEligibleResponder, refreshOutbox, onResponderOutboxCountChange]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const syncResponderOutbox = useCallback(async () => {
    if (!session || !isEligibleResponder || !isOnline) return;
    const queued = await listResponderOutboxItems();
    if (queued.length === 0) return;

    for (const item of queued) {
      if (item.syncStatus === 'CONFLICT_PRESERVED' || item.syncStatus === 'ACTION_REQUIRED') {
        continue;
      }
      try {
        await apiRequest(`/assignments/${item.assignmentId}/field-updates`, {
          method: 'POST',
          csrfToken: session.csrfToken,
          headers: { 'Idempotency-Key': item.clientUpdateId },
          body: item.payload
        });
        await removeResponderOutboxItem(item.clientUpdateId);
        setActionMsg(`Synchronized offline field update for task ${item.assignmentId.slice(0, 8)}.`);
      } catch (err) {
        if (err instanceof ApiRequestError && (err.status === 401 || err.status === 403)) {
          await purgeAllResponderOfflineData();
          setTasks([]);
          setErrorMsg(`${err.code}: Session unauthorized; cached responder task PII purged.`);
          break;
        }
        if (
          err instanceof ApiRequestError &&
          err.status === 409 &&
          err.code === 'OFFLINE_ASSIGNMENT_STALE_CONFLICT'
        ) {
          await enqueueResponderOutboxItem({
            ...item,
            syncStatus: 'CONFLICT_PRESERVED',
            lastError: err.message
          });
          await purgeResponderTaskCache(item.assignmentId);
          setConflictBanner(t('responder.conflictPurgeNotice'));
        } else if (err instanceof ApiRequestError && !err.retryable) {
          await enqueueResponderOutboxItem({
            ...item,
            syncStatus: 'ACTION_REQUIRED',
            lastError: `${err.code}: ${err.message}`
          });
        }
      }
    }
    await refreshOutbox();
    await loadTasks();
  }, [session, isEligibleResponder, isOnline, refreshOutbox, loadTasks, t]);

  useEffect(() => {
    if (!isOnline || !isEligibleResponder) return;
    void syncResponderOutbox();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void syncResponderOutbox();
      }
    };
    window.addEventListener('online', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('online', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isOnline, isEligibleResponder, syncEpoch, syncResponderOutbox]);

  if (!session || !isEligibleResponder) {
    return null;
  }

  const handleTransition = async (
    asn: AssignmentSummary,
    path: 'accept' | 'decline' | 'status'
  ) => {
    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const updated = await apiRequest<AssignmentSummary>(
        `/assignments/${asn.id}/${path}`,
        {
          method: path === 'status' ? 'PATCH' : 'POST',
          csrfToken: session.csrfToken,
          body: path === 'status' ? { status: 'IN_PROGRESS', version: asn.version } : { version: asn.version }
        }
      );
      if (path === 'decline') {
        await purgeResponderTaskCache(asn.id);
      }
      setActionMsg(`Task ${asn.id.slice(0, 8)} moved to ${updated.status}.`);
      await loadTasks();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'OFFLINE_ASSIGNMENT_STALE_CONFLICT') {
        await purgeResponderTaskCache(asn.id);
        setConflictBanner(t('responder.conflictPurgeNotice'));
        await loadTasks();
      } else {
        setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Transition failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFieldUpdateSubmit = async (e: React.FormEvent, asn: AssignmentSummary) => {
    e.preventDefault();
    const note = (noteByAsn[asn.id] ?? '').trim();
    if (note.length < 2) {
      setErrorMsg('Field update note must be at least 2 characters.');
      return;
    }
    const clientUpdateId = crypto.randomUUID();
    const payload = {
      clientUpdateId,
      reportedStatus: (asn.status === 'ACCEPTED' ? 'IN_PROGRESS' : asn.status) as 'ACCEPTED' | 'IN_PROGRESS',
      progressNote: note,
      clientRecordedAt: new Date().toISOString()
    };

    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);

    if (!isOnline) {
      await enqueueResponderOutboxItem({
        clientUpdateId,
        assignmentId: asn.id,
        payload,
        queuedAtIso: new Date().toISOString(),
        syncStatus: 'QUEUED'
      });
      setNoteByAsn((prev) => ({ ...prev, [asn.id]: '' }));
      setActionMsg('Field update saved locally — NOT yet synchronized.');
      await refreshOutbox();
      setBusy(false);
      return;
    }

    try {
      const res = await apiRequest<{ fieldUpdateId: string; syncConflictStatus: string }>(
        `/assignments/${asn.id}/field-updates`,
        {
          method: 'POST',
          csrfToken: session.csrfToken,
          headers: { 'Idempotency-Key': clientUpdateId },
          body: payload
        }
      );
      setNoteByAsn((prev) => ({ ...prev, [asn.id]: '' }));
      setActionMsg(`Field update ${res.fieldUpdateId.slice(0, 8)} confirmed.`);
      await loadTasks();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'OFFLINE_ASSIGNMENT_STALE_CONFLICT') {
        await purgeResponderTaskCache(asn.id);
        setConflictBanner(t('responder.conflictPurgeNotice'));
        await loadTasks();
      } else if (!(err instanceof ApiRequestError) || err.retryable) {
        await enqueueResponderOutboxItem({
          clientUpdateId,
          assignmentId: asn.id,
          payload,
          queuedAtIso: new Date().toISOString(),
          syncStatus: 'QUEUED'
        });
        setNoteByAsn((prev) => ({ ...prev, [asn.id]: '' }));
        setActionMsg('Network interruption; field update queued locally for retry.');
        await refreshOutbox();
      } else {
        setErrorMsg(`${err.code}: ${err.message}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async (e: React.FormEvent, asn: AssignmentSummary) => {
    e.preventDefault();
    const summary = (summaryByAsn[asn.id] ?? '').trim();
    const targets = asn.householdTargets ?? [];
    if (summary.length < 5 || targets.length === 0) {
      setErrorMsg('Completion summary (>= 5 chars) and household outcomes are required.');
      return;
    }
    const householdOutcomes = targets.map((ht) => ({
      distressRequestId: ht.distressRequestId,
      outcomeStatus: outcomesByAsnReq[`${asn.id}:${ht.distressRequestId}`] ?? 'ASSISTED'
    }));

    setBusy(true);
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const completed = await apiRequest<AssignmentSummary>(`/assignments/${asn.id}/complete`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: {
          version: asn.version,
          summary,
          householdOutcomes
        }
      });
      await purgeResponderTaskCache(asn.id);
      setActionMsg(`Assignment ${completed.id.slice(0, 8)} completed; task cache purged.`);
      await loadTasks();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'OFFLINE_ASSIGNMENT_STALE_CONFLICT') {
        await purgeResponderTaskCache(asn.id);
        setConflictBanner(t('responder.conflictPurgeNotice'));
        await loadTasks();
      } else {
        setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Completion failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="responder-tasks-heading"
      className="rounded-xl border border-sky-200 bg-white p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="responder-tasks-heading" className="text-lg font-bold text-slate-900">
          {t('responder.heading')} ({tasks.length})
        </h2>
        <div className="flex items-center gap-2 text-xs text-slate-600">
          {cachedSyncedAt ? <span>Cached: {new Date(cachedSyncedAt).toLocaleTimeString()}</span> : null}
          {outbox.length > 0 && isOnline ? (
            <Button variant="secondary" disabled={busy} onClick={() => void syncResponderOutbox()}>
              {t('offline.syncNowAction')} ({outbox.length})
            </Button>
          ) : null}
        </div>
      </div>

      {conflictBanner ? <AlertBanner tone="warning" title="Offline Conflict (RDM-03)" description={conflictBanner} /> : null}
      {errorMsg ? <AlertBanner tone="warning" title={t('responder.heading')} description={errorMsg} /> : null}
      {actionMsg ? <AlertBanner tone="info" title={t('status.serverConfirmed')} description={actionMsg} /> : null}

      {outbox.length > 0 ? (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs space-y-1">
          <p className="font-semibold text-amber-950">{t('status.localOnlyBanner')}</p>
          {outbox.map((item) => (
            <div key={item.clientUpdateId}>
              [{item.syncStatus}] Task {item.assignmentId.slice(0, 8)} — {item.payload.progressNote}
              {item.lastError ? ` (${item.lastError})` : ''}
            </div>
          ))}
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <p className="text-sm text-slate-600">No active field assignments assigned.</p>
      ) : (
        <div className="space-y-4">
          {tasks.map((asn) => (
            <div key={asn.id} className="rounded-lg border border-slate-200 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-slate-900">{asn.id.slice(0, 8)}</span>
                  <span className="ml-2 text-slate-600">
                    {asn.priorityBand} • v{asn.version}
                  </span>
                </div>
                <StatusBadge variant="SERVER_CONFIRMED" label={asn.status} />
              </div>
              <p className="text-slate-800">{asn.instructions}</p>

              <div className="flex flex-wrap gap-2">
                {asn.status === 'ASSIGNED' ? (
                  <>
                    <Button disabled={busy} onClick={() => void handleTransition(asn, 'accept')}>
                      {t('responder.acceptAction')}
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void handleTransition(asn, 'decline')}>
                      {t('responder.declineAction')}
                    </Button>
                  </>
                ) : null}
                {asn.status === 'ACCEPTED' ? (
                  <Button disabled={busy} onClick={() => void handleTransition(asn, 'status')}>
                    {t('responder.startAction')}
                  </Button>
                ) : null}
              </div>

              {asn.householdTargets && asn.householdTargets.length > 0 ? (
                <div className="rounded bg-slate-50 p-2 space-y-1">
                  <p className="font-semibold text-slate-900">Assigned Household Targets (Active Scope Only):</p>
                  {asn.householdTargets.map((ht) => (
                    <div key={ht.distressRequestId} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="font-mono font-semibold">{ht.referenceCode}</span> • {ht.categoryCode} •{' '}
                        {ht.effectiveUrgencyLevel} ({ht.effectiveAffectedCount} people) — {ht.locationSummary}
                      </span>
                      <select
                        aria-label={`Outcome for ${ht.referenceCode}`}
                        value={outcomesByAsnReq[`${asn.id}:${ht.distressRequestId}`] ?? 'ASSISTED'}
                        onChange={(e) =>
                          setOutcomesByAsnReq((prev) => ({
                            ...prev,
                            [`${asn.id}:${ht.distressRequestId}`]: e.target.value as Exclude<
                              HouseholdOutcomeStatus,
                              'PENDING'
                            >
                          }))
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1"
                      >
                        {COMPLETION_HOUSEHOLD_OUTCOME_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              ) : null}

              <form onSubmit={(e) => void handleFieldUpdateSubmit(e, asn)} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  aria-label={`Field progress note for ${asn.id.slice(0, 8)}`}
                  value={noteByAsn[asn.id] ?? ''}
                  onChange={(e) => setNoteByAsn((prev) => ({ ...prev, [asn.id]: e.target.value }))}
                  placeholder="Field progress update..."
                  className="min-h-[38px] flex-1 rounded border border-slate-300 px-2"
                />
                <Button type="submit" variant="secondary" disabled={busy}>
                  {t('responder.sendUpdateAction')}
                </Button>
              </form>

              {(asn.status === 'ACCEPTED' || asn.status === 'IN_PROGRESS') ? (
                <form onSubmit={(e) => void handleComplete(e, asn)} className="flex flex-wrap gap-2 border-t border-slate-100 pt-2">
                  <input
                    type="text"
                    aria-label={`Completion summary for ${asn.id.slice(0, 8)}`}
                    value={summaryByAsn[asn.id] ?? ''}
                    onChange={(e) => setSummaryByAsn((prev) => ({ ...prev, [asn.id]: e.target.value }))}
                    placeholder="Completion summary (>= 5 chars)..."
                    className="min-h-[38px] flex-1 rounded border border-slate-300 px-2"
                  />
                  <Button type="submit" disabled={busy}>
                    {t('responder.completeAction')}
                  </Button>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default ResponderTasksPanel;
