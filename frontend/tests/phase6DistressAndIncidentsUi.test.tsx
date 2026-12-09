import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import { listQueuedDistressDrafts, resetOfflineTestMemoryStore } from '../src/offline/orbitraOfflineDb.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222201';
const REQ_ID = '33333333-3333-4333-8333-333333333301';
const REQ_ID_2 = '33333333-3333-4333-8333-333333333302';
const INC_ID = '44444444-4444-4444-8444-444444444401';

describe('@orbitra/frontend Phase 6 Distress Intake, Sealed Offline Queue, Guest Tracker & Coordinator Incidents', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('queues offline distress draft, recovers sealed replay receipt cleanly without localStorage secrets, tracks redacted view, and executes Relative Append', async () => {
    let intakeAttempt = 0;
    let appendAttempt = 0;
    let appendSucceeded = false;
    const oneTimeSecret = 'one-time-guest-secret-token-value-192b';
    const refCode = 'ORB-TN-ABC12345';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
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
        intakeAttempt += 1;
        if (intakeAttempt === 1) {
          return Promise.reject(new Error('Network dropped before response read'));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: REQ_ID,
              referenceCode: refCode,
              trackingSecret: oneTimeSecret,
              status: 'RECEIVED',
              isSimulated: false,
              serverReceivedAt: '2026-11-28T10:05:00.000Z',
              expiresAt: '2027-02-26T10:05:00.000Z'
            }),
            { status: 201 }
          )
        );
      }
      if (url.endsWith('/distress-requests/track')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              requestId: REQ_ID,
              referenceCode: refCode,
              status: 'RECEIVED',
              isSimulated: false,
              categoryCode: 'EVACUATION',
              effectiveUrgencyLevel: appendSucceeded ? 'CRITICAL' : 'HIGH',
              effectiveAffectedCount: appendSucceeded ? 3 : 2,
              effectiveWaterDepthCm: appendSucceeded ? 90 : 80,
              regionName: 'Tamil Nadu',
              districtName: 'Chennai',
              locationSummary: 'Chennai',
              assignmentStatusSummary: 'UNASSIGNED',
              appendHistory: appendSucceeded
                ? [
                    {
                      sequenceNo: 1,
                      actorType: 'GUEST_TOKEN',
                      updateNote: 'Water reached first floor',
                      affectedCountDelta: 1,
                      resultingEffectiveCount: 3,
                      createdAt: '2026-11-28T10:06:00.000Z'
                    }
                  ]
                : [],
              createdAt: '2026-11-28T10:05:00.000Z',
              updatedAt: appendSucceeded ? '2026-11-28T10:06:00.000Z' : '2026-11-28T10:05:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/distress-requests/${REQ_ID}/append`)) {
        appendAttempt += 1;
        if (appendAttempt === 2) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                error: {
                  code: 'REQUEST_CLOSED',
                  message: 'Cannot append to closed request.',
                  correlationId: '99999999-9999-4999-8999-999999999901',
                  retryable: false
                }
              }),
              { status: 409 }
            )
          );
        }
        appendSucceeded = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              updateId: '55555555-5555-4555-8555-555555555501',
              distressRequestId: REQ_ID,
              sequenceNo: 1,
              effectiveAffectedCount: 3,
              effectiveWaterDepthCm: 90,
              effectiveUrgencyLevel: 'CRITICAL',
              createdAt: '2026-11-28T10:06:00.000Z'
            }),
            { status: 201 }
          )
        );
      }
      if (url.includes('/events') && !url.includes('/events/poll')) {
        return Promise.reject(new Error('Fallback to poll'));
      }
      if (url.includes('/events/poll')) {
        return Promise.resolve(
          new Response(JSON.stringify({ events: [], latestEventSeq: 1, resyncRequired: false }), { status: 200 })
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

    await waitFor(() => {
      expect(screen.getByDisplayValue('Chennai')).toBeTruthy();
    });

    // Step 1: Location
    fireEvent.change(screen.getByPlaceholderText('Street / neighborhood'), {
      target: { value: '14 Besant Nagar 2nd Ave' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Next: Category/i }));

    // Step 2: Explicitly select Category & Urgency (no preselected dangerous defaults)
    const catSelect = screen.getByLabelText('Need Category') as HTMLSelectElement;
    const urgSelect = screen.getByLabelText('Urgency Level') as HTMLSelectElement;
    expect(catSelect.value).toBe('');
    expect(urgSelect.value).toBe('');
    fireEvent.change(catSelect, { target: { value: 'EVACUATION' } });
    fireEvent.change(urgSelect, { target: { value: 'HIGH' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: People/i }));

    // Step 3: Affected People
    fireEvent.change(screen.getByLabelText('Affected People'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Contact/i }));

    // Step 4 -> Step 5: Review & Submit
    fireEvent.click(screen.getByRole('button', { name: /Next: Review/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Request Emergency Help' }));

    // First attempt dropped network -> local queue persists with seal key
    await waitFor(() => {
      expect(screen.getByText(/Queued Offline Help Requests \(On This Device Only\)/i)).toBeTruthy();
    });

    // Retry queued draft -> X-Idempotency-Seal-Key header sent, receipt displayed, queue purged
    fireEvent.click(screen.getByRole('button', { name: 'Send Queued Requests Now' }));
    await waitFor(() => {
      expect(screen.getByText(oneTimeSecret)).toBeTruthy();
    });
    expect(screen.queryByText(/Queued Offline Help Requests/i)).toBeNull();
    // Zero raw tracking secrets in localStorage or IndexedDB outbox
    expect(JSON.stringify(window.localStorage)).not.toContain(oneTimeSecret);
    expect(await listQueuedDistressDrafts()).toEqual([]);

    // Inspect that X-Idempotency-Seal-Key header accompanied intake POST
    const intakeCalls = fetchSpy.mock.calls.filter(
      ([u, i]) => typeof u === 'string' && u.endsWith('/distress-requests') && i?.method === 'POST'
    );
    expect(intakeCalls.length).toBeGreaterThanOrEqual(2);
    const secondHeaders = (intakeCalls[1]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(secondHeaders['X-Idempotency-Seal-Key']).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Load receipt credentials into Tracker & check status + execute Relative Append (DEF-05)
    fireEvent.click(screen.getAllByRole('button', { name: 'Check Status' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Check Status' }));

    await waitFor(() => {
      expect(screen.getByText(/Send Additional Update \(Relative Append\)/i)).toBeTruthy();
    });

    // DEF-05 validation guard: reject short (< 2 char) note without firing append request
    const noteInput = screen.getByLabelText(/Update Note/i) as HTMLInputElement;
    const deltaInput = screen.getByLabelText(/Affected Count Delta/i) as HTMLInputElement;
    const depthInput = screen.getByLabelText(/Updated Water Depth \(cm\)/i) as HTMLInputElement;
    const urgencySelect = screen.getByLabelText(/Updated Urgency \(Optional\)/i) as HTMLSelectElement;
    const appendForm = noteInput.closest('form')!;

    fireEvent.change(noteInput, { target: { value: 'x' } });
    fireEvent.submit(appendForm);
    await waitFor(() => {
      expect(screen.getByText('Update note must be at least 2 characters.')).toBeTruthy();
    });
    expect(
      fetchSpy.mock.calls.filter(([u]) => typeof u === 'string' && u.includes(`/distress-requests/${REQ_ID}/append`))
        .length
    ).toBe(0);

    // Valid Relative Append submission -> verify Idempotency-Key === clientUpdateId, Bearer + X-Reference-Code, and reload
    fireEvent.change(noteInput, { target: { value: 'Water reached first floor' } });
    fireEvent.change(deltaInput, { target: { value: '1' } });
    fireEvent.change(depthInput, { target: { value: '90' } });
    fireEvent.change(urgencySelect, { target: { value: 'CRITICAL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Update' }));

    await waitFor(() => {
      expect(screen.getByText('Update #1 confirmed (affected count: 3).')).toBeTruthy();
      expect(screen.getByText(/#1 \(GUEST_TOKEN\): Water reached first floor \[People: 3\]/i)).toBeTruthy();
    });
    expect(screen.getByText('Urgency: CRITICAL')).toBeTruthy();

    const appendCalls = fetchSpy.mock.calls.filter(
      ([u, i]) =>
        typeof u === 'string' && u.includes(`/distress-requests/${REQ_ID}/append`) && i?.method === 'POST'
    );
    expect(appendCalls.length).toBe(1);
    const appendInit = appendCalls[0]![1]!;
    const appendHeaders = (appendInit.headers ?? {}) as Record<string, string>;
    const appendBody = JSON.parse(String(appendInit.body)) as Record<string, unknown>;
    expect(appendHeaders['Authorization']).toBe(`Bearer ${oneTimeSecret}`);
    expect(appendHeaders['X-Reference-Code']).toBe(refCode);
    expect(typeof appendHeaders['Idempotency-Key']).toBe('string');
    expect(appendBody.actorMode).toBe('GUEST');
    expect(appendBody.clientUpdateId).toBe(appendHeaders['Idempotency-Key']);
    expect(appendBody.referenceCode).toBe(refCode);
    expect(appendBody.updateNote).toBe('Water reached first floor');
    expect(appendBody.affectedCountDelta).toBe(1);
    expect(appendBody.updatedWaterDepthCm).toBe(90);
    expect(appendBody.updatedUrgency).toBe('CRITICAL');

    // DEF-05 append failure handling (e.g., 409 REQUEST_CLOSED)
    fireEvent.change(noteInput, { target: { value: 'Follow-up note after closure' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Update' }));
    await waitFor(() => {
      expect(screen.getByText('REQUEST_CLOSED: Cannot append to closed request.')).toBeTruthy();
    });

    // Zero raw tracking secrets persisted in localStorage or IndexedDB outbox post-append
    expect(JSON.stringify(window.localStorage)).not.toContain(oneTimeSecret);
    expect(await listQueuedDistressDrafts()).toEqual([]);
  }, 15_000);

  it('renders Coordinator [SIMULATED] demarcation cleanly without Phase 7 priority-review UI', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              fullName: 'Coord TN',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              permissions: [
                'distress:read_region',
                'incidents:manage_region',
                'simulation:read',
                'simulation:create',
                'notifications:read_own'
              ],
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord_csrf_phase6',
              idleExpiresAt: '2026-11-28T12:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/coordinator/distress-requests')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: REQ_ID,
                  referenceCode: 'ORB-TN-SIM99999',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  isSimulated: true,
                  categoryCode: 'EVACUATION',
                  status: 'RECEIVED',
                  affectedCount: 3,
                  effectiveAffectedCount: 3,
                  waterDepthCm: null,
                  effectiveWaterDepthCm: null,
                  urgencyLevel: 'HIGH',
                  effectiveUrgencyLevel: 'HIGH',
                  addressText: '[SIMULATED] Adyar Exercise',
                  landmarkText: null,
                  location: null,
                  contactPhone: null,
                  contactName: null,
                  notes: null,
                  suggestedPriorityScore: 68,
                  retentionAnchorAt: null,
                  anonymizedAt: null,
                  createdAt: '2026-11-28T10:00:00.000Z'
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/incidents')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: INC_ID,
                  incidentCode: 'INC-TN-SIM12345',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  isSimulated: true,
                  title: '[SIMULATED] Exercise Cluster',
                  hazardCategory: 'FLOOD',
                  status: 'OPEN',
                  suggestedPriorityScore: 68,
                  effectivePriorityScore: 68,
                  priorityBand: 'P2_HIGH',
                  resolvedAt: null,
                  closedAt: null,
                  version: 1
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

    window.location.hash = '#/coordinator';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('ORB-TN-SIM99999')).toBeTruthy();
      expect(screen.getByText('INC-TN-SIM12345')).toBeTruthy();
    });
    expect(screen.getAllByText('[SIMULATED]').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/priority-review/i)).toBeNull();
    // DEF-04 OPEN incident exposes only permitted transitions (never CLOSED or IN_PROGRESS)
    expect(screen.getByRole('button', { name: 'Verify Incident' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'VERIFIED' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'INVALID' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'DUPLICATE_CLOSED' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'CLOSED' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'IN_PROGRESS' })).toBeNull();
  });

  it('DEF-04: enforces valid Coordinator status transitions, terminal locking, verify, and link/unlink workflows', async () => {
    const patchCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const linkCalls: Array<{ url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];

    let incidentState: {
      id: string;
      incidentCode: string;
      regionId: string;
      districtId: string;
      isSimulated: boolean;
      title: string;
      hazardCategory: string;
      status: string;
      suggestedPriorityScore: number;
      effectivePriorityScore: number;
      priorityBand: string;
      resolvedAt: string | null;
      closedAt: string | null;
      version: number;
    } = {
      id: INC_ID,
      incidentCode: 'INC-TN-SIM12345',
      regionId: TN_REGION_ID,
      districtId: TN_DISTRICT_ID,
      isSimulated: true,
      title: '[SIMULATED] Exercise Cluster',
      hazardCategory: 'FLOOD',
      status: 'OPEN',
      suggestedPriorityScore: 68,
      effectivePriorityScore: 68,
      priorityBand: 'P2_HIGH',
      resolvedAt: null,
      closedAt: null,
      version: 1
    };

    let req2ActiveIncidentId: string | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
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
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              fullName: 'Coord TN',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              permissions: [
                'distress:read_region',
                'distress:verify_region',
                'incidents:manage_region',
                'simulation:read',
                'simulation:create',
                'notifications:read_own'
              ],
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord_csrf_phase6',
              idleExpiresAt: '2026-11-28T12:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/coordinator/distress-requests') && !url.includes('/revoke-token')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: REQ_ID,
                  referenceCode: 'ORB-TN-SIM99999',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  activeIncidentId: INC_ID,
                  isSimulated: true,
                  categoryCode: 'EVACUATION',
                  status: 'LINKED',
                  affectedCount: 3,
                  effectiveAffectedCount: 3,
                  waterDepthCm: null,
                  effectiveWaterDepthCm: null,
                  urgencyLevel: 'HIGH',
                  effectiveUrgencyLevel: 'HIGH',
                  addressText: '[SIMULATED] Adyar Exercise',
                  landmarkText: null,
                  location: null,
                  contactPhone: null,
                  contactName: null,
                  notes: null,
                  suggestedPriorityScore: 68,
                  retentionAnchorAt: null,
                  anonymizedAt: null,
                  createdAt: '2026-11-28T10:00:00.000Z'
                },
                {
                  id: REQ_ID_2,
                  referenceCode: 'ORB-TN-SIM88888',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  activeIncidentId: req2ActiveIncidentId,
                  isSimulated: true,
                  categoryCode: 'MEDICAL',
                  status: req2ActiveIncidentId ? 'LINKED' : 'RECEIVED',
                  affectedCount: 2,
                  effectiveAffectedCount: 2,
                  waterDepthCm: null,
                  effectiveWaterDepthCm: null,
                  urgencyLevel: 'CRITICAL',
                  effectiveUrgencyLevel: 'CRITICAL',
                  addressText: '[SIMULATED] Guindy Drill',
                  landmarkText: null,
                  location: null,
                  contactPhone: null,
                  contactName: null,
                  notes: null,
                  suggestedPriorityScore: 74,
                  retentionAnchorAt: null,
                  anonymizedAt: null,
                  createdAt: '2026-11-28T10:01:00.000Z'
                }
              ],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/coordinator/distress-requests/${REQ_ID}/revoke-token`) && method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: {
                code: 'GUEST_TOKEN_CLOSURE_WINDOW_EXPIRED',
                message: 'Closure grace period elapsed.',
                correlationId: '99999999-9999-4999-8999-999999999902',
                retryable: false
              }
            }),
            { status: 409 }
          )
        );
      }
      if (url.includes(`/incidents/${INC_ID}/verify`) && method === 'POST') {
        incidentState = { ...incidentState, status: 'VERIFIED', version: incidentState.version + 1 };
        return Promise.resolve(new Response(JSON.stringify(incidentState), { status: 200 }));
      }
      if (url.includes(`/incidents/${INC_ID}/status`) && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        patchCalls.push({ url, headers, body });
        const nextStatus = String(body.status);
        incidentState = {
          ...incidentState,
          status: nextStatus,
          version: incidentState.version + 1,
          resolvedAt: nextStatus === 'RESOLVED' ? '2026-11-28T10:15:00.000Z' : incidentState.resolvedAt,
          closedAt: nextStatus === 'CLOSED' ? '2026-11-28T10:20:00.000Z' : null
        };
        return Promise.resolve(new Response(JSON.stringify(incidentState), { status: 200 }));
      }
      if (url.endsWith(`/incidents/${INC_ID}/requests`) && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        linkCalls.push({ url, method, headers, body });
        req2ActiveIncidentId = INC_ID;
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Distress request linked to incident.' }), { status: 200 })
        );
      }
      if (url.includes(`/incidents/${INC_ID}/requests/${REQ_ID_2}`) && method === 'DELETE') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        linkCalls.push({ url, method, headers, body });
        req2ActiveIncidentId = null;
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Distress request unlinked from incident.' }), { status: 200 })
        );
      }
      if (url.includes('/incidents') && method === 'GET') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [incidentState],
              pagination: { nextCursor: null, hasMore: false }
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    window.location.hash = '#/coordinator';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('INC-TN-SIM12345')).toBeTruthy();
      expect(screen.getAllByRole('button', { name: 'Revoke & Reissue Secret' }).length).toBe(2);
    });

    // Verify revoke failure surfaces error banner cleanly
    fireEvent.click(screen.getAllByRole('button', { name: 'Revoke & Reissue Secret' })[0]!);
    await waitFor(() => {
      expect(
        screen.getByText('GUEST_TOKEN_CLOSURE_WINDOW_EXPIRED: Closure grace period elapsed.')
      ).toBeTruthy();
    });

    // 1) OPEN -> VERIFIED via Verify Incident button
    fireEvent.click(screen.getByRole('button', { name: 'Verify Incident' }));
    await waitFor(() => {
      expect(screen.getByText('Incident INC-TN-SIM12345 verified (VERIFIED).')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'IN_PROGRESS' })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Verify Incident' })).toBeNull();
    expect(screen.getByRole('button', { name: 'RESOLVED' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'INVALID' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'DUPLICATE_CLOSED' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'CLOSED' })).toBeNull();

    // 2) Link ORB-TN-SIM88888 to INC-TN-SIM12345
    const linkSelect = screen.getByLabelText('Select distress request to link to INC-TN-SIM12345');
    fireEvent.change(linkSelect, { target: { value: REQ_ID_2 } });
    fireEvent.click(screen.getByRole('button', { name: 'Link Request' }));
    await waitFor(() => {
      expect(screen.getByText('Distress request linked to incident.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Unlink ORB-TN-SIM88888' })).toBeTruthy();
    });

    // 3) Unlink validation (<5 chars) blocks DELETE; valid >=5 chars dispatches DELETE with CSRF
    const reasonInput = screen.getByLabelText('Unlink reason for INC-TN-SIM12345');
    fireEvent.change(reasonInput, { target: { value: 'bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlink ORB-TN-SIM88888' }));
    await waitFor(() => {
      expect(screen.getByText('Unlink reason must be at least 5 characters.')).toBeTruthy();
    });
    expect(linkCalls.filter((c) => c.method === 'DELETE').length).toBe(0);

    fireEvent.change(reasonInput, { target: { value: 'Duplicate household report' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlink ORB-TN-SIM88888' }));
    await waitFor(() => {
      expect(screen.getByText('Distress request unlinked from incident.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Unlink ORB-TN-SIM88888' })).toBeNull();
    });
    expect(linkCalls).toEqual([
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'coord_csrf_phase6' }),
        body: { distressRequestId: REQ_ID_2 }
      }),
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'coord_csrf_phase6' }),
        body: { reason: 'Duplicate household report' }
      })
    ]);

    // 4) VERIFIED -> IN_PROGRESS -> RESOLVED -> Reopen (IN_PROGRESS) -> CLOSED (terminal locking)
    fireEvent.click(screen.getByRole('button', { name: 'IN_PROGRESS' }));
    await waitFor(() => {
      expect(screen.getByText('Incident INC-TN-SIM12345 moved to IN_PROGRESS (v3).')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'RESOLVED' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'CLOSED' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'INVALID' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'RESOLVED' }));
    await waitFor(() => {
      expect(screen.getByText('Incident INC-TN-SIM12345 moved to RESOLVED (v4).')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reopen (IN_PROGRESS)' })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reopen (IN_PROGRESS)' }));
    await waitFor(() => {
      expect(screen.getByText('Incident INC-TN-SIM12345 moved to IN_PROGRESS (v5).')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'CLOSED' }));
    await waitFor(() => {
      expect(screen.getByText('Incident INC-TN-SIM12345 moved to CLOSED (v6).')).toBeTruthy();
    });
    // Terminal incident locks all status transitions, verify, and link actions
    expect(screen.queryByRole('button', { name: 'Verify Incident' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'VERIFIED' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'IN_PROGRESS' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'RESOLVED' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'CLOSED' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'INVALID' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'DUPLICATE_CLOSED' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reopen (IN_PROGRESS)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Link Request' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Duplicate Check' })).toBeTruthy();

    expect(patchCalls.map((c) => c.body)).toEqual([
      { status: 'IN_PROGRESS', version: 2 },
      { status: 'RESOLVED', version: 3 },
      { status: 'IN_PROGRESS', version: 4 },
      { status: 'CLOSED', version: 5 }
    ]);
  }, 15_000);

  it('DEF-04: gates Coordinator incident/revoke controls by permission and hides console for non-Coordinators', async () => {
    let sessionRole: 'COORDINATOR' | 'VOLUNTEER' = 'COORDINATOR';

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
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
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
              fullName: sessionRole === 'COORDINATOR' ? 'Read-Only Coord' : 'Field Volunteer',
              role: sessionRole,
              volunteerVerificationStatus: sessionRole === 'VOLUNTEER' ? 'VERIFIED' : null,
              permissions:
                sessionRole === 'COORDINATOR' ? ['distress:read_region'] : ['volunteer:availability_update'],
              regionIds: [TN_REGION_ID],
              csrfToken: 'role_csrf_phase6',
              idleExpiresAt: '2026-11-28T12:00:00.000Z',
              expiresAt: '2026-11-28T18:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/coordinator/distress-requests')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: REQ_ID,
                  referenceCode: 'ORB-TN-READONLY',
                  regionId: TN_REGION_ID,
                  districtId: TN_DISTRICT_ID,
                  localityId: null,
                  activeIncidentId: null,
                  isSimulated: false,
                  categoryCode: 'FOOD_WATER',
                  status: 'RECEIVED',
                  affectedCount: 2,
                  effectiveAffectedCount: 2,
                  waterDepthCm: null,
                  effectiveWaterDepthCm: null,
                  urgencyLevel: 'MEDIUM',
                  effectiveUrgencyLevel: 'MEDIUM',
                  addressText: 'Tambaram',
                  landmarkText: null,
                  location: null,
                  contactPhone: null,
                  contactName: null,
                  notes: null,
                  suggestedPriorityScore: 40,
                  retentionAnchorAt: null,
                  anonymizedAt: null,
                  createdAt: '2026-11-28T10:00:00.000Z'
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

    window.location.hash = '#/coordinator';
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('ORB-TN-READONLY')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Revoke & Reissue Secret' })).toBeNull();
    expect(screen.queryByText(/Active Regional Incidents/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Verify Incident' })).toBeNull();
    unmount();

    sessionRole = 'VOLUNTEER';
    window.location.hash = '#/staff';
    render(
      <I18nProvider initialLocale="en">
        <App />
      </I18nProvider>
    );
    await waitFor(() => {
      expect(screen.getByText(/Signed in as: Field Volunteer/i)).toBeTruthy();
    });
    expect(screen.queryByText(/Regional Distress Queue/i)).toBeNull();
    expect(screen.queryByText(/Active Regional Incidents/i)).toBeNull();
  }, 15_000);
});
