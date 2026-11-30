import React from 'react';
import { useI18n } from '../i18n/I18nProvider.js';
import { Button } from './Button.js';
import { StatusBadge } from './StatusBadge.js';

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
 * Clearly separates online connectivity from unsynced device-local state.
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
      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm font-medium ${
        !isOnline || hasLocalUnsyncedItems
          ? 'border-amber-500 bg-amber-50 text-amber-950'
          : 'border-emerald-400 bg-emerald-50 text-emerald-950'
      }`}
    >
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            variant={isOnline ? 'OK' : 'LOCAL_ONLY'}
            label={isOnline ? t('status.online') : t('status.offlineCached')}
          />
          {(!isOnline || hasLocalUnsyncedItems) && <span>{t('status.localOnlyBanner')}</span>}
        </div>
        {storageWarning ? (
          <p className="text-xs text-amber-900">{storageWarning}</p>
        ) : null}
      </div>
      {isOnline && queuedCount > 0 && onSyncNow ? (
        <Button variant="secondary" disabled={syncingNow} onClick={onSyncNow}>
          {t('offline.syncNowAction')} ({queuedCount})
        </Button>
      ) : null}
    </div>
  );
}
