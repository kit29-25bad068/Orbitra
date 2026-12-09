import React from 'react';
import { IconDatabase, IconRefresh, IconWifi, IconWifiOff } from '../design-system/Icons.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { Button } from './Button.js';

export interface OfflineHonestyBannerProps {
  isOnline: boolean;
  hasLocalUnsyncedItems?: boolean;
  queuedCount?: number;
  storageWarning?: string | null;
  syncingNow?: boolean;
  onSyncNow?: () => void;
}

/**
 * Offline UX Honesty Guard (07_OFFLINE_AND_FALLBACK.md §3.1):
 * Explicitly separates Network Connectivity, Offline Storage Persistence, and Sync Queue state.
 */
export function OfflineHonestyBanner({
  isOnline,
  hasLocalUnsyncedItems = false,
  queuedCount = 0,
  storageWarning = null,
  syncingNow = false,
  onSyncNow
}: OfflineHonestyBannerProps) {
  const { t } = useI18n();

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* 1. Network State */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${
              isOnline
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            {isOnline ? <IconWifi className="h-3.5 w-3.5" /> : <IconWifiOff className="h-3.5 w-3.5" />}
            <span>Network: {isOnline ? t('status.online') : t('status.offlineCached')}</span>
          </span>

          {/* 2. Offline Storage State (independent of network) */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${
              storageWarning
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-slate-200 bg-slate-50 text-slate-700'
            }`}
          >
            <IconDatabase className="h-3.5 w-3.5" />
            <span>
              Offline Storage:{' '}
              {storageWarning ? 'Persistent storage unavailable' : 'Persistent storage active'}
            </span>
          </span>

          {/* 3. Sync Queue State */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold ${
              queuedCount > 0
                ? 'border-blue-200 bg-blue-50 text-blue-900'
                : 'border-slate-200 bg-slate-50 text-slate-600'
            }`}
          >
            <IconRefresh className="h-3.5 w-3.5" />
            <span>Sync Queue: {queuedCount} pending</span>
          </span>
        </div>

        {isOnline && queuedCount > 0 && onSyncNow ? (
          <Button variant="secondary" disabled={syncingNow} onClick={onSyncNow}>
            {t('offline.syncNowAction')} ({queuedCount})
          </Button>
        ) : null}
      </div>

      {(!isOnline || hasLocalUnsyncedItems) && (
        <p className="mt-2 text-xs font-medium text-amber-900">{t('status.localOnlyBanner')}</p>
      )}
      {storageWarning && (
        <p className="mt-1 text-xs text-slate-600">{storageWarning}</p>
      )}
    </div>
  );
}
