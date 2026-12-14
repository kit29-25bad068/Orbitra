import React, { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CODES,
  type NotificationDetailResponse,
  type NotificationItem,
  type NotificationReadResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export interface NotificationsPanelProps {
  onUnreadCountChange?: (count: number) => void;
}

export function NotificationsPanel({ onUnreadCountChange }: NotificationsPanelProps = {}) {
  const { t } = useI18n();
  const { session } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, NotificationDetailResponse>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailErrorMsg, setDetailErrorMsg] = useState<string | null>(null);

  const canReadSim = Boolean(session?.permissions.includes(PERMISSION_CODES.SIMULATION_READ));

  const loadNotifications = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const sim = includeSimulated && canReadSim ? 'true' : 'false';
      const res = await apiRequest<{ items: NotificationItem[] }>(
        `/notifications?includeSimulated=${sim}&unreadOnly=${unreadOnly ? 'true' : 'false'}`
      );
      const nextItems = res.items ?? [];
      setItems(nextItems);
      onUnreadCountChange?.(nextItems.filter((n) => !n.readAt).length);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading notifications.');
    } finally {
      setLoading(false);
    }
  }, [session, includeSimulated, canReadSim, unreadOnly, onUnreadCountChange]);

  useEffect(() => {
    void loadNotifications();
    if (!session) return;
    const timer = setInterval(() => {
      void loadNotifications();
    }, 10_000);
    return () => clearInterval(timer);
  }, [loadNotifications, session]);

  if (!session) return null;

  const handleMarkRead = async (id: string) => {
    setErrorMsg(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<NotificationReadResponse>(`/notifications/${id}/read`, {
        method: 'POST',
        csrfToken: session.csrfToken,
        body: {}
      });
      setActionMsg(`Marked notification ${res.id.slice(0, 8)} read.`);
      await loadNotifications();
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Mark read failed.');
    }
  };

  const handleToggleDetail = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      setDetailErrorMsg(null);
      return;
    }
    setExpandedId(id);
    setDetailErrorMsg(null);
    setDetailLoadingId(id);
    try {
      const sim = includeSimulated && canReadSim ? 'true' : 'false';
      const detail = await apiRequest<NotificationDetailResponse>(
        `/notifications/${id}/detail?includeSimulated=${sim}`
      );
      setDetailCache((prev) => ({ ...prev, [id]: detail }));
    } catch (err) {
      setDetailErrorMsg(
        err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading notification details.'
      );
    } finally {
      setDetailLoadingId(null);
    }
  };

  return (
    <section
      aria-labelledby="notifications-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="notifications-heading" className="text-lg font-bold text-slate-900">
          {t('notifications.heading')} ({items.length})
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
            />
            Unread only
          </label>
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
          <Button variant="secondary" disabled={loading} onClick={() => void loadNotifications()}>
            Refresh
          </Button>
        </div>
      </div>

      <AlertBanner tone="info" title="SMS Channel Status" description={t('notifications.smsDeferredNotice')} />
      {errorMsg ? <AlertBanner tone="warning" title={t('notifications.heading')} description={errorMsg} /> : null}
      {actionMsg ? <AlertBanner tone="info" title={t('status.serverConfirmed')} description={actionMsg} /> : null}

      {items.length === 0 ? (
        <p className="text-xs text-slate-600">No notifications in authorized scope.</p>
      ) : (
        <ul className="space-y-2 text-xs">
          {items.map((n) => {
            const isExpanded = expandedId === n.id;
            const detail = detailCache[n.id];
            const distress = detail?.distressSummary;
            const alert = detail?.alertSummary;
            const vulnerabilityFlags = distress
              ? [
                  distress.hasMedicalNeed ? 'Medical Need' : null,
                  distress.hasInfant ? 'Infant Care' : null,
                  distress.hasElderly ? 'Elderly Assistance' : null,
                  distress.hasMobilityNeed ? 'Mobility Support' : null
                ].filter((v): v is string => v !== null)
              : [];

            return (
              <li key={n.id} className="flex flex-col gap-3 rounded border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {n.isSimulated ? <StatusBadge variant="SIMULATED" label={t('status.simulatedBadge')} /> : null}
                      <span className="font-semibold text-slate-900">{n.eventType}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">{n.channel}</span>
                      {n.deliveryStatus ? (
                        <StatusBadge
                          variant={n.deliveryStatus === 'DELIVERED' ? 'OK' : 'LOCAL_ONLY'}
                          label={n.deliveryStatus}
                        />
                      ) : null}
                    </div>
                    <p className="text-slate-700">{String(n.payload?.['summaryText'] ?? n.eventType)}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(n.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" onClick={() => void handleToggleDetail(n.id)}>
                      {isExpanded ? 'Hide Details' : 'View Details'}
                    </Button>
                    {!n.readAt ? (
                      <Button variant="secondary" onClick={() => void handleMarkRead(n.id)}>
                        {t('notifications.markReadAction')}
                      </Button>
                    ) : (
                      <span className="text-emerald-700 font-semibold">Read</span>
                    )}
                  </div>
                </div>

                {isExpanded ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                    {detailLoadingId === n.id ? (
                      <p className="text-slate-600">Loading notification details...</p>
                    ) : detailErrorMsg ? (
                      <AlertBanner tone="warning" title="Detail Lookup Failed" description={detailErrorMsg} />
                    ) : detail ? (
                      <>
                        {distress ? (
                          <div className="space-y-3">
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">Reference Code</p>
                                <p className="font-mono font-semibold text-slate-900">{distress.referenceCode}</p>
                              </div>
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">Category &amp; Urgency</p>
                                <p className="font-semibold text-slate-900">
                                  {distress.categoryCode} &bull; {distress.urgencyLevel}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">Request Status</p>
                                <p className="font-semibold text-slate-900">{distress.status}</p>
                              </div>
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">Affected People</p>
                                <p className="font-semibold text-slate-900">
                                  {distress.affectedCount}
                                  {vulnerabilityFlags.length > 0 ? ` (${vulnerabilityFlags.join(', ')})` : ''}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">District &amp; Village / Locality</p>
                                <p className="font-semibold text-slate-900">
                                  {[distress.districtName, distress.localityName].filter(Boolean).join(' — ') ||
                                    'Not specified'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[11px] font-medium text-slate-500">Location Capture &amp; Submitted</p>
                                <p className="text-slate-800">
                                  {distress.locationSource} &bull; {new Date(distress.submittedAt).toLocaleString()}
                                </p>
                              </div>
                            </div>

                            {distress.piiAccessGranted && !distress.anonymized ? (
                              <div className="rounded border border-slate-200 bg-white p-3 space-y-2">
                                <p className="font-semibold text-slate-900">Caller &amp; Dispatch Location Details</p>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">Caller Name</p>
                                    <p className="text-slate-900">{distress.contactName ?? 'Not provided'}</p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">Contact Number</p>
                                    <p className="text-slate-900">{distress.contactPhone ?? 'Not provided'}</p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">Address</p>
                                    <p className="text-slate-900">{distress.addressText ?? 'Not provided'}</p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">Landmark</p>
                                    <p className="text-slate-900">{distress.landmarkText ?? 'Not provided'}</p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">GPS Coordinates</p>
                                    <p className="font-mono text-slate-900">
                                      {distress.location
                                        ? `${distress.location.lat.toFixed(5)}, ${distress.location.lng.toFixed(5)}`
                                        : 'Not provided'}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-medium text-slate-500">Situation Notes</p>
                                    <p className="text-slate-900">{distress.notes ?? 'None provided'}</p>
                                  </div>
                                </div>
                              </div>
                            ) : distress.piiRestrictionReason ? (
                              <AlertBanner
                                tone="info"
                                title="Privacy & Role Access Policy"
                                description={distress.piiRestrictionReason}
                              />
                            ) : null}
                          </div>
                        ) : alert ? (
                          <div className="space-y-2 rounded border border-slate-200 bg-white p-3">
                            <p className="font-semibold text-slate-900">{alert.officialTitle}</p>
                            <p className="text-[11px] text-slate-600">
                              {alert.hazardCategory} &bull; {alert.severity} &bull; {alert.status}
                              {alert.issuedAt ? ` • Issued ${new Date(alert.issuedAt).toLocaleString()}` : ''}
                            </p>
                            <p className="text-slate-800 whitespace-pre-line">{alert.officialBody}</p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <p className="text-[11px] font-medium text-slate-500">Event Type</p>
                              <p className="font-semibold text-slate-900">{detail.notification.eventType}</p>
                            </div>
                            <div>
                              <p className="text-[11px] font-medium text-slate-500">Channel &amp; Delivery</p>
                              <p className="text-slate-900">
                                {detail.notification.channel} ({detail.notification.deliveryStatus ?? 'N/A'})
                              </p>
                            </div>
                            <div className="sm:col-span-2">
                              <p className="text-[11px] font-medium text-slate-500">Message Summary</p>
                              <p className="text-slate-900">
                                {String(detail.notification.payload?.['summaryText'] ?? detail.notification.eventType)}
                              </p>
                            </div>
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default NotificationsPanel;
