import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111111';

describe('@orbitra/frontend Five-Portal Architecture & Dedicated Logins', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('renders dedicated role login pages with password visibility toggle, validation, and role-based redirect', async () => {
    let session: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method ?? 'GET';

      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-12-04T18:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/regions')) {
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
      if (url.includes('/auth/session')) {
        return session
          ? Promise.resolve(new Response(JSON.stringify(session), { status: 200 }))
          : Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
      }
      if (url.includes('/auth/login') && method === 'POST') {
        session = {
          userId: '22222222-2222-4222-8222-222222222222',
          fullName: 'Kavya Volunteer',
          role: 'VOLUNTEER',
          regionIds: [TN_REGION_ID],
          volunteerVerificationStatus: 'PENDING_VERIFICATION',
          permissions: ['preparedness:read', 'shelters:read', 'alerts:read_public', 'notifications:read_own'],
          csrfToken: 'csrf_vol_test_token_1234567890',
          idleExpiresAt: '2026-12-05T00:00:00.000Z',
          expiresAt: '2026-12-05T12:00:00.000Z'
        };
        return Promise.resolve(new Response(JSON.stringify(session), { status: 200 }));
      }
      if (url.includes('/volunteers/me')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '22222222-2222-4222-8222-222222222222',
              fullName: 'Kavya Volunteer',
              regionId: TN_REGION_ID,
              verificationStatus: 'PENDING_VERIFICATION',
              availabilityStatus: 'AVAILABLE',
              skills: ['FIRST_AID']
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    // Navigate to Volunteer Login
    window.location.hash = '#/volunteer-login';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Volunteer Portal Login' })).toBeInTheDocument();

    // Password visibility toggle works
    const showBtn = await screen.findByRole('button', { name: 'Show' });
    const pwInput = screen.getAllByLabelText('Password')[0] as HTMLInputElement;
    expect(pwInput.type).toBe('password');
    fireEvent.click(showBtn);
    expect(pwInput.type).toBe('text');

    // Validation catches short password before network call
    fireEvent.change(screen.getByLabelText('Email or Phone'), {
      target: { value: 'kavya@orbitra.org' }
    });
    fireEvent.change(pwInput, { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText(/Password must be at least 8 characters/i)).toBeInTheDocument();

    // Valid sign-in redirects to #/volunteer and displays PENDING_VERIFICATION lock banner
    fireEvent.change(pwInput, { target: { value: 'VolunteerPass#123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => {
      expect(window.location.hash).toBe('#/volunteer');
      expect(screen.getByText(/Verification Status: PENDING_VERIFICATION/i)).toBeInTheDocument();
    });
  });

  it('blocks unauthenticated access to protected portals and renders Admin 5-role/36-permission governance view for Administrator', async () => {
    let isAuthed = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/health/ready')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'OK',
              timestamp: '2026-12-04T18:00:00.000Z',
              checks: { database: 'OK', postgis: 'OK', worker: 'OK' }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        if (!isAuthed) {
          return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '33333333-3333-4333-8333-333333333333',
              fullName: 'Rohan Admin',
              role: 'ADMINISTRATOR',
              regionIds: [],
              volunteerVerificationStatus: null,
              permissions: [
                'admin:users_manage',
                'admin:roles_manage',
                'admin:regions_manage',
                'admin:audit_read',
                'admin:system_manage',
                'analytics:read_platform',
                'simulation:read'
              ],
              csrfToken: 'csrf_adm_test_token_1234567890',
              idleExpiresAt: '2026-12-05T00:00:00.000Z',
              expiresAt: '2026-12-05T12:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    // Direct URL access to #/coordinator while logged out -> blocked cleanly
    window.location.hash = '#/coordinator';
    const first = render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );
    expect(await screen.findByText('Authentication Required')).toBeInTheDocument();
    first.unmount();
    cleanup();

    // Authenticated Administrator visiting #/admin/roles renders exact 36 permissions & 5 roles
    isAuthed = true;
    window.location.hash = '#/admin/roles';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );
    expect(
      await screen.findByText(/Authoritative 5-Role \/ 36-Permission Governance Matrix/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/All 36 Permission Definitions/i)).toBeInTheDocument();
  }, 15_000);
});
