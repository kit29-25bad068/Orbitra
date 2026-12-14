import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import {
  checkStoragePersistenceAndQuota,
  ORBITRA_BACKGROUND_SYNC_TAG,
  registerBackgroundSyncTag,
  SYNC_BACKOFF_SCHEDULE_MS,
  useHybridSyncScheduler,
  WORKBOX_NO_STORE_PATTERNS
} from '../src/offline/syncEngine.js';
import {
  enqueueDistressDraft,
  generateClientSealKeyB64u,
  listQueuedDistressDrafts,
  resetOfflineTestMemoryStore
} from '../src/offline/orbitraOfflineDb.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import fs from 'node:fs/promises';
import path from 'node:path';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222201';
const REQ_ID = '33333333-3333-4333-8333-333333333301';

function SchedulerHarness({
  isOnline,
  hasQueuedItems,
  onTriggerSync
}: {
  isOnline: boolean;
  hasQueuedItems: boolean;
  onTriggerSync: () => void;
}) {
  const { retryAttempt, nextRetryMs, triggerSyncNow } = useHybridSyncScheduler({
    isOnline,
    hasQueuedItems,
    onTriggerSync
  });
  return (
    <div>
      <span data-testid="retry-attempt">{retryAttempt}</span>
      <span data-testid="next-retry-ms">{nextRetryMs ?? 'none'}</span>
      <button type="button" onClick={() => void triggerSyncNow()}>
        Manual Trigger
      </button>
    </div>
  );
}

describe('@orbitra/frontend Phase 8 Offline Resilience, Workbox Exclusions & Hybrid Sync Engine', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('enforces Workbox strict no-store security rules in vite.config.ts and exposes 2s->5s->15s->45s->120s backoff + quota warning', async () => {
    expect(SYNC_BACKOFF_SCHEDULE_MS).toEqual([2_000, 5_000, 15_000, 45_000, 120_000]);
    expect(ORBITRA_BACKGROUND_SYNC_TAG).toBe('orb-sync-queue');
    expect(WORKBOX_NO_STORE_PATTERNS).toContain('/api/v1/auth/');
    expect(WORKBOX_NO_STORE_PATTERNS).toContain('/api/v1/coordinator/');
    expect(WORKBOX_NO_STORE_PATTERNS).toContain('/api/v1/admin/');
    expect(WORKBOX_NO_STORE_PATTERNS).toContain('/api/v1/distress-requests/track');
    expect(WORKBOX_NO_STORE_PATTERNS).toContain('/api/v1/assignments');

    const viteCfg = await fs.readFile(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(viteCfg).toContain("handler: 'NetworkOnly'");
    expect(viteCfg).toContain('distress-requests\\/track');
    expect(viteCfg).toContain('coordinator|admin');

    // Storage persistence warning when quota >= 85%
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => false),
        estimate: vi.fn(async () => ({ usage: 900, quota: 1000 }))
      }
    });
    const report = await checkStoragePersistenceAndQuota();
    expect(report.persisted).toBe(false);
    expect(report.warning).toContain('90% full');

    // Chromium BackgroundSync registration check
    const syncRegister = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve({ sync: { register: syncRegister } })
      }
    });
    expect(await registerBackgroundSyncTag()).toBe(true);
    expect(syncRegister).toHaveBeenCalledWith('orb-sync-queue');

    // Verify exponential backoff scheduling and visibilitychange trigger
    vi.useFakeTimers();
    const triggerSpy = vi.fn();
    render(<SchedulerHarness isOnline={true} hasQueuedItems={true} onTriggerSync={triggerSpy} />);

    expect(screen.getByTestId('next-retry-ms').textContent).toBe('2000');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('next-retry-ms').textContent).toBe('5000');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(triggerSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('next-retry-ms').textContent).toBe('15000');

    // Focus/visibilitychange triggers immediate sync attempt
    fireEvent(window, new Event('focus'));
    expect(triggerSpy).toHaveBeenCalledTimes(3);
  });

  it('recovers pre-queued IndexedDB distress draft on app startup after dropped HTTP response & verifies zero-secret storage cleanup', async () => {
    // Queue a sealed draft before mounting App (simulates full tab close & reopen after dropped response)
    const clientSubmissionId = crypto.randomUUID();
    const sealKey = generateClientSealKeyB64u();
    await enqueueDistressDraft({
      clientSubmissionId,
      replaySealKey: sealKey,
      queuedAtIso: new Date().toISOString(),
      status: 'QUEUED',
      payload: {
        clientSubmissionId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        categoryCode: 'MEDICAL',
        urgencyLevel: 'HIGH',
        affectedCount: 3,
        isSimulated: false,
        hasMedicalNeed: true,
        hasInfant: false,
        hasElderly: false,
        hasMobilityNeed: false,
        addressText: '22 Marina Loop, Chennai',
        contactPhone: '+919840099999',
        notes: 'Need insulin supply',
        locationSource: 'MANUAL',
        inputMode: 'GUIDED_FORM',
        includeProfileHouseholdContext: false
      }
    });

    let capturedSealHeader: string | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-28T10:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 }));
      }
      if (url.includes('/regions') && !url.includes('/districts')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: TN_REGION_ID,
                  code: 'TN',
                  nameEn: 'Tamil Nadu',
                  nameTranslations: { en: 'Tamil Nadu', ta: 'தமிழ்நாடு' },
                  isActive: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/regions/${TN_REGION_ID}/districts`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: TN_DISTRICT_ID,
                  regionId: TN_REGION_ID,
                  code: 'TN-CHN',
                  nameEn: 'Chennai',
                  nameTranslations: { en: 'Chennai', ta: 'சென்னை' },
                  isActive: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/distress-requests') && init?.method === 'POST') {
        const headers = new Headers(init.headers);
        capturedSealHeader = headers.get('X-Idempotency-Seal-Key') ?? undefined;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: REQ_ID,
              referenceCode: 'ORB-TN-RECOVER1',
              trackingSecret: 'recovered-one-time-guest-secret-256bits',
              status: 'RECEIVED',
              isSimulated: false,
              serverReceivedAt: '2026-11-28T10:15:00.000Z',
              expiresAt: '2027-02-26T10:15:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/report';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await screen.findByText('ORB-TN-RECOVER1');
    expect(capturedSealHeader).toBe(sealKey);
    expect(screen.getByText('recovered-one-time-guest-secret-256bits')).toBeDefined();

    await waitFor(async () => {
      expect(await listQueuedDistressDrafts()).toHaveLength(0);
    });
    expect(JSON.stringify(window.localStorage)).not.toContain('recovered-one-time-guest-secret');
  });
});
