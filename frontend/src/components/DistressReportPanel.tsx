import React, { useCallback, useEffect, useState } from 'react';
import {
  DISTRESS_REQUEST_CATEGORIES,
  DISTRESS_URGENCY_LEVELS,
  DistressCreateReplayUnsealedResponseSchema,
  DistressCreateResponseSchema,
  PublicDistressCreateRequestSchema,
  type DistressCreateResponse,
  type DistressRequestCategory,
  type DistressUrgencyLevel,
  type DistrictSummary,
  type PublicDistressCreateRequest
} from '@orbitra/shared';
import { apiRequest, ApiRequestError, getClientDeviceToken } from '../api/client.js';
import { useI18n } from '../i18n/I18nProvider.js';
import {
  enqueueDistressDraft,
  generateClientSealKeyB64u,
  listQueuedDistressDrafts,
  removeQueuedDistressDraft,
  type QueuedDistressDraft
} from '../offline/orbitraOfflineDb.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface DistressReportPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
  syncEpoch?: number;
  onQueuedCountChange?: (count: number) => void;
  onUseTrackingCredentials?: (creds: { referenceCode: string; trackingSecret: string }) => void;
}

export function DistressReportPanel({
  selectedRegionId,
  isOnline,
  syncEpoch = 0,
  onQueuedCountChange,
  onUseTrackingCredentials
}: DistressReportPanelProps) {
  const { t, locale } = useI18n();
  const [districts, setDistricts] = useState<DistrictSummary[]>([]);
  const [districtId, setDistrictId] = useState('');
  const [categoryCode, setCategoryCode] = useState<DistressRequestCategory>('EVACUATION');
  const [urgencyLevel, setUrgencyLevel] = useState<DistressUrgencyLevel>('HIGH');
  const [affectedCount, setAffectedCount] = useState(2);
  const [waterDepthCm, setWaterDepthCm] = useState('');
  const [hasMedicalNeed, setHasMedicalNeed] = useState(false);
  const [hasInfant, setHasInfant] = useState(false);
  const [hasElderly, setHasElderly] = useState(false);
  const [hasMobilityNeed, setHasMobilityNeed] = useState(false);
  const [addressText, setAddressText] = useState('');
  const [landmarkText, setLandmarkText] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [notes, setNotes] = useState('');

  const [queuedDrafts, setQueuedDrafts] = useState<QueuedDistressDraft[]>([]);
  const [receipt, setReceipt] = useState<DistressCreateResponse | null>(null);
  const [unsealedNote, setUnsealedNote] = useState<string | null>(null);
  const [expiredDraftForRetry, setExpiredDraftForRetry] = useState<PublicDistressCreateRequest | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const refreshOutbox = useCallback(async () => {
    const rows = await listQueuedDistressDrafts();
    setQueuedDrafts(rows);
    onQueuedCountChange?.(rows.length);
  }, [onQueuedCountChange]);

  useEffect(() => {
    void refreshOutbox();
  }, [refreshOutbox]);

  useEffect(() => {
    if (!selectedRegionId) {
      setDistricts([]);
      setDistrictId('');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiRequest<{ items: DistrictSummary[] }>(
          `/regions/${encodeURIComponent(selectedRegionId)}/districts`
        );
        if (cancelled) return;
        const list = res.items ?? [];
        setDistricts(list);
        if (list[0]) {
          setDistrictId((prev) => (list.some((d) => d.id === prev) ? prev : list[0]!.id));
        }
      } catch {
        // Offline cached shell fallback preserves already-entered districtId if any
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId]);

  const sendDraft = useCallback(
    async (draft: QueuedDistressDraft) => {
      const res = await apiRequest<unknown>('/distress-requests', {
        method: 'POST',
        body: draft.payload,
        headers: {
          'Idempotency-Key': draft.clientSubmissionId,
          'X-Idempotency-Seal-Key': draft.replaySealKey,
          'X-Client-Device-Token': getClientDeviceToken()
        }
      });

      const fullParsed = DistressCreateResponseSchema.safeParse(res);
      if (fullParsed.success) {
        // Zero secret lingering in IndexedDB after confirmation
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        setReceipt(fullParsed.data);
        setUnsealedNote(null);
        setExpiredDraftForRetry(null);
        return;
      }

      const unsealedParsed = DistressCreateReplayUnsealedResponseSchema.safeParse(res);
      if (unsealedParsed.success) {
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        setUnsealedNote(
          `${unsealedParsed.data.referenceCode}: ${t('distress.secretUnrecoverableNotice')}`
        );
        return;
      }

      throw new Error('Unexpected distress intake response envelope.');
    },
    [refreshOutbox, t]
  );

  const flushOutbox = useCallback(async () => {
    if (!isOnline) return;
    setErrorMsg(null);
    const items = await listQueuedDistressDrafts();
    for (const draft of items) {
      try {
        await sendDraft(draft);
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === 'DUPLICATE_SUBMISSION_EXPIRED') {
          await removeQueuedDistressDraft(draft.clientSubmissionId);
          await refreshOutbox();
          setExpiredDraftForRetry(draft.payload);
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
        if (err instanceof ApiRequestError && !err.retryable && err.status < 500) {
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
        // Keep in outbox with seal key intact for dropped-connection recovery
        return;
      }
    }
  }, [isOnline, refreshOutbox, sendDraft]);

  useEffect(() => {
    if (isOnline && queuedDrafts.length > 0) {
      void flushOutbox();
    }
  }, [isOnline, queuedDrafts.length, syncEpoch, flushOutbox]);

  const submitPayload = async (payloadInput: PublicDistressCreateRequest) => {
    setErrorMsg(null);
    setReceipt(null);
    setUnsealedNote(null);
    setSubmitting(true);

    const draft: QueuedDistressDraft = {
      clientSubmissionId: payloadInput.clientSubmissionId,
      payload: payloadInput,
      replaySealKey: generateClientSealKeyB64u(),
      queuedAtIso: new Date().toISOString(),
      status: 'QUEUED'
    };

    try {
      await enqueueDistressDraft(draft);
      await refreshOutbox();

      if (!isOnline) {
        return;
      }
      await sendDraft(draft);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'DUPLICATE_SUBMISSION_EXPIRED') {
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        setExpiredDraftForRetry(draft.payload);
        setErrorMsg(`${err.code}: ${err.message}`);
      } else if (err instanceof ApiRequestError && !err.retryable && err.status < 500) {
        // Validation/permission error -> keep form editable, remove broken draft
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        setErrorMsg(`${err.code}: ${err.message}`);
      } else {
        // Network disconnect / 5xx -> keep draft queued with seal key in IndexedDB
        setErrorMsg(t('status.localOnlyBanner'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const submissionId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '00000000-0000-4000-8000-000000000099';

    const rawPayload = {
      clientSubmissionId: submissionId,
      regionId: selectedRegionId,
      districtId,
      isSimulated: false as const,
      categoryCode,
      affectedCount,
      waterDepthCm: waterDepthCm.trim() ? Number(waterDepthCm) : null,
      hasMedicalNeed,
      hasInfant,
      hasElderly,
      hasMobilityNeed,
      urgencyLevel,
      addressText: addressText.trim() || null,
      landmarkText: landmarkText.trim() || null,
      contactPhone: contactPhone.trim() || null,
      contactName: contactName.trim() || null,
      notes: notes.trim() || null
    };

    const parsed = PublicDistressCreateRequestSchema.safeParse(rawPayload);
    if (!parsed.success) {
      setErrorMsg(parsed.error.issues[0]?.message ?? 'Check required distress intake fields.');
      return;
    }

    await submitPayload(parsed.data);
  };

  const handleRetryFreshAfterExpiry = async () => {
    if (!expiredDraftForRetry) return;
    const freshId = crypto.randomUUID();
    await submitPayload({ ...expiredDraftForRetry, clientSubmissionId: freshId });
  };

  return (
    <section
      id="distress-report-section"
      aria-labelledby="distress-submit-heading"
      className="rounded-xl border border-rose-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="distress-submit-heading" className="text-lg font-bold text-slate-900">
          {t('distress.submitHeading')}
        </h2>
        <span className="text-xs font-medium text-slate-600">{locale.toUpperCase()}</span>
      </div>
      <p className="mt-1 text-xs text-slate-600">{t('distress.offlineQueueNotice')}</p>

      {errorMsg ? (
        <div className="mt-3">
          <AlertBanner tone="warning" title={t('distress.submitHeading')} description={errorMsg} />
          {expiredDraftForRetry ? (
            <div className="mt-2">
              <Button variant="secondary" onClick={() => void handleRetryFreshAfterExpiry()}>
                {t('distress.retryWithNewSecretAction')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {unsealedNote ? (
        <div className="mt-3">
          <AlertBanner tone="info" title={t('status.serverConfirmed')} description={unsealedNote} />
        </div>
      ) : null}

      {receipt ? (
        <div
          role="region"
          aria-label={t('distress.receiptTitle')}
          className="mt-4 rounded-lg border-2 border-emerald-600 bg-emerald-50 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-emerald-950">{t('distress.receiptTitle')}</h3>
            <StatusBadge variant="SERVER_CONFIRMED" label={t('status.serverConfirmed')} />
          </div>
          <p className="mt-1 text-xs font-semibold text-emerald-900">
            {t('distress.secretOneTimeWarning')}
          </p>
          <dl className="mt-3 grid gap-2 sm:grid-cols-2 text-sm">
            <div>
              <dt className="font-semibold text-emerald-950">Reference Code</dt>
              <dd className="font-mono font-bold text-slate-900">{receipt.referenceCode}</dd>
            </div>
            <div>
              <dt className="font-semibold text-emerald-950">Tracking Secret (One-Time)</dt>
              <dd className="font-mono break-all font-bold text-slate-900">{receipt.trackingSecret}</dd>
            </div>
          </dl>
          {onUseTrackingCredentials ? (
            <div className="mt-3">
              <Button
                variant="secondary"
                onClick={() =>
                  onUseTrackingCredentials({
                    referenceCode: receipt.referenceCode,
                    trackingSecret: receipt.trackingSecret
                  })
                }
              >
                {t('track.lookupAction')}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {queuedDrafts.length > 0 ? (
        <div className="mt-4 rounded-lg border border-amber-400 bg-amber-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-amber-950">
              {t('distress.localQueueHeading')} ({queuedDrafts.length})
            </p>
            <Button
              variant="secondary"
              disabled={!isOnline || submitting}
              onClick={() => void flushOutbox()}
            >
              {t('distress.flushQueueAction')}
            </Button>
          </div>
          <p className="mt-1 text-xs text-amber-900">{t('status.localOnlyBanner')}</p>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-800">
          {t('regions.selectDistrict')}
          <select
            value={districtId}
            onChange={(e) => setDistrictId(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            required
          >
            <option value="">Select District</option>
            {districts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nameEn}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-800">
          Need Category
          <select
            value={categoryCode}
            onChange={(e) => setCategoryCode(e.target.value as DistressRequestCategory)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {DISTRESS_REQUEST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-800">
          Urgency Level
          <select
            value={urgencyLevel}
            onChange={(e) => setUrgencyLevel(e.target.value as DistressUrgencyLevel)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {DISTRESS_URGENCY_LEVELS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium text-slate-800">
          Affected People
          <input
            type="number"
            min={1}
            max={500}
            value={affectedCount}
            onChange={(e) => setAffectedCount(Number(e.target.value) || 1)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Street Address
          <input
            type="text"
            value={addressText}
            onChange={(e) => setAddressText(e.target.value)}
            placeholder="Street / neighborhood"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Landmark
          <input
            type="text"
            value={landmarkText}
            onChange={(e) => setLandmarkText(e.target.value)}
            placeholder="Nearby temple / school / junction"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Water Depth (cm, optional)
          <input
            type="number"
            min={0}
            max={2000}
            value={waterDepthCm}
            onChange={(e) => setWaterDepthCm(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Contact Phone (optional)
          <input
            type="tel"
            value={contactPhone}
            onChange={(e) => setContactPhone(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Contact Name (optional)
          <input
            type="text"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="text-sm font-medium text-slate-800">
          Additional Situation Notes (optional)
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <div className="sm:col-span-2 flex flex-wrap gap-4 text-sm text-slate-800">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={hasMedicalNeed}
              onChange={(e) => setHasMedicalNeed(e.target.checked)}
            />
            Medical need
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={hasInfant} onChange={(e) => setHasInfant(e.target.checked)} />
            Infant
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={hasElderly}
              onChange={(e) => setHasElderly(e.target.checked)}
            />
            Elderly
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={hasMobilityNeed}
              onChange={(e) => setHasMobilityNeed(e.target.checked)}
            />
            Mobility support
          </label>
        </div>

        <div className="sm:col-span-2">
          <Button type="submit" disabled={submitting}>
            {t('distress.submitHeading')}
          </Button>
        </div>
      </form>
    </section>
  );
}
