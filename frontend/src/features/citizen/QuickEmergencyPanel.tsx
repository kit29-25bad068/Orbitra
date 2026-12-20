import React, { useCallback, useEffect, useState } from 'react';
import {
  DISTRESS_REQUEST_CATEGORIES,
  DISTRESS_URGENCY_LEVELS,
  DistressCreateReplayUnsealedResponseSchema,
  DistressCreateResponseSchema,
  PublicDistressCreateRequestSchema,
  type CitizenProfileResponse,
  type CitizenSavedLocation,
  type DistressCreateResponse,
  type DistressInputMode,
  type DistressLocationSource,
  type DistressRequestCategory,
  type DistressUrgencyLevel,
  type DistrictSummary,
  type LocalitySummary,
  type PublicDistressCreateRequest,
  type SessionInfoResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError, getClientDeviceToken } from '../../api/client.js';
import { AlertBanner } from '../../components/AlertBanner.js';
import { Button } from '../../components/Button.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  enqueueDistressDraft,
  generateClientSealKeyB64u,
  listQueuedDistressDrafts,
  removeQueuedDistressDraft,
  type QueuedDistressDraft
} from '../../offline/orbitraOfflineDb.js';
import { saveRecentDistressReceipt } from '../../offline/recentRequestsStore.js';
import { EmergencyLocationPicker, type CapturedGpsPoint } from './EmergencyLocationPicker.js';
import { VoiceTranscriptButton } from './VoiceTranscriptButton.js';

export type QuickSubmissionState =
  | 'IDLE'
  | 'SAVED_LOCALLY'
  | 'WAITING_TO_SEND'
  | 'SENDING'
  | 'SUCCESSFULLY_SUBMITTED'
  | 'SUBMISSION_FAILED';

export interface QuickEmergencyPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
  syncEpoch?: number;
  session: SessionInfoResponse | null;
  onQueuedCountChange?: (count: number) => void;
  onUseTrackingCredentials?: (creds: { referenceCode: string; trackingSecret: string }) => void;
  onOpenCitizenAuth?: () => void;
}

const CATEGORY_LABELS: Record<DistressRequestCategory, string> = {
  EVACUATION: 'Evacuation / Flooded',
  MEDICAL: 'Medical Emergency',
  DRINKING_WATER: 'Drinking Water',
  FOOD_SUPPLIES: 'Food Supplies',
  INFANT_CARE: 'Infant Care',
  ELDERLY_ASSISTANCE: 'Elderly Assistance',
  MOBILITY_ASSISTANCE: 'Mobility Assistance',
  OTHER: 'Other Emergency'
};

export function QuickEmergencyPanel({
  selectedRegionId,
  isOnline,
  syncEpoch = 0,
  session,
  onQueuedCountChange,
  onUseTrackingCredentials,
  onOpenCitizenAuth
}: QuickEmergencyPanelProps) {
  const { locale } = useI18n();
  const isCitizen = session?.role === 'CITIZEN';

  const [districts, setDistricts] = useState<DistrictSummary[]>([]);
  const [districtId, setDistrictId] = useState('');
  const [localities, setLocalities] = useState<LocalitySummary[]>([]);
  const [localityId, setLocalityId] = useState('');

  const [citizenProfile, setCitizenProfile] = useState<CitizenProfileResponse | null>(null);
  const [savedLocations, setSavedLocations] = useState<CitizenSavedLocation[]>([]);
  const [savedLocationId, setSavedLocationId] = useState<string | null>(null);

  const [locationSource, setLocationSource] = useState<DistressLocationSource>('MANUAL');
  const [gpsLocation, setGpsLocation] = useState<CapturedGpsPoint | null>(null);
  const [gpsCapturedAt, setGpsCapturedAt] = useState<string | null>(null);
  const [addressText, setAddressText] = useState('');
  const [landmarkText, setLandmarkText] = useState('');

  const [categoryCode, setCategoryCode] = useState<DistressRequestCategory | ''>('');
  const [urgencyLevel, setUrgencyLevel] = useState<DistressUrgencyLevel | ''>('');
  const [affectedCountInput, setAffectedCountInput] = useState('1');
  const [notes, setNotes] = useState('');
  const [usedVoiceInput, setUsedVoiceInput] = useState(false);

  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [editContactOverride, setEditContactOverride] = useState(false);
  const [includeProfileHouseholdContext, setIncludeProfileHouseholdContext] = useState(false);

  const [queuedDrafts, setQueuedDrafts] = useState<QueuedDistressDraft[]>([]);
  const [submissionState, setSubmissionState] = useState<QuickSubmissionState>('IDLE');
  const [receipt, setReceipt] = useState<DistressCreateResponse | null>(null);
  const [unsealedNote, setUnsealedNote] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  const refreshOutbox = useCallback(async () => {
    const drafts = await listQueuedDistressDrafts();
    setQueuedDrafts(drafts);
    onQueuedCountChange?.(drafts.length);
  }, [onQueuedCountChange]);

  useEffect(() => {
    void refreshOutbox();
  }, [refreshOutbox]);

  // Load saved profile & locations ONLY when authenticated as CITIZEN
  useEffect(() => {
    if (!isCitizen || !isOnline) {
      setCitizenProfile(null);
      setSavedLocations([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [prof, locs] = await Promise.all([
          apiRequest<CitizenProfileResponse>('/citizens/me/profile'),
          apiRequest<{ items: CitizenSavedLocation[] }>('/citizens/me/locations')
        ]);
        if (!cancelled) {
          setCitizenProfile(prof);
          setSavedLocations(locs.items ?? []);
          setContactName((prev) => prev || prof.fullName || '');
          setContactPhone((prev) => prev || prof.phone || '');
        }
      } catch {
        if (!cancelled) {
          setCitizenProfile(null);
          setSavedLocations([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isCitizen, isOnline]);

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
      setSubmissionState('SENDING');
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
        districts.find((d) => d.id === draft.payload.districtId)?.nameEn ?? 'District';
      const resolvedLocalityName =
        (draft.payload.localityId
          ? localities.find((l) => l.id === draft.payload.localityId)?.nameEn
          : null) ?? null;

      const unsealed = DistressCreateReplayUnsealedResponseSchema.safeParse(data);
      if (unsealed.success) {
        setUnsealedNote(
          `Request ${unsealed.data.referenceCode} is confirmed on the server (${unsealed.data.status}); tracking secret was already issued earlier.`
        );
        setSubmissionState('SUCCESSFULLY_SUBMITTED');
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
        await removeQueuedDistressDraft(draft.clientSubmissionId);
        await refreshOutbox();
        return;
      }

      const parsed = DistressCreateResponseSchema.parse(data);
      setReceipt(parsed);
      setCopiedReceipt(false);
      setUnsealedNote(null);
      setSubmissionState('SUCCESSFULLY_SUBMITTED');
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
      await removeQueuedDistressDraft(draft.clientSubmissionId);
      await refreshOutbox();
    },
    [districts, localities, refreshOutbox]
  );

  const flushOutbox = useCallback(async () => {
    if (!isOnline) return;
    const drafts = await listQueuedDistressDrafts();
    for (const draft of drafts) {
      try {
        await sendDraft(draft);
      } catch (err) {
        if (err instanceof ApiRequestError && !err.retryable && err.status < 500) {
          await removeQueuedDistressDraft(draft.clientSubmissionId);
          await refreshOutbox();
          setErrorMsg(`${err.code}: ${err.message}`);
          setSubmissionState('SUBMISSION_FAILED');
          return;
        }
        setSubmissionState('WAITING_TO_SEND');
        return;
      }
    }
  }, [isOnline, refreshOutbox, sendDraft]);

  useEffect(() => {
    if (isOnline && queuedDrafts.length > 0) {
      void flushOutbox();
    }
  }, [isOnline, queuedDrafts.length, syncEpoch, flushOutbox]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setReceipt(null);
    setUnsealedNote(null);

    if (!categoryCode) {
      setErrorMsg('Please select the emergency category (or choose Other Emergency).');
      return;
    }
    if (!urgencyLevel) {
      setErrorMsg('Please select how urgent this situation is (Low, Moderate, High, or Critical).');
      return;
    }
    const affectedCount = Number(affectedCountInput);
    if (!Number.isInteger(affectedCount) || affectedCount < 1 || affectedCount > 500) {
      setErrorMsg('Affected people count must be a whole number from 1 to 500.');
      return;
    }
    if (!selectedRegionId || !districtId) {
      setErrorMsg('Operational region and district are required.');
      return;
    }

    const inputMode: DistressInputMode = usedVoiceInput ? 'VOICE_TRANSCRIPT' : 'QUICK_TEXT';
    const rawPayload: PublicDistressCreateRequest = {
      clientSubmissionId: crypto.randomUUID(),
      regionId: selectedRegionId,
      districtId,
      localityId: localityId || null,
      isSimulated: false,
      categoryCode,
      affectedCount,
      hasMedicalNeed: categoryCode === 'MEDICAL',
      hasInfant: categoryCode === 'INFANT_CARE',
      hasElderly: categoryCode === 'ELDERLY_ASSISTANCE',
      hasMobilityNeed: categoryCode === 'MOBILITY_ASSISTANCE',
      urgencyLevel,
      addressText: addressText.trim() || null,
      landmarkText: landmarkText.trim() || null,
      location: gpsLocation,
      locationSource,
      gpsCapturedAt: locationSource === 'LIVE_GPS' ? gpsCapturedAt : null,
      inputMode,
      savedLocationId:
        locationSource === 'SAVED_HOME' || locationSource === 'SAVED_WORKPLACE'
          ? savedLocationId
          : null,
      includeProfileHouseholdContext: isCitizen ? includeProfileHouseholdContext : false,
      contactName: contactName.trim() || null,
      contactPhone: contactPhone.trim() || null,
      notes: notes.trim() || null
    };

    const validated = PublicDistressCreateRequestSchema.safeParse(rawPayload);
    if (!validated.success) {
      setErrorMsg(
        validated.error.issues[0]?.message ??
          'Provide either fresh GPS coordinates or a manual address/landmark before submitting.'
      );
      return;
    }

    const draft: QueuedDistressDraft = {
      clientSubmissionId: validated.data.clientSubmissionId,
      payload: validated.data,
      replaySealKey: generateClientSealKeyB64u(),
      queuedAtIso: new Date().toISOString(),
      status: 'QUEUED'
    };

    try {
      await enqueueDistressDraft(draft);
      await refreshOutbox();

      if (!isOnline) {
        setSubmissionState('SAVED_LOCALLY');
        return;
      }

      await sendDraft(draft);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (!err.retryable && err.status < 500) {
          await removeQueuedDistressDraft(draft.clientSubmissionId);
          await refreshOutbox();
          setSubmissionState('SUBMISSION_FAILED');
        } else {
          setSubmissionState('WAITING_TO_SEND');
        }
        setErrorMsg(`${err.code}: ${err.message}`);
      } else {
        setSubmissionState('WAITING_TO_SEND');
        setErrorMsg('Network interruption: saved locally in offline outbox and waiting to send.');
      }
    }
  };

  return (
    <section
      aria-labelledby="quick-emergency-heading"
      className="rounded-2xl border border-[#EAE8F1] bg-white p-5 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EAE8F1] pb-4">
        <div>
          <span className="inline-flex items-center rounded-full bg-[#D94B55]/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#D94B55]">
            Quick Emergency • No Login Required
          </span>
          <h2 id="quick-emergency-heading" className="mt-1.5 text-xl font-bold text-[#25263A]">
            Request Immediate Emergency Assistance
          </h2>
          <p className="text-xs text-[#77798B]">
            Submits directly to regional emergency coordinators. Reuses secure guest tracking so anyone can monitor status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            variant={isOnline ? 'OK' : 'LOCAL_ONLY'}
            label={isOnline ? 'Online Ready' : 'Offline — Outbox Queuing'}
          />
          {!isCitizen && onOpenCitizenAuth ? (
            <Button type="button" variant="secondary" onClick={onOpenCitizenAuth}>
              Citizen Account Login
            </Button>
          ) : null}
        </div>
      </div>

      {/* Explicit submission honesty banners */}
      {submissionState === 'SAVED_LOCALLY' ? (
        <AlertBanner
          tone="warning"
          title="Saved Locally — NOT Yet Transmitted"
          description="You are currently offline. Your request is saved in local device storage (IndexedDB) and will attempt automatic submission once connectivity returns. Emergency assistance has NOT been dispatched yet."
        />
      ) : null}
      {submissionState === 'WAITING_TO_SEND' ? (
        <AlertBanner
          tone="warning"
          title="Waiting to Send — Queued in Local Outbox"
          description="The server could not be reached yet. Your report remains safely queued locally for automatic retry."
        />
      ) : null}
      {submissionState === 'SENDING' ? (
        <AlertBanner
          tone="info"
          title="Sending Emergency Report..."
          description="Waiting for backend acknowledgment before issuing your tracking code."
        />
      ) : null}
      {errorMsg ? (
        <AlertBanner tone="warning" title="Emergency Submission Notice" description={errorMsg} />
      ) : null}
      {unsealedNote ? (
        <AlertBanner tone="info" title="Confirmed on Server" description={unsealedNote} />
      ) : null}

      {receipt ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border-2 border-[#239B73] bg-[#239B73]/5 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-[#239B73]">
              Successfully Submitted — Server Confirmed
            </h3>
            <StatusBadge variant="OK" label={receipt.status} />
          </div>
          <p className="text-xs text-[#25263A]">
            Save these credentials to track updates or add details later. Received by ORBITRA server at{' '}
            {new Date(receipt.serverReceivedAt).toLocaleString()}.
          </p>
          <div className="grid gap-2 rounded-lg border border-[#EAE8F1] bg-white p-3 font-mono text-xs sm:grid-cols-2">
            <div>
              Reference Code: <strong className="text-[#25263A]">{receipt.referenceCode}</strong>
            </div>
            <div className="break-all">
              Tracking Secret: <strong className="text-[#25263A]">{receipt.trackingSecret}</strong>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                  void navigator.clipboard.writeText(
                    `ORBITRA Ref: ${receipt.referenceCode} | Secret: ${receipt.trackingSecret}`
                  );
                  setCopiedReceipt(true);
                }
              }}
            >
              {copiedReceipt ? 'Copied Credentials' : 'Copy Reference & Secret'}
            </Button>
            {onUseTrackingCredentials ? (
              <Button
                type="button"
                variant="primary"
                onClick={() =>
                  onUseTrackingCredentials({
                    referenceCode: receipt.referenceCode,
                    trackingSecret: receipt.trackingSecret
                  })
                }
              >
                Open Live Tracker (/track)
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {queuedDrafts.length > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Outbox Queue:</strong> {queuedDrafts.length} report(s) saved locally and awaiting server confirmation.
          </span>
          {isOnline ? (
            <Button type="button" variant="secondary" onClick={() => void flushOutbox()}>
              Retry Outbox Now
            </Button>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <EmergencyLocationPicker
          districts={districts}
          localities={localities}
          districtId={districtId}
          localityId={localityId}
          addressText={addressText}
          landmarkText={landmarkText}
          gpsLocation={gpsLocation}
          gpsCapturedAt={gpsCapturedAt}
          locationSource={locationSource}
          savedLocationId={savedLocationId}
          savedLocations={savedLocations}
          isOnline={isOnline}
          onDistrictChange={setDistrictId}
          onLocalityChange={setLocalityId}
          onAddressChange={setAddressText}
          onLandmarkChange={setLandmarkText}
          onSelectLiveGps={(pt, capturedIso) => {
            setGpsLocation(pt);
            setGpsCapturedAt(capturedIso);
            setSavedLocationId(null);
            setLocationSource('LIVE_GPS');
          }}
          onSelectMapPin={(pt) => {
            setGpsLocation(pt);
            setGpsCapturedAt(null);
            setSavedLocationId(null);
            setLocationSource('MANUAL');
          }}
          onSelectSavedLocation={(loc) => {
            setSavedLocationId(loc.id);
            setLocationSource(loc.locationType === 'WORK' ? 'SAVED_WORKPLACE' : 'SAVED_HOME');
            setAddressText(loc.addressText);
            setLandmarkText(loc.landmarkText ?? '');
            if (loc.districtId) setDistrictId(loc.districtId);
            if (loc.localityId) setLocalityId(loc.localityId);
            setGpsLocation({ lat: loc.lat, lng: loc.lng });
            setGpsCapturedAt(null);
          }}
          onSwitchToManualLocation={() => {
            setSavedLocationId(null);
            setGpsCapturedAt(null);
            setLocationSource('MANUAL');
          }}
        />

        <div className="rounded-xl border border-[#EAE8F1] bg-white p-4 space-y-3">
          <div>
            <span className="block text-xs font-bold text-[#25263A] mb-2">
              1. Emergency Category *
            </span>
            <div className="grid gap-2 sm:grid-cols-4">
              {DISTRESS_REQUEST_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryCode(cat)}
                  className={`min-h-[42px] rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    categoryCode === cat
                      ? 'border-[#6257D9] bg-[#6257D9] text-white'
                      : 'border-[#EAE8F1] bg-[#F4F2FA]/60 text-[#25263A] hover:border-[#8B82E8]'
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-bold text-[#25263A] mb-2">
                2. Citizen-Reported Urgency * (Not auto-set)
              </span>
              <div className="grid grid-cols-2 gap-2">
                {DISTRESS_URGENCY_LEVELS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUrgencyLevel(u)}
                    className={`min-h-[40px] rounded-lg border px-2 text-xs font-bold transition ${
                      urgencyLevel === u
                        ? u === 'CRITICAL'
                          ? 'border-[#D94B55] bg-[#D94B55] text-white'
                          : 'border-[#6257D9] bg-[#6257D9] text-white'
                        : 'border-[#EAE8F1] bg-white text-[#25263A] hover:border-[#8B82E8]'
                    }`}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <label className="text-xs font-bold text-[#25263A]">
              3. People Needing Assistance *
              <input
                type="number"
                min={1}
                max={500}
                value={affectedCountInput}
                onChange={(e) => setAffectedCountInput(e.target.value)}
                className="mt-2 min-h-[42px] w-full rounded-lg border border-[#EAE8F1] bg-white px-3 text-sm text-[#25263A]"
              />
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-[#EAE8F1] bg-white p-4 space-y-3">
          <label className="block text-xs font-bold text-[#25263A]">
            4. Situation Description (Editable Text & Optional Voice Input)
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Example: Four people on the first floor, floodwater entering lobby, one elderly person needs stair help."
              className="mt-1.5 w-full rounded-lg border border-[#EAE8F1] bg-white p-3 text-sm text-[#25263A]"
            />
          </label>
          <VoiceTranscriptButton
            locale={locale}
            isOnline={isOnline}
            disabled={submissionState === 'SENDING'}
            onAppendTranscript={(spoken) => {
              setUsedVoiceInput(true);
              setNotes((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
            }}
          />
        </div>

        <div className="rounded-xl border border-[#EAE8F1] bg-white p-4 space-y-3">
          {isCitizen && citizenProfile && !editContactOverride ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EAE8F1] bg-[#F4F2FA] px-3 py-2.5 text-xs text-[#25263A]">
              <span>
                <strong>Using Citizen Profile Contact:</strong>{' '}
                {contactName || citizenProfile.fullName}
                {contactPhone || citizenProfile.phone
                  ? ` • ${contactPhone || citizenProfile.phone}`
                  : ''}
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
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-[#25263A]">
                Contact Name (Optional)
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Your name or caller name"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
                />
              </label>
              <label className="text-xs font-semibold text-[#25263A]">
                Callback Mobile Number (Optional)
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-[#EAE8F1] px-3 text-sm"
                />
              </label>
            </div>
          )}

          {isCitizen && citizenProfile ? (
            <label className="flex items-start gap-2 rounded-lg border border-[#6257D9]/25 bg-[#F4F2FA] p-3 text-xs text-[#25263A]">
              <input
                type="checkbox"
                checked={includeProfileHouseholdContext}
                onChange={(e) => setIncludeProfileHouseholdContext(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#6257D9]"
              />
              <span>
                <strong>Consented Minimal Profile Context:</strong> Include household count (
                {citizenProfile.householdMemberCount ?? 'unset'}) and residence type (
                {citizenProfile.residenceType ?? 'unset'}) with this report so coordinators can plan rescue capacity. Full profile records stay private.
              </span>
            </label>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="submit"
            variant="danger"
            disabled={submissionState === 'SENDING'}
            className="min-h-[48px] px-6 text-sm font-bold"
          >
            {submissionState === 'SENDING'
              ? 'Submitting to ORBITRA...'
              : 'Submit Quick Emergency Report'}
          </Button>
          <span className="text-[11px] text-[#77798B]">
            Submission reuses ORBITRA distress workflow • Idempotent • No AI triage
          </span>
        </div>
      </form>
    </section>
  );
}

export default QuickEmergencyPanel;
