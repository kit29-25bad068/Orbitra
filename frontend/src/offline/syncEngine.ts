import { useCallback, useEffect, useRef, useState } from 'react';
import { requestPersistentStorage } from './orbitraOfflineDb.js';

export const SYNC_BACKOFF_SCHEDULE_MS = [2_000, 5_000, 15_000, 45_000, 120_000] as const;

export const ORBITRA_BACKGROUND_SYNC_TAG = 'orb-sync-queue';

export const WORKBOX_NO_STORE_PATTERNS = [
  '/api/v1/auth/',
  '/api/v1/coordinator/',
  '/api/v1/admin/',
  '/api/v1/distress-requests/track',
  '/api/v1/assignments'
] as const;

export interface StoragePersistenceReport {
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  warning: string | null;
}

export async function checkStoragePersistenceAndQuota(): Promise<StoragePersistenceReport> {
  const persistState = await requestPersistentStorage();
  const persisted = persistState === 'persisted';
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let warning: string | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
      quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
      if (usageBytes !== null && quotaBytes !== null && quotaBytes > 0) {
        const ratio = usageBytes / quotaBytes;
        if (ratio >= 0.85) {
          warning = `Device storage is ${Math.round(ratio * 100)}% full; sync queued reports promptly to prevent browser eviction.`;
        }
      }
    } catch {
      // Storage estimate unavailable in private/jsdom context
    }
  }

  if (!warning && persistState === 'not_persisted') {
    warning =
      'Browser did not grant persistent offline storage; queued reports could be cleared under severe storage pressure.';
  }

  return { persisted, usageBytes, quotaBytes, warning };
}

interface SyncCapableRegistration extends ServiceWorkerRegistration {
  sync?: {
    register: (tag: string) => Promise<void>;
  };
}

export async function registerBackgroundSyncTag(tag: string = ORBITRA_BACKGROUND_SYNC_TAG): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const reg = (await navigator.serviceWorker.ready) as SyncCapableRegistration;
    if (reg.sync && typeof reg.sync.register === 'function') {
      await reg.sync.register(tag);
      return true;
    }
  } catch {
    // BackgroundSync unavailable or denied; foreground hybrid lifecycle triggers remain active
  }
  return false;
}

export interface HybridSyncOptions {
  isOnline: boolean;
  hasQueuedItems: boolean;
  onTriggerSync: () => Promise<void> | void;
}

export function useHybridSyncScheduler({
  isOnline,
  hasQueuedItems,
  onTriggerSync
}: HybridSyncOptions) {
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [syncingNow, setSyncingNow] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);

  const runSync = useCallback(async () => {
    if (!isOnline || inFlightRef.current) return;
    inFlightRef.current = true;
    setSyncingNow(true);
    try {
      await onTriggerSync();
    } finally {
      inFlightRef.current = false;
      setSyncingNow(false);
    }
  }, [isOnline, onTriggerSync]);

  // Reset attempt counter once queue empties
  useEffect(() => {
    if (!hasQueuedItems) {
      setRetryAttempt(0);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
  }, [hasQueuedItems]);

  // Register Chromium BackgroundSync whenever offline items remain queued
  useEffect(() => {
    if (hasQueuedItems) {
      void registerBackgroundSyncTag(ORBITRA_BACKGROUND_SYNC_TAG);
    }
  }, [hasQueuedItems]);

  // Bounded exponential backoff retry (2s -> 5s -> 15s -> 45s -> 120s)
  useEffect(() => {
    if (!isOnline || !hasQueuedItems) return;
    const delayMs =
      SYNC_BACKOFF_SCHEDULE_MS[Math.min(retryAttempt, SYNC_BACKOFF_SCHEDULE_MS.length - 1)] ?? 120_000;
    timerRef.current = setTimeout(() => {
      void runSync().then(() => {
        setRetryAttempt((prev) => Math.min(prev + 1, SYNC_BACKOFF_SCHEDULE_MS.length - 1));
      });
    }, delayMs);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isOnline, hasQueuedItems, retryAttempt, runSync]);

  // Lifecycle triggers: window online, focus, document visibilitychange
  useEffect(() => {
    const handleWakeup = () => {
      if (
        isOnline &&
        hasQueuedItems &&
        (typeof document === 'undefined' || document.visibilityState === 'visible')
      ) {
        void runSync();
      }
    };
    window.addEventListener('online', handleWakeup);
    window.addEventListener('focus', handleWakeup);
    document.addEventListener('visibilitychange', handleWakeup);
    return () => {
      window.removeEventListener('online', handleWakeup);
      window.removeEventListener('focus', handleWakeup);
      document.removeEventListener('visibilitychange', handleWakeup);
    };
  }, [isOnline, hasQueuedItems, runSync]);

  const triggerSyncNow = useCallback(() => {
    setRetryAttempt(0);
    return runSync();
  }, [runSync]);

  return {
    retryAttempt,
    nextRetryMs: hasQueuedItems
      ? (SYNC_BACKOFF_SCHEDULE_MS[Math.min(retryAttempt, SYNC_BACKOFF_SCHEDULE_MS.length - 1)] ?? 120_000)
      : null,
    syncingNow,
    triggerSyncNow
  };
}
