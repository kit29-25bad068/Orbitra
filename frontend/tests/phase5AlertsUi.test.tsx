import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import { resetOfflineTestMemoryStore } from '../src/offline/orbitraOfflineDb.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const ALERT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10';
const TR_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb20';

describe('@orbitra/frontend Phase 5 Citizen Alerts, 4-Tier Fallback, Live Sync & Coordinator Console', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('displays reviewed Tamil alert translation when approved, falls back to official source language when missing, and surfaces polling event', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-27T18:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '88888888-8888-4888-8888-888888888102',
              fullName: 'Verified Volunteer',
              role: 'VOLUNTEER',
              volunteerVerificationStatus: 'VERIFIED',
              permissions: ['notifications:read_own'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'vol_csrf_token_phase5',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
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
      // SSE stream unavailable -> forces authenticated polling fallback (Correction I)
      if (url.includes('/events') && !url.includes('/events/poll')) {
        return Promise.reject(new Error('SSE stream dropped'));
      }
      if (url.includes('/events/poll')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [
                {
                  eventSeq: 1,
                  eventType: 'ALERT_PUBLISHED',
                  regionId: TN_REGION_ID,
                  isSimulated: false,
                  payload: {
                    entityType: 'ALERT',
                    entityId: ALERT_ID,
                    newStatus: 'PUBLISHED',
                    summaryText: 'WARNING: Adyar River Rising'
                  },
                  createdAt: '2026-11-27T18:01:00.000Z'
                }
              ],
              latestEventSeq: 1,
              resyncRequired: false
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/alerts')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ALERT_ID,
                  regionId: TN_REGION_ID,
                  hazardCategory: 'FLOOD',
                  severity: 'WARNING',
                  status: 'PUBLISHED',
                  isSimulated: false,
                  officialTitle: 'Adyar Basin Flood Warning',
                  officialBody: 'Move to higher relief shelters immediately.',
                  sourceLanguage: 'en',
                  issuedAt: '2026-11-27T18:00:00.000Z',
                  expiresAt: null,
                  translations: [
                    {
                      id: TR_ID,
                      languageCode: 'ta',
                      contentTier: 'TRANSLATED',
                      provenance: 'HUMAN_TRANSLATED',
                      isReviewed: true,
                      contentVersion: 1,
                      translatedTitle: 'அடையாறு வெள்ள எச்சரிக்கை',
                      translatedBody: 'பாதுகாப்பான முகாம்களுக்கு செல்லவும்.',
                      safetyInstructions: '1070 ஐ அழைக்கவும்.'
                    }
                  ]
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/alerts';
    render(
      <I18nProvider initialLocale="ta">
        <App />
      </I18nProvider>
    );

    // Tamil locale renders reviewed Tamil translation + polling fallback live event
    await waitFor(() => {
      expect(screen.getByText('அடையாறு வெள்ள எச்சரிக்கை')).toBeInTheDocument();
      expect(screen.getByText('WARNING: Adyar River Rising')).toBeInTheDocument();
    });

    // Switching to Hindi (no reviewed Hindi translation present) cleanly falls back to official English source text
    const langSelect = screen.getByLabelText('மொழி');
    fireEvent.change(langSelect, { target: { value: 'hi' } });

    await waitFor(() => {
      expect(screen.getByText('Adyar Basin Flood Warning')).toBeInTheDocument();
    });
  });

  it('renders Coordinator Alert Lifecycle Console with [SIMULATED] demarcation and approves translations with CSRF', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-27T18:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              fullName: 'Coordinator A',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              permissions: ['alerts:author', 'alerts:validate', 'translations:approve', 'analytics:read_region'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord_csrf_phase5',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/coordinator/alerts')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ALERT_ID,
                  regionId: TN_REGION_ID,
                  sourceType: 'SIMULATED',
                  hazardCategory: 'CYCLONE',
                  severity: 'WARNING',
                  status: 'DRAFT',
                  isSimulated: true,
                  officialTitle: 'Cyclone Drill Alert',
                  officialBody: 'Simulated cyclone preparedness exercise.',
                  sourceLanguage: 'en',
                  authorUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
                  version: 1,
                  translations: [
                    {
                      id: TR_ID,
                      languageCode: 'ta',
                      contentTier: 'TRANSLATED',
                      provenance: 'HUMAN_TRANSLATED',
                      isReviewed: false,
                      reviewerUserId: null,
                      contentVersion: 1,
                      translatedTitle: 'புயல் பயிற்சி',
                      translatedBody: 'பயிற்சி மட்டும்',
                      safetyInstructions: '1070'
                    }
                  ]
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/translations/${TR_ID}/approve`) && method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: TR_ID,
              languageCode: 'ta',
              contentTier: 'TRANSLATED',
              provenance: 'HUMAN_TRANSLATED',
              isReviewed: true,
              reviewerUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              contentVersion: 1,
              translatedTitle: 'புயல் பயிற்சி',
              translatedBody: 'பயிற்சி மட்டும்',
              safetyInstructions: '1070'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/events')) {
        return Promise.resolve(
          new Response(JSON.stringify({ events: [], latestEventSeq: 0, resyncRequired: false }), {
            status: 200
          })
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/coord-alerts';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Coordinator Alert Lifecycle Console')).toBeInTheDocument();
      expect(screen.getAllByText('Cyclone Drill Alert').length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Approve Translation' }));
    await waitFor(() => {
      expect(screen.getByText('Translation approved for public display.')).toBeInTheDocument();
    });

    const approveCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/translations/'));
    expect((approveCall![1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'coord_csrf_phase5'
    );
  });

  it('triggers resync reload on polling resyncRequired and labels cached expired alerts cleanly', async () => {
    let alertsFetches = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-27T18:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '88888888-8888-4888-8888-888888888102',
              fullName: 'Verified Volunteer',
              role: 'VOLUNTEER',
              volunteerVerificationStatus: 'VERIFIED',
              permissions: ['notifications:read_own'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'vol_csrf_token_resync',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/events') && !url.includes('/events/poll')) {
        return Promise.reject(new Error('SSE unavailable'));
      }
      if (url.includes('/events/poll')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ events: [], latestEventSeq: 0, resyncRequired: true }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/alerts')) {
        alertsFetches += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ALERT_ID,
                  regionId: TN_REGION_ID,
                  hazardCategory: 'FLOOD',
                  severity: 'WARNING',
                  status: 'PUBLISHED',
                  isSimulated: false,
                  officialTitle: 'Cached Stale Flood Alert',
                  officialBody: 'Verify latest regional bulletin.',
                  sourceLanguage: 'en',
                  issuedAt: '2026-11-27T10:00:00.000Z',
                  expiresAt: '2020-01-01T00:00:00.000Z',
                  translations: []
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/alerts';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Cached Stale Flood Alert')).toBeInTheDocument();
      expect(screen.getByText('EXPIRED')).toBeInTheDocument();
      expect(alertsFetches).toBeGreaterThanOrEqual(2);
    });
  });
});
