import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInfoResponse } from '@orbitra/shared';
import { AuthProvider } from '../src/auth/AuthContext.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import { resetOfflineTestMemoryStore } from '../src/offline/orbitraOfflineDb.js';
import { CitizenEntryGatewayPage } from '../src/features/citizen/CitizenEntryGatewayPage.js';
import {
  AccountRecoveryPage,
  CitizenLoginPage,
  CitizenRegistrationPage
} from '../src/features/citizen/CitizenAuthAndRecoveryViews.js';
import { CitizenDashboard, SavedLocationsManager } from '../src/features/citizen/CitizenAccountViews.js';
import { QuickEmergencyPanel } from '../src/features/citizen/QuickEmergencyPanel.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111111';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222222';
const CITIZEN_USER_ID = '33333333-3333-4333-8333-333333333333';
const SAVED_HOME_ID = '44444444-4444-4444-8444-444444444444';

function makeCitizenSession(mustChangePassword = false): SessionInfoResponse {
  return {
    userId: CITIZEN_USER_ID,
    fullName: 'Meera Sundar',
    role: 'CITIZEN',
    volunteerVerificationStatus: null,
    mustChangePassword,
    permissions: [
      'preparedness:read',
      'shelters:read',
      'alerts:read_public',
      'distress:submit_guest',
      'distress:track_token',
      'distress:append_token'
    ],
    regionIds: [],
    csrfToken: 'csrf_test_token_123456',
    idleExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    expiresAt: new Date(Date.now() + 7_200_000).toISOString()
  };
}

describe('Citizen Emergency Profile & Quick Emergency UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('renders Citizen front gateway page with distinct Quick Emergency and Optional Citizen Account paths without staff portal links', () => {
    const onNavigate = vi.fn();
    render(
      <I18nProvider initialLocale="en">
        <CitizenEntryGatewayPage isOnline={true} onNavigate={onNavigate}>
          {null}
          {null}
        </CitizenEntryGatewayPage>
      </I18nProvider>
    );

    expect(screen.getByText('Quick Emergency Request')).toBeInTheDocument();
    expect(screen.getByText('Citizen Emergency Profile')).toBeInTheDocument();
    expect(screen.queryByText('Coordinator Login')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open Quick Emergency/i }));
    expect(onNavigate).toHaveBeenCalledWith('/quick-emergency');

    fireEvent.click(screen.getByRole('button', { name: /Optional Registration/i }));
    expect(onNavigate).toHaveBeenCalledWith('/citizen-register');
  });

  it('registers a voluntary Citizen account with explicit consent and logs in rejecting non-CITIZEN accounts', async () => {
    const citizenSess = makeCitizenSession();
    let authedCitizen = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/auth/session')) {
        return authedCitizen
          ? Promise.resolve(new Response(JSON.stringify(citizenSess), { status: 200 }))
          : Promise.resolve(new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 }));
      }
      if (url.includes('/citizens/register')) {
        authedCitizen = true;
        return Promise.resolve(new Response(JSON.stringify({ session: citizenSess }), { status: 201 }));
      }
      if (url.includes('/auth/login')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...citizenSess,
              role: 'COORDINATOR'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/logout')) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    const onNavigate = vi.fn();
    render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <CitizenRegistrationPage onNavigate={onNavigate} />
        </AuthProvider>
      </I18nProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('Your full name'), {
      target: { value: 'Meera Sundar' }
    });
    fireEvent.change(screen.getByPlaceholderText('10-digit mobile or +91...'), {
      target: { value: '9876543210' }
    });
    const pwInputs = screen.getAllByLabelText(/Password \*/i);
    fireEvent.change(pwInputs[0]!, { target: { value: 'CitizenPass!2026' } });
    fireEvent.change(pwInputs[1]!, { target: { value: 'CitizenPass!2026' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Citizen Account' }));

    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('/account');
    });
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('/citizens/register'))).toBe(true);

    // Role isolation check on CitizenLoginPage
    render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <CitizenLoginPage onNavigate={vi.fn()} />
        </AuthProvider>
      </I18nProvider>
    );
    fireEvent.change(screen.getByPlaceholderText('9876543210 or name@example.org'), {
      target: { value: 'coord@orbitra.local' }
    });
    const loginPw = screen.getAllByLabelText(/^Password \*/i).at(-1)!;
    fireEvent.change(loginPw, { target: { value: 'CoordPass!2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(() => {
      expect(
        screen.getByText(/cannot sign in via the Citizen Portal/i)
      ).toBeInTheDocument();
    });
  });

  it('captures fresh GPS, separates SAVED_HOME from LIVE_GPS, handles GPS denial, and supports Voice-to-Text + manual fallback', async () => {
    let lastDistressBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes(`/regions/${TN_REGION_ID}/districts/${TN_DISTRICT_ID}/localities`)) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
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
                  nameTranslations: { en: 'Chennai' },
                  isActive: true
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/citizens/me/profile')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: CITIZEN_USER_ID,
              fullName: 'Meera Sundar',
              phone: '+919876543210',
              email: 'meera@example.org',
              mustChangePassword: false,
              householdMemberCount: 4,
              residenceType: 'APARTMENT',
              consentGiven: true,
              consentVersion: '2026-12-citizen-v1',
              consentRecordedAt: new Date().toISOString(),
              deletionRequestedAt: null,
              deletionRequestReason: null,
              updatedAt: new Date().toISOString()
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/citizens/me/locations')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: SAVED_HOME_ID,
                  userId: CITIZEN_USER_ID,
                  locationType: 'HOME',
                  label: 'Adyar Home',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  addressText: '12 Gandhi Nagar, Adyar',
                  landmarkText: 'Near Water Tank',
                  lat: 13.0067,
                  lng: 80.2565,
                  isPrimaryHome: true,
                  isPrimaryWork: false,
                  lastVerifiedAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/distress-requests')) {
        lastDistressBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: '55555555-5555-4555-8555-555555555555',
              referenceCode: 'ORB-TN-QUICK001',
              trackingSecret: 'sec_quick_test_123456',
              status: 'RECEIVED',
              isSimulated: false,
              serverReceivedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 86_400_000).toISOString()
            }),
            { status: 201 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    // Mock SpeechRecognition AND Geolocation grant -> deny
    const win = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    let activeRec: { onresult?: ((ev: unknown) => void) | null } | null = null;
    function MockSpeechRecognition() {
      const instance = {
        continuous: true,
        interimResults: true,
        lang: 'en-IN',
        onresult: null as ((ev: unknown) => void) | null,
        onerror: null as ((ev: unknown) => void) | null,
        onend: null as (() => void) | null,
        start() {
          activeRec = instance;
        },
        stop() {},
        abort() {}
      };
      return instance;
    }
    win.SpeechRecognition = MockSpeechRecognition;

    let denyGpsNext = false;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (pos: unknown) => void, err: (e: unknown) => void) => {
          if (denyGpsNext) {
            err({ code: 1, PERMISSION_DENIED: 1 });
          } else {
            ok({ coords: { latitude: 13.0827, longitude: 80.2707, accuracy: 12 } });
          }
        }
      }
    });

    const firstRender = render(
      <I18nProvider initialLocale="en">
        <QuickEmergencyPanel
          selectedRegionId={TN_REGION_ID}
          isOnline={true}
          session={makeCitizenSession()}
          onUseTrackingCredentials={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Adyar Home/i)).toBeInTheDocument();
    });

    // 1. Selecting saved home labels it explicitly as SAVED_HOME (not live GPS)
    fireEvent.click(screen.getByText(/\[HOME\] Adyar Home/i));
    expect(screen.getByText(/SAVED HOME \(Account address — not live GPS\)/i)).toBeInTheDocument();

    // 2. Capture fresh GPS overrides source to LIVE_GPS
    fireEvent.click(screen.getByRole('button', { name: 'Capture Fresh GPS' }));
    expect(screen.getByText(/LIVE GPS \(Fresh device reading\)/i)).toBeInTheDocument();

    // 3. Voice recognition populates editable transcript textarea
    fireEvent.click(screen.getByRole('button', { name: /Speak Emergency Details/i }));
    act(() => {
      activeRec?.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, 0: { transcript: 'Floodwater entering office floor.' } }
        }
      });
    });
    expect(screen.getByPlaceholderText(/Four people on the first floor/i)).toHaveValue(
      'Floodwater entering office floor.'
    );

    expect(screen.getByText(/Using Citizen Profile Contact:/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Your name or caller name')).not.toBeInTheDocument();

    // 4. Select category & urgency (not auto-set) and submit
    fireEvent.click(screen.getByRole('button', { name: 'Evacuation / Flooded' }));
    fireEvent.click(screen.getByRole('button', { name: 'HIGH' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Quick Emergency Report' }));

    await waitFor(() => {
      expect(screen.getByText(/Successfully Submitted — Server Confirmed/i)).toBeInTheDocument();
    });
    expect(lastDistressBody?.['locationSource']).toBe('LIVE_GPS');
    expect(lastDistressBody?.['inputMode']).toBe('VOICE_TRANSCRIPT');
    expect(lastDistressBody?.['contactName']).toBe('Meera Sundar');
    expect(lastDistressBody?.['contactPhone']).toBe('+919876543210');
    expect(typeof lastDistressBody?.['gpsCapturedAt']).toBe('string');

    firstRender.unmount();

    // 5. GPS denied + offline queue honesty check without SpeechRecognition
    delete win.SpeechRecognition;
    delete win.webkitSpeechRecognition;
    denyGpsNext = true;

    render(
      <I18nProvider initialLocale="en">
        <QuickEmergencyPanel
          selectedRegionId={TN_REGION_ID}
          isOnline={false}
          session={null}
          onUseTrackingCredentials={vi.fn()}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Chennai' })).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Browser speech recognition unavailable — type manually below/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Capture Fresh GPS' }));
    expect(screen.getByText(/Location permission denied/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('House no., street, or building'), {
      target: { value: '18 Anna Salai' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Other Emergency' }));
    fireEvent.click(screen.getByRole('button', { name: 'MODERATE' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Quick Emergency Report' }));

    await waitFor(() => {
      expect(screen.getByText(/Saved Locally — NOT Yet Transmitted/i)).toBeInTheDocument();
    });
    cleanup();
  });

  it('supports profile edits, saved locations, emergency history, and admin-assisted recovery page', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/citizens/me/profile')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: CITIZEN_USER_ID,
              fullName: 'Meera Sundar',
              phone: '+919876543210',
              email: 'meera@example.org',
              mustChangePassword: false,
              householdMemberCount: 3,
              residenceType: 'INDIVIDUAL_HOUSE',
              consentGiven: true,
              consentVersion: '2026-12-citizen-v1',
              consentRecordedAt: new Date().toISOString(),
              deletionRequestedAt: null,
              deletionRequestReason: null,
              updatedAt: new Date().toISOString()
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/citizens/me/distress-requests/66666666-6666-4666-8666-666666666666')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: '66666666-6666-4666-8666-666666666666',
              referenceCode: 'ORB-TN-HIST001',
              status: 'ASSIGNED',
              isSimulated: false,
              categoryCode: 'MEDICAL',
              effectiveUrgencyLevel: 'HIGH',
              effectiveAffectedCount: 2,
              effectiveWaterDepthCm: null,
              regionName: 'Tamil Nadu',
              districtName: 'Chennai',
              locationSummary: 'Adyar, Chennai',
              assignmentStatusSummary: 'ASSIGNED',
              appendHistory: [
                {
                  sequenceNo: 1,
                  actorType: 'COORDINATOR',
                  updateNote: 'Ambulance unit dispatched.',
                  affectedCountDelta: 0,
                  resultingEffectiveCount: 2,
                  createdAt: new Date().toISOString()
                }
              ],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/citizens/me/distress-requests')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  requestId: '66666666-6666-4666-8666-666666666666',
                  referenceCode: 'ORB-TN-HIST001',
                  status: 'RECEIVED',
                  categoryCode: 'MEDICAL',
                  urgencyLevel: 'HIGH',
                  affectedCount: 2,
                  locationSource: 'LIVE_GPS',
                  inputMode: 'VOICE_TRANSCRIPT',
                  districtName: 'Chennai',
                  localityName: 'Adyar',
                  locationSummary: 'Adyar • Chennai',
                  gpsCapturedAt: new Date().toISOString(),
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/citizens/recovery-request')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              recoveryMethod: 'ADMIN_ASSISTED_VERIFICATION',
              message: 'Queued for Administrator-assisted verification.'
            }),
            { status: 202 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    const onTrack = vi.fn();
    render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <CitizenDashboard
            session={makeCitizenSession()}
            activeTab="history"
            onNavigate={vi.fn()}
            onTrackReferenceCode={onTrack}
          />
          <AccountRecoveryPage onNavigate={vi.fn()} />
        </AuthProvider>
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('ORB-TN-HIST001')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Live Status' }));
    await waitFor(() => {
      expect(screen.getByText(/Dispatch State: ASSIGNED/i)).toBeInTheDocument();
      expect(screen.getByText(/Ambulance unit dispatched\./i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Open Tracker/i }));
    expect(onTrack).toHaveBeenCalledWith('ORB-TN-HIST001');

    fireEvent.change(screen.getAllByPlaceholderText('9876543210 or name@example.org')[0]!, {
      target: { value: '9876543210' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Admin Recovery Request' }));
    await waitFor(() => {
      expect(screen.getByText(/Queued for Administrator-assisted verification/i)).toBeInTheDocument();
    });

    // Verify SavedLocationsManager uses "Use My Live Location" instead of exposing mandatory raw lat/lng inputs
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (pos: unknown) => void) => {
          ok({ coords: { latitude: 11.0168, longitude: 76.9558, accuracy: 15 } });
        }
      }
    });
    render(
      <I18nProvider initialLocale="en">
        <SavedLocationsManager session={makeCitizenSession()} />
      </I18nProvider>
    );
    expect(screen.queryByPlaceholderText('e.g., 13.0827')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Pin saved location on map' })).toBeInTheDocument();
    expect(screen.getByLabelText('Jump map to Tamil Nadu district')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Map' }));
    expect(screen.queryByRole('region', { name: 'Pin saved location on map' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pin on Map' }));
    expect(screen.getByRole('region', { name: 'Pin saved location on map' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use My Live Location' }));
    expect(screen.getByText(/Live GPS coordinates captured \(11\.0168, 76\.9558\)/i)).toBeInTheDocument();
  });

  it('toggles Pin Location on Map in QuickEmergencyPanel without confusing manual pin with LIVE_GPS', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/districts') && !url.includes('/localities')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [{ id: TN_DISTRICT_ID, regionId: TN_REGION_ID, code: 'TN-CHN', nameEn: 'Chennai', isActive: true }]
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    render(
      <I18nProvider initialLocale="en">
        <QuickEmergencyPanel
          selectedRegionId={TN_REGION_ID}
          isOnline={true}
          session={null}
          onUseTrackingCredentials={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.queryByRole('region', { name: 'Pin emergency location on map' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pin Location on Map' }));
    expect(screen.getByRole('region', { name: 'Pin emergency location on map' })).toBeInTheDocument();
    expect(screen.getByText(/MANUAL ENTRY/i)).toBeInTheDocument();
  });
});
