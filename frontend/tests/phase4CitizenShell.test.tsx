import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import { resetOfflineTestMemoryStore } from '../src/offline/orbitraOfflineDb.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222101';
const FRESH_SHELTER_ID = '55555555-5555-4555-8555-555555555101';
const STALE_SHELTER_ID = '55555555-5555-4555-8555-555555555102';

describe('@orbitra/frontend Phase 4 Preparedness, Shelters, Audio Fallback & Device-Only Family Card', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('renders preparedness guides, bounded audio fallback on error, offline snapshot recovery, and shelter stale badges', async () => {
    const staleDate = new Date(Date.now() - 8 * 3600_000).toISOString();
    const freshDate = new Date(Date.now() - 30 * 60_000).toISOString();

    let simulateOffline = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (simulateOffline && (url.includes('/preparedness') || url.includes('/audio-clips') || url.includes('/shelters'))) {
        return Promise.reject(new Error('Offline'));
      }
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: freshDate,
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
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
      if (url.includes('/districts')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/preparedness/guides')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: '44444444-4444-4444-8444-444444444101',
                  slug: 'flood-preparedness',
                  hazardType: 'FLOOD',
                  titleTranslations: { en: 'Urban Flood Preparedness' },
                  bodyTranslations: { en: 'Turn off main breaker before water enters.' },
                  contentVersion: 1,
                  isReviewed: true,
                  checklistItems: [
                    {
                      id: '44444444-4444-4444-8444-444444444201',
                      sortOrder: 0,
                      itemTranslations: { en: 'Pack waterproof document pouch' },
                      isCritical: true
                    }
                  ]
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/preparedness/contacts')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: '66666666-6666-4666-8666-666666666102',
                  regionId: TN_REGION_ID,
                  districtId: null,
                  serviceNameTranslations: { en: 'TN State Control Room' },
                  phoneNumber: '1070',
                  isTollFree: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/audio-clips')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: '77777777-7777-4777-8777-777777777102',
                  targetType: 'PREPAREDNESS_GUIDE',
                  preparednessGuideId: '44444444-4444-4444-8444-444444444101',
                  alertId: null,
                  isSimulated: false,
                  languageCode: 'en',
                  clipUrl: 'https://assets.example.org/orbitra/reviewed-flood-en.mp3',
                  mimeType: 'audio/mpeg',
                  durationSeconds: 32,
                  byteSize: 128000,
                  isReviewed: true,
                  contentVersion: 1
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/shelters')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: FRESH_SHELTER_ID,
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  nameTranslations: { en: 'Adyar Relief Shelter' },
                  addressText: 'Adyar Main Road',
                  location: { lat: 13.0067, lng: 80.2565 },
                  operationalStatus: 'OPEN',
                  capacityTotal: 250,
                  capacityOccupied: 80,
                  lastVerifiedAt: freshDate,
                  isStale: false
                },
                {
                  id: STALE_SHELTER_ID,
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  nameTranslations: { en: 'Mylapore Unverified Shelter' },
                  addressText: 'Mylapore Zone',
                  location: { lat: 13.0339, lng: 80.2707 },
                  operationalStatus: 'UNVERIFIED',
                  capacityTotal: 150,
                  capacityOccupied: null,
                  lastVerifiedAt: staleDate,
                  isStale: true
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

    window.location.hash = '#/preparedness';
    const firstRender = render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Urban Flood Preparedness')).toBeInTheDocument();
    });

    // Audio playback failure falls back silently to reviewed text without blocking UI (DEC-07)
    const audioEl = screen.getByLabelText(/Reviewed Emergency Audio Guidance/i);
    fireEvent.error(audioEl);
    expect(screen.getByText('Turn off main breaker before water enters.')).toBeInTheDocument();

    // Navigate to Shelter Directory page & verify stale warning
    fireEvent.click(screen.getByRole('link', { name: 'Shelter Directory' }));
    await waitFor(() => {
      expect(screen.getAllByText(/Adyar Relief Shelter/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Mylapore Unverified Shelter/i).length).toBeGreaterThanOrEqual(1);
    });

    // Stale/unverified warning rendered (Correction G) & unauthenticated guests have zero status buttons
    expect(
      screen.getByText(/Stale or Unverified \(> 6h\) — verify locally before travelling/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark FULL' })).not.toBeInTheDocument();

    // Mid-session offline event immediately flips cached section away from Server Confirmed
    fireEvent(window, new Event('offline'));
    await waitFor(() => {
      expect(screen.getAllByText('Offline (Cached Mode)').length).toBeGreaterThanOrEqual(1);
    });
    fireEvent(window, new Event('online'));

    // Offline reload reads cached snapshot honestly
    firstRender.unmount();
    simulateOffline = true;
    window.location.hash = '#/preparedness';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Urban Flood Preparedness')).toBeInTheDocument();
      expect(screen.getAllByText('Offline (Cached Mode)').length).toBeGreaterThanOrEqual(1);
    });
  }, 15_000);

  it('persists and one-tap deletes the Family Emergency Card with ZERO network sync and allows VERIFIED volunteer shelter updates', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-11-27T17:00:00.000Z',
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
              permissions: ['shelters:update_status', 'volunteers:read_opportunities'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'vol_csrf_token_for_shelter_test',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T17:00:00.000Z'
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
                  nameTranslations: { en: 'Tamil Nadu' },
                  isActive: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/shelters') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: FRESH_SHELTER_ID,
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  nameTranslations: { en: 'Adyar Relief Shelter' },
                  addressText: 'Adyar Main Road',
                  location: { lat: 13.0067, lng: 80.2565 },
                  operationalStatus: 'OPEN',
                  capacityTotal: 250,
                  capacityOccupied: 80,
                  lastVerifiedAt: '2026-11-27T17:00:00.000Z',
                  isStale: false
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/shelters/${FRESH_SHELTER_ID}/status`) && method === 'PATCH') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: FRESH_SHELTER_ID,
              regionId: TN_REGION_ID,
              districtId: TN_DISTRICT_ID,
              localityId: null,
              nameTranslations: { en: 'Adyar Relief Shelter' },
              addressText: 'Adyar Main Road',
              location: { lat: 13.0067, lng: 80.2565 },
              operationalStatus: 'FULL',
              capacityTotal: 250,
              capacityOccupied: 80,
              lastVerifiedAt: '2026-11-27T17:30:00.000Z',
              isStale: false
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/shelters';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Mark FULL' })).toBeInTheDocument();
    });

    // VERIFIED Volunteer updates shelter status via PATCH with CSRF
    fireEvent.click(screen.getByRole('button', { name: 'Mark FULL' }));
    await waitFor(() => {
      expect(screen.getByText(/Shelter updated to FULL\./i)).toBeInTheDocument();
    });
    const patchCall = fetchSpy.mock.calls.find(([u, i]) =>
      String(u).includes('/shelters/') && i?.method === 'PATCH'
    );
    expect((patchCall![1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'vol_csrf_token_for_shelter_test'
    );

    // Navigate to Family Emergency Card page and record fetch count (must stay unchanged)
    fireEvent.click(screen.getByRole('link', { name: 'Family Emergency Card' }));
    await screen.findByLabelText('Household Name');
    const callsBeforeFamilyCard = fetchSpy.mock.calls.length;

    fireEvent.change(screen.getByLabelText('Household Name'), {
      target: { value: 'Meenakshi Family' }
    });
    fireEvent.change(screen.getByLabelText('Blood Groups'), {
      target: { value: 'O+, B+' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save on Device' }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Meenakshi Family')).toBeInTheDocument();
      expect(
        screen.getAllByText(/Stored strictly on this device in IndexedDB/i).length
      ).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Family Card' }));
    await waitFor(() => {
      expect(
        screen.getByText('Family Emergency Card deleted from this device.')
      ).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Household Name')).toHaveValue('');
    expect(fetchSpy.mock.calls.length).toBe(callsBeforeFamilyCard);
  });
});
