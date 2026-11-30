import React, { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CODES,
  type NotificationItem,
  type NotificationReadResponse
} from '@orbitra/shared';
import { apiRequest, ApiRequestError } from '../api/client.js';
import { useAuth } from '../auth/AuthContext.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { AlertBanner } from './AlertBanner.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

export function NotificationsPanel() {
  const { t } = useI18n();
  const { session } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [includeSimulated, setIncludeSimulated] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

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
      setItems(res.items ?? []);
    } catch (err) {
      setErrorMsg(err instanceof ApiRequestError ? `${err.code}: ${err.message}` : 'Failed loading notifications.');
    } finally {
      setLoading(false);
    }
  }, [session, includeSimulated, canReadSim, unreadOnly]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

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
          {items.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-3">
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
              </div>
              {!n.readAt ? (
                <Button variant="secondary" onClick={() => void handleMarkRead(n.id)}>
                  {t('notifications.markReadAction')}
                </Button>
              ) : (
                <span className="text-emerald-700 font-semibold">Read</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default NotificationsPanel;
