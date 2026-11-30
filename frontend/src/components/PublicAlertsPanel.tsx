import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  PERMISSION_CODES,
  SsePollResponseSchema,
  type PublicAlertSummary,
  type SseEventItem
} from '@orbitra/shared';
import { API_BASE_URL, apiRequest } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { loadPreparednessSnapshot, savePreparednessSnapshot } from '../offline/orbitraOfflineDb.js';
import { AlertBanner } from './AlertBanner.js';
import { StatusBadge } from './StatusBadge.js';

export interface PublicAlertsPanelProps {
  selectedRegionId: string;
  isOnline: boolean;
}

export function PublicAlertsPanel({ selectedRegionId, isOnline }: PublicAlertsPanelProps) {
  const { t, locale } = useI18n();
  const { session } = useAuth();
  const [alerts, setAlerts] = useState<PublicAlertSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<'IDLE' | 'SSE' | 'POLLING'>('IDLE');
  const [liveEvents, setLiveEvents] = useState<SseEventItem[]>([]);
  const lastEventSeqRef = useRef<number>(0);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    const cacheKey = `public_alerts:${selectedRegionId || 'all'}`;
    const query = new URLSearchParams();
    query.set('lang', locale);
    if (selectedRegionId) query.set('regionId', selectedRegionId);

    try {
      const res = await apiRequest<{ items: PublicAlertSummary[] }>(
        `/alerts?${query.toString()}`
      );
      const list = res.items ?? [];
      setAlerts(list);
      setFromOfflineCache(false);
      const syncedIso = await savePreparednessSnapshot(cacheKey, list);
      setLastSyncedAt(syncedIso);
    } catch {
      const cached = await loadPreparednessSnapshot<PublicAlertSummary[]>(cacheKey);
      if (cached) {
        setAlerts(cached.data);
        setLastSyncedAt(cached.syncedAtIso);
        setFromOfflineCache(true);
      } else {
        setAlerts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [locale, selectedRegionId]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const loadAlertsRef = useRef(loadAlerts);
  useEffect(() => {
    loadAlertsRef.current = loadAlerts;
  }, [loadAlerts]);

  const mergeLiveEvents = useCallback((incoming: SseEventItem[]) => {
    setLiveEvents((prev) => {
      const seen = new Set(prev.map((e) => e.eventSeq));
      const fresh = incoming.filter((e) => !seen.has(e.eventSeq));
      return [...fresh, ...prev].slice(0, 10);
    });
  }, []);

  // Authenticated SSE + Polling Fallback (Correction I, DEC-10)
  useEffect(() => {
    if (!session || !isOnline) {
      setStreamMode('IDLE');
      return;
    }
    if (!session.permissions.includes(PERMISSION_CODES.NOTIFICATIONS_READ_OWN)) {
      return;
    }
    if (
      session.role === 'VOLUNTEER' &&
      session.volunteerVerificationStatus !== 'VERIFIED'
    ) {
      return;
    }

    const controller = new AbortController();
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let active = true;

    const runPollFallback = async () => {
      if (!active) return;
      setStreamMode('POLLING');
      try {
        const res = await apiRequest<unknown>(
          `/events/poll?sinceEventId=${lastEventSeqRef.current}`
        );
        const parsed = SsePollResponseSchema.safeParse(res);
        if (parsed.success && active) {
          if (parsed.data.resyncRequired) {
            lastEventSeqRef.current = parsed.data.latestEventSeq;
            void loadAlertsRef.current();
          } else if (parsed.data.latestEventSeq > lastEventSeqRef.current) {
            lastEventSeqRef.current = parsed.data.latestEventSeq;
          }
          if (parsed.data.events.length > 0) {
            mergeLiveEvents(parsed.data.events);
            void loadAlertsRef.current();
          }
        }
      } catch {
        // Non-fatal fallback polling retry on next tick
      }
    };

    const connectSse = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/events`, {
          method: 'GET',
          credentials: 'include',
          signal: controller.signal,
          headers: {
            Accept: 'text/event-stream',
            'Last-Event-ID': String(lastEventSeqRef.current)
          }
        });
        if (!response.ok || !response.body) {
          await runPollFallback();
          if (active) {
            pollInterval = setInterval(() => void runPollFallback(), 15_000);
          }
          return;
        }
        if (active) setStreamMode('SSE');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() ?? '';
          for (const chunk of chunks) {
            const dataLine = chunk
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (dataLine) {
              try {
                const parsed = JSON.parse(dataLine.slice(5).trim()) as Partial<SseEventItem> & {
                  resyncRequired?: boolean;
                };
                if (typeof parsed.eventSeq === 'number') {
                  lastEventSeqRef.current = Math.max(lastEventSeqRef.current, parsed.eventSeq);
                  mergeLiveEvents([parsed as SseEventItem]);
                  void loadAlertsRef.current();
                } else if (parsed.resyncRequired) {
                  lastEventSeqRef.current =
                    typeof (parsed as { latestEventSeq?: unknown }).latestEventSeq === 'number'
                      ? ((parsed as { latestEventSeq: number }).latestEventSeq)
                      : 0;
                  void loadAlertsRef.current();
                }
              } catch {
                // Ignore malformed partial frame
              }
            }
          }
        }
      } catch {
        if (!controller.signal.aborted && active) {
          await runPollFallback();
          pollInterval = setInterval(() => void runPollFallback(), 15_000);
        }
      }
    };

    void connectSse();

    return () => {
      active = false;
      controller.abort();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [isOnline, mergeLiveEvents, session]);

  return (
    <section
      id="alerts-section"
      aria-labelledby="alerts-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="alerts-heading" className="text-lg font-bold text-slate-900">
          {t('alerts.heading')}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {streamMode === 'SSE' && (
            <StatusBadge variant="OK" label={t('alerts.liveStreamLabel')} />
          )}
          {streamMode === 'POLLING' && (
            <StatusBadge variant="DEGRADED" label={t('alerts.pollingFallbackLabel')} />
          )}
          {lastSyncedAt && (
            <StatusBadge
              variant={!isOnline || fromOfflineCache ? 'DEGRADED' : 'SERVER_CONFIRMED'}
              label={
                !isOnline || fromOfflineCache
                  ? t('status.offlineCached')
                  : t('status.serverConfirmed')
              }
            />
          )}
        </div>
      </div>

      {liveEvents.length > 0 && (
        <div className="mt-3 space-y-2">
          {liveEvents.slice(0, 3).map((ev) => (
            <AlertBanner
              key={`${ev.eventSeq}-${ev.eventType}`}
              tone={ev.isSimulated ? 'warning' : 'info'}
              title={ev.isSimulated ? `${t('status.simulatedBadge')} ${ev.eventType}` : ev.eventType}
              description={ev.payload.summaryText}
            />
          ))}
        </div>
      )}

      {loading ? (
        <p className="mt-4 text-sm text-slate-600">...</p>
      ) : alerts.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">{t('alerts.noAlerts')}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {alerts.map((alert) => {
            const matchedTranslation = alert.translations.find((tr) => tr.languageCode === locale);
            const title = matchedTranslation?.translatedTitle ?? alert.officialTitle;
            const body = matchedTranslation?.translatedBody ?? alert.officialBody;
            const isExpired = Boolean(alert.expiresAt && Date.parse(alert.expiresAt) <= Date.now());

            return (
              <li
                key={alert.id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900">{title}</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {isExpired && <StatusBadge variant="DOWN" label="EXPIRED" />}
                    <StatusBadge
                      variant={
                        alert.severity === 'EMERGENCY' || alert.severity === 'WARNING'
                          ? 'DOWN'
                          : 'DEGRADED'
                      }
                      label={`${alert.hazardCategory} • ${alert.severity}`}
                    />
                    <StatusBadge
                      variant={
                        matchedTranslation
                          ? matchedTranslation.contentTier
                          : 'OFFICIAL_ORIGINAL'
                      }
                      label={
                        matchedTranslation
                          ? matchedTranslation.contentTier === 'REVIEWED_SIMPLIFIED'
                            ? t('tier.reviewedSimplified')
                            : t('tier.translated')
                          : t('tier.official')
                      }
                    />
                  </div>
                </div>
                <p className="mt-2 text-slate-800">{body}</p>
                {matchedTranslation ? (
                  <p className="mt-2 text-xs font-semibold text-blue-900">
                    {matchedTranslation.safetyInstructions}
                  </p>
                ) : (
                  <p className="mt-2 text-xs text-slate-600">{t('alerts.fallbackNote')}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
