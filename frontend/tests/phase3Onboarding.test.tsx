import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111111';
const VOLUNTEER_ID = '99999999-9999-4999-8999-999999999999';

describe('@orbitra/frontend Phase 3 Auth, Regions, and Volunteer Onboarding UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('registers a volunteer (PENDING_VERIFICATION gate), logs in, sends CSRF on logout, and hides unverified opportunities', async () => {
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
      if (url.includes('/regions') && !url.includes('/districts') && method === 'GET') {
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
                  id: '33333333-3333-4333-8333-333333333333',
                  regionId: TN_REGION_ID,
                  code: 'TN-CHN-DEMO',
                  nameEn: 'Chennai (Demo Synthetic)',
                  isActive: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
      }
      if (url.includes('/volunteers/register') && method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: VOLUNTEER_ID,
              fullName: 'Arjun Volunteer',
              regionId: TN_REGION_ID,
              verificationStatus: 'PENDING_VERIFICATION',
              availabilityStatus: 'UNAVAILABLE',
              skills: ['FIRST_AID']
            }),
            { status: 201 }
          )
        );
      }
      if (url.includes('/auth/login') && method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: VOLUNTEER_ID,
              fullName: 'Arjun Volunteer',
              role: 'VOLUNTEER',
              volunteerVerificationStatus: 'PENDING_VERIFICATION',
              permissions: ['volunteers:read_opportunities'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'csrf_token_for_testing_123456',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T17:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/volunteers/me') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: VOLUNTEER_ID,
              fullName: 'Arjun Volunteer',
              regionId: TN_REGION_ID,
              verificationStatus: 'PENDING_VERIFICATION',
              availabilityStatus: 'UNAVAILABLE',
              skills: ['FIRST_AID']
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/logout') && method === 'POST') {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
    });

    window.location.hash = '#/staff';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByLabelText('Password').length).toBeGreaterThanOrEqual(2);
    });

    // Submit volunteer self-registration
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Arjun Volunteer' } });
    fireEvent.change(screen.getByLabelText('Phone Number'), { target: { value: '+919876543210' } });
    const passwordInputs = screen.getAllByLabelText('Password');
    fireEvent.change(passwordInputs[1]!, { target: { value: 'VolunteerPass#123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Volunteer Application' }));

    await waitFor(() => {
      expect(screen.getByText(/Verification Status: PENDING_VERIFICATION/i)).toBeInTheDocument();
    });

    // Login as unverified Volunteer and confirm pending gate prevents opportunities fetch
    fireEvent.change(screen.getByLabelText('Email or Phone'), { target: { value: 'arjun@orbitra.org' } });
    fireEvent.change(passwordInputs[0]!, { target: { value: 'VolunteerPass#123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => {
      expect(screen.getByText(/Signed in as: Arjun Volunteer/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Operational tasks remain locked until regional coordinator verification completes\./i)
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('Regional Volunteer Opportunities')).not.toBeInTheDocument();

    // Sign Out must pass X-CSRF-Token and credentials: include; ZERO auth secrets in localStorage (only UI locale)
    expect(Object.keys(window.localStorage)).toEqual(['orbitra_locale']);
    expect(JSON.stringify(window.localStorage)).not.toContain('csrf_token');
    expect(JSON.stringify(window.localStorage)).not.toContain('VolunteerPass');
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    const logoutCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/auth/logout'));
    expect(logoutCall).toBeTruthy();
    expect(logoutCall![1]?.credentials).toBe('include');
    expect((logoutCall![1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe(
      'csrf_token_for_testing_123456'
    );
  });

  it('supports coordinator volunteer verification by userId and surfaces regional errors honestly', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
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
      if (url.includes('/regions')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '55555555-5555-4555-8555-555555555555',
              fullName: 'Meenakshi Coordinator',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              permissions: ['volunteers:review'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord_csrf_token_123456',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T17:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/coordinator/volunteers') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  userId: VOLUNTEER_ID,
                  fullName: 'Arjun Volunteer',
                  regionId: TN_REGION_ID,
                  verificationStatus: 'PENDING_VERIFICATION',
                  availabilityStatus: 'AVAILABLE',
                  skills: ['FIRST_AID'],
                  createdAt: '2026-11-28T09:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/coordinator/volunteers/${VOLUNTEER_ID}/verify`) && method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: VOLUNTEER_ID,
              fullName: 'Arjun Volunteer',
              regionId: TN_REGION_ID,
              verificationStatus: 'VERIFIED',
              availabilityStatus: 'UNAVAILABLE',
              skills: ['FIRST_AID']
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
    });

    window.location.hash = '#/staff';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Regional Volunteer Verification')).toBeInTheDocument();
      expect(screen.getByText(/Regional Volunteer Applications \(1\)/i)).toBeInTheDocument();
    });

    // Verify Volunteer requires entering/selecting UUID, while Delete/Reject works without typing ID
    expect(screen.getByRole('button', { name: 'Verify Volunteer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject Application' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Select Volunteer' }));
    expect(screen.getByLabelText('Volunteer User UUID')).toHaveValue(VOLUNTEER_ID);
    fireEvent.change(screen.getByLabelText('Review Notes'), {
      target: { value: 'Verified certification' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Verify Volunteer' }));

    await waitFor(() => {
      expect(screen.getByText(/Arjun Volunteer: VERIFIED/i)).toBeInTheDocument();
    });
  });

  it('shows inline validation feedback when Volunteer password is shorter than 10 characters', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/regions')) {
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
      return Promise.resolve(new Response(JSON.stringify({}), { status: 401 }));
    });

    window.location.hash = '#/staff';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getAllByLabelText(/Password/).length).toBeGreaterThanOrEqual(2);
    });

    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Meena V' } });
    fireEvent.change(screen.getByLabelText('Phone Number'), { target: { value: '9876543210' } });
    const passwordInputs = screen.getAllByLabelText(/Password/);
    fireEvent.change(passwordInputs[1]!, { target: { value: 'short123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Volunteer Application' }));

    await waitFor(() => {
      expect(screen.getByText(/Password must be at least 10 characters long\./i)).toBeInTheDocument();
    });
  });

  it('deletes/rejects a listed volunteer application directly without typing Volunteer User UUID', async () => {
    let rejected = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/regions')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: '55555555-5555-4555-8555-555555555555',
              fullName: 'Meenakshi Coordinator',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              permissions: ['volunteers:review'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord_csrf_token_123456',
              idleExpiresAt: '2026-11-28T01:00:00.000Z',
              expiresAt: '2026-11-28T17:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/coordinator/volunteers') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: rejected
                ? []
                : [
                    {
                      userId: VOLUNTEER_ID,
                      fullName: 'AboorvaSri',
                      regionId: TN_REGION_ID,
                      verificationStatus: 'PENDING_VERIFICATION',
                      availabilityStatus: 'UNAVAILABLE',
                      skills: ['FIRST_AID'],
                      createdAt: '2026-12-21T09:00:00.000Z'
                    }
                  ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/coordinator/volunteers/${VOLUNTEER_ID}/verify`) && method === 'POST') {
        rejected = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: VOLUNTEER_ID,
              fullName: 'AboorvaSri',
              regionId: TN_REGION_ID,
              verificationStatus: 'REJECTED',
              availabilityStatus: 'UNAVAILABLE',
              skills: ['FIRST_AID']
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
    });

    window.location.hash = '#/staff';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('AboorvaSri')).toBeInTheDocument();
    });

    // UUID input stays empty: Verify is disabled, Delete works directly
    expect(screen.getByLabelText('Volunteer User UUID')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Verify Volunteer' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.getByText(/AboorvaSri: REJECTED/i)).toBeInTheDocument();
    });
  });
});
