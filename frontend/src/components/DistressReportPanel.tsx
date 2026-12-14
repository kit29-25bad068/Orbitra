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
  type LocalitySummary,
  type PublicDistressCreateRequest,
  type CitizenProfileResponse,
  type SessionInfoResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError, getClientDeviceToken } from '../api/client.js';
import { IconCheckCircle, IconCompass, IconMapPin } from '../design-system/Icons.js';
import { useI18n } from '../i18n/I18nProvider.js';
import {
  enqueueDistressDraft,
  generateClientSealKeyB64u,
  listQueuedDistressDrafts,
  removeQueuedDistressDraft,
  type QueuedDistressDraft
} from '../offline/orbitraOfflineDb.js';
import {
  listRecentDistressReceipts,
  saveRecentDistressReceipt,
  type RecentDistressReceiptSummary
} from '../offline/recentRequestsStore.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface DistressReportPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
  syncEpoch?: number;
  session?: SessionInfoResponse | null;
  onQueuedCountChange?: (count: number) => void;
  onUseTrackingCredentials?: (creds: { referenceCode: string; trackingSecret: string }) => void;
}

const STEPS = [
  { id: 1, label: 'Location' },
  { id: 2, label: 'Category & Urgency' },
  { id: 3, label: 'People & Needs' },
  { id: 4, label: 'Contact & Notes' },
  { id: 5, label: 'Review & Submit' }
] as const;

export function DistressReportPanel({
  selectedRegionId,
  isOnline,
  syncEpoch = 0,
  session = null,
  onQueuedCountChange,
  onUseTrackingCredentials
}: DistressReportPanelProps) {
  const { t, locale } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [districts, setDistricts] = useState<DistrictSummary[]>([]);
  const [districtId, setDistrictId] = useState('');
  const [localities, setLocalities] = useState<LocalitySummary[]>([]);
  const [localityId, setLocalityId] = useState('');
  const [recentReceipts, setRecentReceipts] = useState<RecentDistressReceiptSummary[]>(() =>
    listRecentDistressReceipts()
  );
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  // Deliberately no preselected dangerous defaults (Section 4):
  const [categoryCode, setCategoryCode] = useState<DistressRequestCategory | ''>('');
  const [urgencyLevel, setUrgencyLevel] = useState<DistressUrgencyLevel | ''>('');
  const [affectedCountInput, setAffectedCountInput] = useState('');

  const [waterDepthCm, setWaterDepthCm] = useState('');
  const [hasMedicalNeed, setHasMedicalNeed] = useState(false);
  const [hasInfant, setHasInfant] = useState(false);
  const [hasElderly, setHasElderly] = useState(false);
  const [hasMobilityNeed, setHasMobilityNeed] = useState(false);

  const [addressText, setAddressText] = useState('');
  const [landmarkText, setLandmarkText] = useState('');
  const [gpsLocation, setGpsLocation] = useState<{
    lat: number;
    lng: number;
    accuracyMeters?: number | undefined;
  } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);

  const [contactPhone, setContactPhone] = useState('');
  const [contactName, setContactName] = useState('');
  const [editContactOverride, setEditContactOverride] = useState(false);
  const [notes, setNotes] = useState('');

  const [queuedDrafts, setQueuedDrafts] = useState<QueuedDistressDraft[]>([]);
  const [receipt, setReceipt] = useState<DistressCreateResponse | null>(null);
  const [unsealedNote, setUnsealedNote] = useState<string | null>(null);
  const [expiredDraftForRetry, setExpiredDraftForRetry] =
    useState<PublicDistressCreateRequest | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const refreshOutbox = useCallback(async () => {
    const drafts = await listQueuedDistressDrafts();
    setQueuedDrafts(drafts);
    onQueuedCountChange?.(drafts.length);
  }, [onQueuedCountChange]);

  useEffect(() => {
    void refreshOutbox();
  }, [refreshOutbox]);

  // Automatically populate contact details when signed in as a Citizen
  useEffect(() => {
    if (session?.role !== 'CITIZEN') return;
    setContactName((prev) => prev || session.fullName || '');
    if (!isOnline) return;
    let cancelled = false;
    void apiRequest<CitizenProfileResponse>('/citizens/me/profile')
      .then((prof) => {
        if (cancelled) return;
        setContactName((prev) => prev || prof.fullName || '');
        setContactPhone((prev) => prev || prof.phone || '');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session, isOnline]);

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
          `/regions/${selectedRegionId}/districts`
        );
        if (!cancelled && Array.isArray(res?.items)) {
          setDistricts(res.items);
          setDistrictId((prev) => prev || res.items[0]?.id || '');
        }
      } catch {
        if (!cancelled) setDistricts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId]);

  useEffect(() => {
    if (!selectedRegionId || !districtId) {
      setLocalities([]);
      setLocalityId('');
      return;
    }
    let cancelled = false;
    setLocalityId('');
    void (async () => {
      try {
        const res = await apiRequest<{ items: LocalitySummary[] }>(
          `/regions/${selectedRegionId}/districts/${districtId}/localities`
        );
        if (!cancelled && Array.isArray(res?.items)) {
          setLocalities(res.items);
        }
      } catch {
        if (!cancelled) setLocalities([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRegionId, districtId]);

  const sendDraft = useCallback(
    async (draft: QueuedDistressDraft) => {
      const data = await apiRequest<unknown>('/distress-requests', {
        method: 'POST',
        headers: {
          'Idempotency-Key': draft.payload.clientSubmissionId,
          'X-Idempotency-Seal-Key': draft.replaySealKey,
          'X-Client-Device-Token': getClientDeviceToken()
        },
        body: draft.payload
      });

      const resolvedDistrictName =
        districts.find((d) => d.id === draft.payload.districtId)?.nameEn ?? 'Tamil Nadu District';
      const resolvedLocalityName =
        (draft.payload.localityId
          ? localities.find((l) => l.id === draft.payload.localityId)?.nameEn
          : null) ?? null;

      const unsealed = DistressCreateReplayUnsealedResponseSchema.safeParse(data);
      if (unsealed.success) {
        setUnsealedNote(
          `Request ${unsealed.data.referenceCode} is already confirmed (${unsealed.data.status}); one-time tracking secret is not replayed without the original seal key.`
        );
        saveRecentDistressReceipt({
          requestId: unsealed.data.requestId,
          referenceCode: unsealed.data.referenceCode,
          status: unsealed.data.status,
          categoryCode: draft.payload.categoryCode,
          urgencyLevel: draft.payload.urgencyLevel,
          districtName: resolvedDistrictName,
          localityName: resolvedLocalityName,
          affectedCount: draft.payload.affectedCount,
          serverReceivedAt: new Date().toISOString()
        });
        setRecentReceipts(listRecentDistressReceipts());
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        return;
      }

      const parsed = DistressCreateResponseSchema.parse(data);
      setReceipt(parsed);
      setCopiedReceipt(false);
      setUnsealedNote(null);
      setExpiredDraftForRetry(null);
      saveRecentDistressReceipt({
        requestId: parsed.requestId,
        referenceCode: parsed.referenceCode,
        status: parsed.status,
        categoryCode: draft.payload.categoryCode,
        urgencyLevel: draft.payload.urgencyLevel,
        districtName: resolvedDistrictName,
        localityName: resolvedLocalityName,
        affectedCount: draft.payload.affectedCount,
        serverReceivedAt: parsed.serverReceivedAt
      });
      setRecentReceipts(listRecentDistressReceipts());
      await removeQueuedDistressDraft(draft.clientSubmissionId);
      await refreshOutbox();
    },
    [refreshOutbox, districts, localities]
  );

  const flushOutbox = useCallback(async () => {
    if (!isOnline) return;
    const drafts = await listQueuedDistressDrafts();
    for (const draft of drafts) {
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
          await removeQueuedDistressDraft(draft.clientSubmissionId);
          await refreshOutbox();
          setErrorMsg(`${err.code}: ${err.message}`);
          return;
        }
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
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        setErrorMsg(`${err.code}: ${err.message}`);
      } else {
        setErrorMsg(t('status.localOnlyBanner'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCaptureGps = () => {
    setGpsStatus(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('GPS geolocation is not supported on this browser; enter address/landmark manually.');
      return;
    }
    setGpsStatus('Requesting device GPS location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocation({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Math.round(pos.coords.accuracy)
        });
        setGpsStatus(
          `GPS captured: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`
        );
      },
      () => {
        setGpsStatus('GPS permission denied or unavailable. Continue with street address / landmark.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const validateAndAdvance = (nextStep: 2 | 3 | 4 | 5) => {
    setStepError(null);
    if (step === 1) {
      if (!selectedRegionId || !districtId) {
        setStepError('Please select your operational region and district before continuing.');
        return;
      }
      if (!addressText.trim() && !landmarkText.trim() && !gpsLocation) {
        setStepError('Provide a street address, nearby landmark, or capture GPS coordinates.');
        return;
      }
    }
    if (step === 2) {
      if (!categoryCode || !urgencyLevel) {
        setStepError('Explicitly select both an emergency category and urgency level.');
        return;
      }
    }
    if (step === 3) {
      const count = Number(affectedCountInput);
      if (!affectedCountInput.trim() || !Number.isInteger(count) || count < 1 || count > 500) {
        setStepError('Enter the number of affected people (between 1 and 500).');
        return;
      }
    }
    setStep(nextStep);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStepError(null);

    if (!categoryCode || !urgencyLevel || !affectedCountInput.trim()) {
      setStepError('Confirm emergency category, urgency, and affected people count.');
      return;
    }

    const submissionId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '00000000-0000-4000-8000-000000000099';

    const rawPayload = {
      clientSubmissionId: submissionId,
      regionId: selectedRegionId,
      districtId,
      localityId: localityId || null,
      isSimulated: false as const,
      categoryCode,
      affectedCount: Number(affectedCountInput),
      waterDepthCm: waterDepthCm.trim() ? Number(waterDepthCm) : null,
      hasMedicalNeed,
      hasInfant,
      hasElderly,
      hasMobilityNeed,
      urgencyLevel,
      location: gpsLocation ?? undefined,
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

  const selectedDistrictName =
    districts.find((d) => d.id === districtId)?.nameEn ?? 'Not selected';
  const selectedLocalityName =
    localities.find((l) => l.id === localityId)?.nameEn ?? null;

  return (
    <section
      id="distress-report-section"
      aria-labelledby="distress-submit-heading"
      className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-800">
            Guided Emergency Intake • Step {step} of 5
          </span>
          <h2 id="distress-submit-heading" className="mt-2 text-xl font-bold text-slate-900">
            {t('distress.submitHeading')}
          </h2>
          <p className="mt-1 text-xs text-slate-600">{t('distress.offlineQueueNotice')}</p>
        </div>
        <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
          {locale.toUpperCase()}
        </span>
      </div>

      {/* 5-Step Progress Indicator */}
      <ol
        aria-label="Distress reporting progress"
        className="mt-4 grid gap-2 sm:grid-cols-5"
      >
        {STEPS.map((s) => {
          const isCurrent = step === s.id;
          const isDone = step > s.id;
          return (
            <li
              key={s.id}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${
                isCurrent
                  ? 'border-blue-600 bg-blue-50 text-blue-900'
                  : isDone
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  isCurrent
                    ? 'bg-blue-700 text-white'
                    : isDone
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                }`}
              >
                {s.id}
              </span>
              <span className="truncate">{s.label}</span>
            </li>
          );
        })}
      </ol>

      {errorMsg ? (
        <div className="mt-4">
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

      {stepError ? (
        <div className="mt-4">
          <AlertBanner tone="error" title="Complete Required Step Fields" description={stepError} />
        </div>
      ) : null}

      {unsealedNote ? (
        <div className="mt-4">
          <AlertBanner tone="info" title={t('status.serverConfirmed')} description={unsealedNote} />
        </div>
      ) : null}

      {receipt ? (
        <div
          role="region"
          aria-label={t('distress.receiptTitle')}
          className="mt-4 rounded-xl border-2 border-emerald-600 bg-emerald-50 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconCheckCircle className="h-5 w-5 text-emerald-700" />
              <h3 className="text-base font-bold text-emerald-950">{t('distress.receiptTitle')}</h3>
            </div>
            <StatusBadge variant="SERVER_CONFIRMED" label={t('status.serverConfirmed')} />
          </div>
          <p className="mt-1 text-xs font-semibold text-emerald-900">
            {t('distress.secretOneTimeWarning')}
          </p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2 text-sm">
            <div className="rounded-lg bg-white p-3 border border-emerald-200">
              <dt className="text-xs font-semibold text-emerald-900">Reference Code</dt>
              <dd className="mt-0.5 font-mono font-bold text-slate-900">{receipt.referenceCode}</dd>
            </div>
            <div className="rounded-lg bg-white p-3 border border-emerald-200">
              <dt className="text-xs font-semibold text-emerald-900">Tracking Secret (One-Time)</dt>
              <dd className="mt-0.5 font-mono break-all font-bold text-slate-900">
                {receipt.trackingSecret}
              </dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                  void navigator.clipboard.writeText(
                    `Reference Code: ${receipt.referenceCode}\nTracking Secret: ${receipt.trackingSecret}`
                  );
                  setCopiedReceipt(true);
                }
              }}
            >
              {copiedReceipt ? 'Copied Credentials' : 'Copy Reference & Secret'}
            </Button>
            {onUseTrackingCredentials ? (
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
            ) : null}
          </div>
        </div>
      ) : null}

      {queuedDrafts.length > 0 ? (
        <div className="mt-4 rounded-lg border border-amber-400 bg-amber-50 p-3.5">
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

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
        {/* STEP 1: LOCATION */}
        {step === 1 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                {t('regions.selectDistrict')}
                <select
                  aria-label={t('regions.selectDistrict')}
                  value={districtId}
                  onChange={(e) => setDistrictId(e.target.value)}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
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

              <label className="text-xs font-semibold text-slate-700">
                Village / Town / Locality
                <select
                  aria-label="Village / Town / Locality"
                  value={localityId}
                  onChange={(e) => setLocalityId(e.target.value)}
                  disabled={!districtId || localities.length === 0}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100"
                >
                  <option value="">
                    {localities.length > 0
                      ? 'Select Village / Town / Locality (optional)'
                      : 'Specify village or area below'}
                  </option>
                  {localities.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.nameEn}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-col justify-end sm:col-span-2">
                <Button type="button" variant="secondary" onClick={handleCaptureGps}>
                  <IconCompass className="mr-1.5 h-4 w-4" />
                  Capture Device GPS (Optional)
                </Button>
              </div>
            </div>

            {gpsStatus && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-blue-800">
                <IconMapPin className="h-3.5 w-3.5" />
                {gpsStatus}
              </p>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                Street Address
                <input
                  type="text"
                  value={addressText}
                  onChange={(e) => setAddressText(e.target.value)}
                  placeholder="Street / neighborhood"
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Landmark
                <input
                  type="text"
                  value={landmarkText}
                  onChange={(e) => setLandmarkText(e.target.value)}
                  placeholder="Nearby temple / school / junction"
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <Button type="button" onClick={() => validateAndAdvance(2)}>
                Next: Category &amp; Urgency →
              </Button>
            </div>
          </div>
        )}

        {/* STEP 2: CATEGORY & URGENCY */}
        {step === 2 && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Please consciously select the emergency category and urgency that best describes your
              situation. No defaults are preselected.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                Need Category
                <select
                  aria-label="Need Category"
                  value={categoryCode}
                  onChange={(e) =>
                    setCategoryCode(e.target.value as DistressRequestCategory | '')
                  }
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  required
                >
                  <option value="">-- Select Need Category --</option>
                  {DISTRESS_REQUEST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Urgency Level
                <select
                  aria-label="Urgency Level"
                  value={urgencyLevel}
                  onChange={(e) =>
                    setUrgencyLevel(e.target.value as DistressUrgencyLevel | '')
                  }
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  required
                >
                  <option value="">-- Select Urgency Level --</option>
                  {DISTRESS_URGENCY_LEVELS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex justify-between pt-2">
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                ← Back
              </Button>
              <Button type="button" onClick={() => validateAndAdvance(3)}>
                Next: People &amp; Needs →
              </Button>
            </div>
          </div>
        )}

        {/* STEP 3: AFFECTED PEOPLE & VULNERABILITIES */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                Affected People
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={affectedCountInput}
                  onChange={(e) => setAffectedCountInput(e.target.value)}
                  placeholder="Enter exact count (1–500)"
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  required
                />
              </label>

              <label className="text-xs font-semibold text-slate-700">
                Water Depth (cm, optional)
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={waterDepthCm}
                  onChange={(e) => setWaterDepthCm(e.target.value)}
                  placeholder="e.g. 60"
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="mb-2 text-xs font-bold text-slate-700">
                Vulnerability Indicators (check any that apply)
              </p>
              <div className="flex flex-wrap gap-4 text-sm text-slate-800">
                <label className="inline-flex min-h-[36px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hasMedicalNeed}
                    onChange={(e) => setHasMedicalNeed(e.target.checked)}
                  />
                  Medical need
                </label>
                <label className="inline-flex min-h-[36px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hasInfant}
                    onChange={(e) => setHasInfant(e.target.checked)}
                  />
                  Infant
                </label>
                <label className="inline-flex min-h-[36px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hasElderly}
                    onChange={(e) => setHasElderly(e.target.checked)}
                  />
                  Elderly
                </label>
                <label className="inline-flex min-h-[36px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hasMobilityNeed}
                    onChange={(e) => setHasMobilityNeed(e.target.checked)}
                  />
                  Mobility support
                </label>
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <Button type="button" variant="secondary" onClick={() => setStep(2)}>
                ← Back
              </Button>
              <Button type="button" onClick={() => validateAndAdvance(4)}>
                Next: Contact &amp; Notes →
              </Button>
            </div>
          </div>
        )}

        {/* STEP 4: CONTACT & SITUATION DETAILS */}
        {step === 4 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {session?.role === 'CITIZEN' && !editContactOverride ? (
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-3 text-xs text-slate-800">
                  <span>
                    <strong>Using Citizen Profile Contact:</strong>{' '}
                    {contactName || session.fullName}
                    {contactPhone ? ` • ${contactPhone}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditContactOverride(true)}
                    className="font-semibold text-[#6257D9] underline"
                  >
                    Reporting for someone else? Edit contact
                  </button>
                </div>
              ) : (
                <>
                  <label className="text-xs font-semibold text-slate-700">
                    Contact Name (optional)
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </label>

                  <label className="text-xs font-semibold text-slate-700">
                    Contact Phone (optional)
                    <input
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                    />
                  </label>
                </>
              )}

              <label className="text-xs font-semibold text-slate-700 sm:col-span-2">
                Additional Situation Notes (optional)
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Describe access hazards, floor level, or immediate needs"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </label>
            </div>

            <div className="flex justify-between pt-2">
              <Button type="button" variant="secondary" onClick={() => setStep(3)}>
                ← Back
              </Button>
              <Button type="button" onClick={() => validateAndAdvance(5)}>
                Next: Review &amp; Submit →
              </Button>
            </div>
          </div>
        )}

        {/* STEP 5: REVIEW & CONFIRMATION */}
        {step === 5 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <h3 className="text-sm font-bold text-slate-900">
                Review Your Emergency Report Before Submitting
              </h3>
              <dl className="mt-3 grid gap-2 sm:grid-cols-2 text-xs">
                <div>
                  <dt className="text-slate-500">District &amp; Village / Locality</dt>
                  <dd className="font-semibold text-slate-900">
                    {selectedLocalityName
                      ? `${selectedDistrictName} • ${selectedLocalityName}`
                      : selectedDistrictName}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Address / Landmark</dt>
                  <dd className="font-semibold text-slate-900">
                    {[addressText, landmarkText].filter(Boolean).join(' • ') || 'GPS only'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Category &amp; Urgency</dt>
                  <dd className="font-semibold text-slate-900">
                    {categoryCode} ({urgencyLevel})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Affected People</dt>
                  <dd className="font-semibold text-slate-900">
                    {affectedCountInput}{' '}
                    {waterDepthCm ? `• Water depth ${waterDepthCm} cm` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Vulnerabilities</dt>
                  <dd className="font-semibold text-slate-900">
                    {[
                      hasMedicalNeed && 'Medical',
                      hasInfant && 'Infant',
                      hasElderly && 'Elderly',
                      hasMobilityNeed && 'Mobility'
                    ]
                      .filter(Boolean)
                      .join(', ') || 'None specified'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Contact</dt>
                  <dd className="font-semibold text-slate-900">
                    {[contactName, contactPhone].filter(Boolean).join(' • ') || 'Anonymous guest'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="flex flex-wrap justify-between gap-3 pt-2">
              <Button type="button" variant="secondary" onClick={() => setStep(4)}>
                ← Back
              </Button>
              <Button type="submit" variant="danger" disabled={submitting}>
                {submitting ? 'Submitting...' : t('distress.submitHeading')}
              </Button>
            </div>
          </div>
        )}
      </form>

      {recentReceipts.filter((item) => item.referenceCode !== receipt?.referenceCode).length > 0 && (
        <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-sm font-bold text-slate-900">
            Submitted Emergency Requests (This Browser)
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Reference codes are saved locally so your submitted requests stay visible when you return.
          </p>
          <ul className="mt-3 space-y-2 text-xs">
            {recentReceipts
              .filter((item) => item.referenceCode !== receipt?.referenceCode)
              .map((item) => (
              <li
                key={item.requestId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3"
              >
                <div>
                  <span className="font-mono font-bold text-slate-900">{item.referenceCode}</span>
                  <span className="ml-2 font-semibold text-slate-700">
                    {item.categoryCode} ({item.urgencyLevel})
                  </span>
                  <p className="mt-0.5 text-slate-600">
                    {item.localityName ? `${item.districtName} • ${item.localityName}` : item.districtName}{' '}
                    • {item.affectedCount} affected • Status: {item.status}
                  </p>
                </div>
                {onUseTrackingCredentials ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      onUseTrackingCredentials({
                        referenceCode: item.referenceCode,
                        trackingSecret:
                          receipt?.referenceCode === item.referenceCode ? receipt.trackingSecret : ''
                      })
                    }
                  >
                    Track Request →
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
