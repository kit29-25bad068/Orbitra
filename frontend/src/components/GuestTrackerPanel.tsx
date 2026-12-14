import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DISTRESS_URGENCY_LEVELS,
  DistressAppendResponseSchema,
  DistressTrackRedactedResponseSchema,
  SsePollResponseSchema,
  type DistressTrackRedactedResponse,
  type DistressUrgencyLevel,
  type SseEventItem
} from '@orbitra/shared';
import { API_BASE_URL, apiRequest, ApiRequestError, getClientDeviceToken } from '../api/client.js';
import { useI18n } from '../i18n/I18nProvider.js';
import {
  listRecentDistressReceipts,
  type RecentDistressReceiptSummary
} from '../offline/recentRequestsStore.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface GuestTrackerPanelProps {
  isOnline: boolean;
  initialCredentials?: { referenceCode: string; trackingSecret: string } | null;
}

export function GuestTrackerPanel({ isOnline, initialCredentials }: GuestTrackerPanelProps) {
  const { t } = useI18n();
  const [recentReceipts] = useState<RecentDistressReceiptSummary[]>(() =>
    listRecentDistressReceipts()
  );
  const [referenceCode, setReferenceCode] = useState(
    initialCredentials?.referenceCode || recentReceipts[0]?.referenceCode || ''
  );
  const [trackingSecret, setTrackingSecret] = useState(initialCredentials?.trackingSecret ?? '');
  const [tracked, setTracked] = useState<DistressTrackRedactedResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appendMsg, setAppendMsg] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<'IDLE' | 'SSE' | 'POLLING'>('IDLE');
  const [guestEvents, setGuestEvents] = useState<SseEventItem[]>([]);
  const lastSeqRef = useRef(0);

  // Relative Append fields
  const [updateNote, setUpdateNote] = useState('');
  const [affectedCountDelta, setAffectedCountDelta] = useState(0);
  const [updatedWaterDepthCm, setUpdatedWaterDepthCm] = useState('');
  const [updatedUrgency, setUpdatedUrgency] = useState<DistressUrgencyLevel | ''>('');

  useEffect(() => {
    if (initialCredentials) {
      setReferenceCode(initialCredentials.referenceCode);
      setTrackingSecret(initialCredentials.trackingSecret);
    }
  }, [initialCredentials]);

  const fetchTrackView = useCallback(
    async (refCode: string, secret: string) => {
      const res = await apiRequest<unknown>('/distress-requests/track', {
        method: 'POST',
        body: { referenceCode: refCode.trim(), trackingSecret: secret },
        headers: { 'X-Client-Device-Token': getClientDeviceToken() }
      });
      const parsed = DistressTrackRedactedResponseSchema.parse(res);
      setTracked(parsed);
      return parsed;
    },
    []
  );

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setAppendMsg(null);
    try {
      await fetchTrackView(referenceCode, trackingSecret);
    } catch (err) {
      setTracked(null);
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Tracking failed.');
    }
  };

  const handleAppend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tracked) return;
    setErrorMsg(null);
    setAppendMsg(null);
    const trimmedNote = updateNote.trim();
    if (trimmedNote.length < 2) {
      setErrorMsg('Update note must be at least 2 characters.');
      return;
    }
    if (!Number.isInteger(affectedCountDelta) || affectedCountDelta < -50 || affectedCountDelta > 50) {
      setErrorMsg('Affected count delta must be an integer between -50 and 50.');
      return;
    }
    const parsedDepth = updatedWaterDepthCm.trim() ? Number(updatedWaterDepthCm.trim()) : undefined;
    if (parsedDepth !== undefined && (!Number.isInteger(parsedDepth) || parsedDepth < 0 || parsedDepth > 2000)) {
      setErrorMsg('Updated water depth must be between 0 and 2000 cm.');
      return;
    }
    const clientUpdateId = crypto.randomUUID();
    try {
      const res = await apiRequest<unknown>(`/distress-requests/${tracked.requestId}/append`, {
        method: 'POST',
        headers: {
          'Idempotency-Key': clientUpdateId,
          Authorization: `Bearer ${trackingSecret}`,
          'X-Reference-Code': referenceCode.trim()
        },
        body: {
          actorMode: 'GUEST',
          clientUpdateId,
          referenceCode: referenceCode.trim(),
          updateNote: trimmedNote,
          affectedCountDelta,
          ...(parsedDepth !== undefined ? { updatedWaterDepthCm: parsedDepth } : {}),
          ...(updatedUrgency ? { updatedUrgency } : {})
        }
      });
      const parsed = DistressAppendResponseSchema.parse(res);
      setAppendMsg(`Update #${parsed.sequenceNo} confirmed (affected count: ${parsed.effectiveAffectedCount}).`);
      setUpdateNote('');
      setAffectedCountDelta(0);
      await fetchTrackView(referenceCode, trackingSecret);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Append failed.');
    }
  };

  // Guest fetch()-based SSE + Polling Fallback (OA-04, Bearer + X-Reference-Code headers)
  useEffect(() => {
    if (!tracked || !isOnline || !referenceCode.trim() || !trackingSecret) {
      setStreamMode('IDLE');
      return;
    }

    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let active = true;

    const runPoll = async () => {
      if (!active) return;
      setStreamMode('POLLING');
      try {
        const res = await fetch(
          `${API_BASE_URL}/events/poll?sinceEventId=${lastSeqRef.current}`,
          {
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${trackingSecret}`,
              'X-Reference-Code': referenceCode.trim()
            },
            signal: controller.signal
          }
        );
        if (!res.ok) return;
        const parsed = SsePollResponseSchema.safeParse(await res.json());
        if (!parsed.success) return;
        if (parsed.data.resyncRequired) {
          lastSeqRef.current = parsed.data.latestEventSeq;
          return;
        }
        if (parsed.data.events.length > 0) {
          lastSeqRef.current = parsed.data.events[parsed.data.events.length - 1]!.eventSeq;
          setGuestEvents((prev) => [...parsed.data.events.reverse(), ...prev].slice(0, 8));
        }
      } catch {
        // Ignore abort/transient poll failure
      }
    };

    const connectSse = async () => {
      try {
        const resp = await fetch(`${API_BASE_URL}/events`, {
          cache: 'no-store',
          headers: {
            Accept: 'text/event-stream',
            Authorization: `Bearer ${trackingSecret}`,
            'X-Reference-Code': referenceCode.trim(),
            'Last-Event-ID': String(lastSeqRef.current)
          },
          signal: controller.signal
        });
        if (!resp.ok || !resp.body) {
          throw new Error('Guest SSE unavailable');
        }
        setStreamMode('SSE');
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((l) => l.startsWith('data:'))
              ?.slice(5)
              .trim();
            if (!dataLine) continue;
            try {
              const rawObj = JSON.parse(dataLine) as SseEventItem & { eventSeq?: number };
              if (typeof rawObj.eventSeq === 'number') {
                lastSeqRef.current = rawObj.eventSeq;
                setGuestEvents((prev) => [rawObj, ...prev].slice(0, 8));
              }
            } catch {
              // Ignore keepalive / malformed chunk
            }
          }
        }
      } catch {
        if (!active || controller.signal.aborted) return;
        await runPoll();
        pollTimer = setInterval(() => {
          void runPoll();
        }, 12_000);
      }
    };

    void connectSse();
    return () => {
      active = false;
      controller.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [tracked, isOnline, referenceCode, trackingSecret]);

  return (
    <section
      id="track-request-section"
      aria-labelledby="track-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="track-heading" className="text-lg font-bold text-slate-900">
          {t('track.heading')}
        </h2>
        {streamMode !== 'IDLE' ? (
          <StatusBadge
            variant="SERVER_CONFIRMED"
            label={streamMode === 'SSE' ? t('alerts.liveStreamLabel') : t('alerts.pollingFallbackLabel')}
          />
        ) : null}
      </div>

      {errorMsg ? (
        <div className="mt-3">
          <AlertBanner tone="warning" title={t('track.heading')} description={errorMsg} />
        </div>
      ) : null}

      <form onSubmit={(e) => void handleLookup(e)} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-800">
          Reference Code
          <input
            type="text"
            value={referenceCode}
            onChange={(e) => setReferenceCode(e.target.value)}
            placeholder="ORB-TN-XXXXXXXX"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            required
          />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Tracking Secret
          <input
            type="password"
            value={trackingSecret}
            onChange={(e) => setTrackingSecret(e.target.value)}
            placeholder="Secret key"
            className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            required
          />
        </label>
        <div className="sm:col-span-2">
          <Button type="submit">{t('track.lookupAction')}</Button>
        </div>
      </form>

      {recentReceipts.length > 0 && !tracked && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <p className="font-bold text-slate-800">Recent Requests Submitted From This Browser</p>
          <p className="mt-0.5 text-slate-600">
            Select a reference code and enter your one-time tracking secret to view live status.
          </p>
          <ul className="mt-2 space-y-1.5">
            {recentReceipts.map((item) => (
              <li
                key={item.requestId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2"
              >
                <span>
                  <strong className="font-mono text-slate-900">{item.referenceCode}</strong> •{' '}
                  {item.categoryCode} ({item.urgencyLevel}) •{' '}
                  {item.localityName ? `${item.districtName} / ${item.localityName}` : item.districtName}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setReferenceCode(item.referenceCode)}
                >
                  Use Reference Code
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tracked ? (
        <div className="mt-4 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-mono text-sm font-bold text-slate-900">{tracked.referenceCode}</span>
              <span className="ml-2 text-xs text-slate-600">
                {tracked.regionName} • {tracked.locationSummary}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {tracked.isSimulated ? (
                <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} />
              ) : null}
              <StatusBadge variant="SERVER_CONFIRMED" label={tracked.status} />
            </div>
          </div>

          <div className="grid gap-2 text-xs text-slate-800 sm:grid-cols-3">
            <div>Category: {tracked.categoryCode}</div>
            <div>Urgency: {tracked.effectiveUrgencyLevel}</div>
            <div>
              Affected: {tracked.effectiveAffectedCount} ({tracked.assignmentStatusSummary})
            </div>
          </div>

          {tracked.appendHistory.length > 0 ? (
            <ul className="space-y-1 border-t border-slate-200 pt-2 text-xs text-slate-700">
              {tracked.appendHistory.map((item) => (
                <li key={item.sequenceNo}>
                  #{item.sequenceNo} ({item.actorType}): {item.updateNote ?? '[Anonymized]'} [People:{' '}
                  {item.resultingEffectiveCount}]
                </li>
              ))}
            </ul>
          ) : null}

          {guestEvents.length > 0 ? (
            <div className="rounded border border-blue-200 bg-blue-50 p-2 text-xs text-blue-950">
              {guestEvents[0]!.payload.summaryText}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleAppend(e)} className="border-t border-slate-200 pt-3 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">{t('track.appendHeading')}</h3>
            {appendMsg ? (
              <AlertBanner tone="info" title={t('status.serverConfirmed')} description={appendMsg} />
            ) : null}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="sm:col-span-2 text-xs font-medium text-slate-800">
                Update Note
                <input
                  type="text"
                  minLength={2}
                  value={updateNote}
                  onChange={(e) => setUpdateNote(e.target.value)}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  required
                />
              </label>
              <label className="text-xs font-medium text-slate-800">
                Affected Count Delta
                <input
                  type="number"
                  min={-50}
                  max={50}
                  value={affectedCountDelta}
                  onChange={(e) => setAffectedCountDelta(Number(e.target.value) || 0)}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-800">
                Updated Water Depth (cm)
                <input
                  type="number"
                  min={0}
                  max={2000}
                  value={updatedWaterDepthCm}
                  onChange={(e) => setUpdatedWaterDepthCm(e.target.value)}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-800">
                Updated Urgency (Optional)
                <select
                  value={updatedUrgency}
                  onChange={(e) => setUpdatedUrgency(e.target.value as DistressUrgencyLevel | '')}
                  className="mt-1 block min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Unchanged</option>
                  {DISTRESS_URGENCY_LEVELS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Button type="submit">{t('track.appendAction')}</Button>
          </form>

      {recentReceipts.length > 0 && !tracked && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <p className="font-bold text-slate-800">Recent Requests Submitted From This Browser</p>
          <p className="mt-0.5 text-slate-600">
            Select a reference code and enter your one-time tracking secret to view live status.
          </p>
          <ul className="mt-2 space-y-1.5">
            {recentReceipts.map((item) => (
              <li
                key={item.requestId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2"
              >
                <span>
                  <strong className="font-mono text-slate-900">{item.referenceCode}</strong> •{' '}
                  {item.categoryCode} ({item.urgencyLevel}) •{' '}
                  {item.localityName ? `${item.districtName} / ${item.localityName}` : item.districtName}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setReferenceCode(item.referenceCode)}
                >
                  Use Reference Code
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
        </div>
      ) : null}
    </section>
  );
}
