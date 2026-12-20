import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../src/auth/AuthContext.js';
import { AdminGovernancePanel } from '../src/components/AdminGovernancePanel.js';
import { AnalyticsOverviewPanel } from '../src/components/AnalyticsOverviewPanel.js';
import { NotificationsPanel } from '../src/components/NotificationsPanel.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const ADMIN_USER_ID = '99999999-9999-4999-8999-999999999999';
const NOTIF_ID = '12121212-1212-4121-8121-121212121201';

describe('@orbitra/frontend Phase 9 Notifications, Analytics & Administration UI', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('renders Notifications (with SMS deferred notice + mark read), Analytics Overview (no PII), and Admin Governance (OA-02 user provision & OA-09 dryRun/execute purge)', async () => {
    let notifRead = false;
    let userCreated = false;
    let purgeExecuted = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: ADMIN_USER_ID,
              fullName: 'Asha Platform Admin',
              role: 'ADMINISTRATOR',
              volunteerVerificationStatus: null,
              regionIds: [],
              csrfToken: 'admin-csrf-token-value-1234',
              idleExpiresAt: '2026-11-29T10:00:00.000Z',
              expiresAt: '2026-11-29T10:00:00.000Z',
              permissions: [
                'notifications:read_own',
                'analytics:read_platform',
                'simulation:read',
                'admin:users_manage',
                'admin:regions_manage',
                'admin:audit_read',
                'admin:system_manage'
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/notifications?') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: NOTIF_ID,
                  eventSeq: 1,
                  regionId: TN_REGION_ID,
                  recipientUserId: ADMIN_USER_ID,
                  distressRequestId: null,
                  alertId: null,
                  channel: 'IN_APP',
                  eventType: 'DISTRESS_RECEIVED',
                  isSimulated: false,
                  payload: { summaryText: 'New distress request queued in Chennai' },
                  deliveryStatus: 'DELIVERED',
                  readAt: notifRead ? '2026-11-28T10:05:00.000Z' : null,
                  createdAt: '2026-11-28T10:00:00.000Z'
                }
              ],
              nextCursor: null
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/notifications/${NOTIF_ID}/detail`) && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              notification: {
                id: NOTIF_ID,
                eventSeq: 1,
                regionId: TN_REGION_ID,
                recipientUserId: ADMIN_USER_ID,
                distressRequestId: '22222222-2222-4222-8222-222222222201',
                alertId: null,
                channel: 'IN_APP',
                eventType: 'DISTRESS_RECEIVED',
                isSimulated: false,
                payload: { summaryText: 'New distress request queued in Chennai' },
                deliveryStatus: 'DELIVERED',
                readAt: notifRead ? '2026-11-28T10:05:00.000Z' : null,
                createdAt: '2026-11-28T10:00:00.000Z'
              },
              distressSummary: {
                id: '22222222-2222-4222-8222-222222222201',
                referenceCode: 'ORB-TN-DETAIL01',
                categoryCode: 'INFANT_CARE',
                urgencyLevel: 'HIGH',
                status: 'RECEIVED',
                affectedCount: 3,
                hasMedicalNeed: false,
                hasInfant: true,
                hasElderly: false,
                hasMobilityNeed: false,
                locationSource: 'LIVE_GPS',
                districtName: 'Coimbatore',
                localityName: 'Peelamedu',
                submittedAt: '2026-11-28T10:00:00.000Z',
                anonymized: false,
                piiAccessGranted: true,
                piiRestrictionReason: null,
                contactName: 'Karthik Rajan',
                contactPhone: '+919840011223',
                addressText: '12 Avinashi Road',
                landmarkText: 'Near Hopes College',
                notes: 'Need baby formula and clean water.',
                location: { lat: 11.0245, lng: 77.0112 }
              },
              alertSummary: null
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/notifications/${NOTIF_ID}/read`) && init?.method === 'POST') {
        notifRead = true;
        return Promise.resolve(
          new Response(JSON.stringify({ id: NOTIF_ID, readAt: '2026-11-28T10:05:00.000Z' }), {
            status: 200
          })
        );
      }
      if (url.includes('/analytics/overview')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              generatedAt: '2026-11-28T10:00:00.000Z',
              includeSimulated: false,
              simulationReadAuthorized: true,
              totals: {
                distressTotal: 4,
                distressOpen: 3,
                distressClosed: 1,
                affectedPeopleOpen: 12,
                incidentsTotal: 2,
                incidentsActive: 2,
                incidentsClosed: 0,
                p1CriticalActive: 1,
                p2HighActive: 1,
                resourcesAvailable: 5,
                resourcesAssigned: 2,
                assignmentsActive: 2,
                assignmentsCompleted: 0,
                preservedConflictsPending: 1,
                alertsPublished: 1
              },
              regions: [
                {
                  regionId: TN_REGION_ID,
                  regionCode: 'TN',
                  regionNameEn: 'Tamil Nadu',
                  isSimulated: false,
                  distressTotal: 4,
                  distressOpen: 3,
                  distressClosed: 1,
                  affectedPeopleOpen: 12,
                  incidentsTotal: 2,
                  incidentsActive: 2,
                  incidentsClosed: 0,
                  p1CriticalActive: 1,
                  p2HighActive: 1,
                  resourcesAvailable: 5,
                  resourcesAssigned: 2,
                  assignmentsActive: 2,
                  assignmentsCompleted: 0,
                  preservedConflictsPending: 1,
                  alertsPublished: 1
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/admin/users') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ADMIN_USER_ID,
                  email: 'admin@orbitra.local',
                  phone: null,
                  fullName: 'Asha Platform Admin',
                  role: 'ADMINISTRATOR',
                  accountStatus: 'ACTIVE',
                  volunteerVerificationStatus: null,
                  regionIds: [],
                  createdAt: '2026-11-28T09:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/admin/users') && init?.method === 'POST') {
        userCreated = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: {
                id: '88888888-8888-4888-8888-888888888801',
                email: 'coord2@orbitra.local',
                phone: null,
                fullName: 'Priya Coordinator',
                role: 'COORDINATOR',
                accountStatus: 'ACTIVE',
                volunteerVerificationStatus: null,
                regionIds: [TN_REGION_ID],
                createdAt: '2026-11-28T10:10:00.000Z'
              },
              sessionCreated: false
            }),
            { status: 201 }
          )
        );
      }
      if (url.includes('/admin/regions/assignments')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/admin/audit-logs')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 101,
                  eventId: '77777777-7777-4777-8777-777777777701',
                  aggregateType: 'user_account',
                  aggregateId: ADMIN_USER_ID,
                  actorType: 'STAFF_USER',
                  actorUserId: ADMIN_USER_ID,
                  actorTokenId: null,
                  actorRole: 'ADMINISTRATOR',
                  regionId: null,
                  actionCode: 'ADMIN_USER_CREATED',
                  metadata: {},
                  correlationId: '66666666-6666-4666-8666-666666666601',
                  occurredAt: '2026-11-28T10:00:00.000Z',
                  recordedAt: '2026-11-28T10:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/admin/jobs/dlq')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: '55555555-5555-4555-8555-555555555501',
                  jobType: 'SYNC_EXPORT',
                  dedupKey: null,
                  status: 'DEAD_LETTER',
                  attempts: 5,
                  maxAttempts: 5,
                  runAfter: '2026-11-28T10:00:00.000Z',
                  lastErrorRedacted: '[REDACTED_DB_URI] error',
                  createdAt: '2026-11-28T09:50:00.000Z',
                  updatedAt: '2026-11-28T10:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/admin/config')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              aiEnabled: false,
              smsEnabled: false,
              externalAlertAutoPublish: false,
              shelterStaleHours: 6,
              piiRetentionDays: 90,
              guestTokenTtlDays: 90,
              maintenanceBanner: null,
              updatedAt: '2026-11-28T10:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/admin/simulated-data/purge') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}')) as { dryRun: boolean };
        if (!parsed.dryRun) purgeExecuted = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              dryRun: parsed.dryRun,
              regionId: null,
              deletedCountsByTable: { alerts: 2 },
              totalSimulatedRowsAffected: 2,
              realOperationalRowsAffected: 0,
              auditEventId: parsed.dryRun ? null : '44444444-4444-4444-8444-444444444401'
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <NotificationsPanel />
          <AnalyticsOverviewPanel />
          <AdminGovernancePanel selectedRegionId={TN_REGION_ID} />
        </AuthProvider>
      </I18nProvider>
    );

    await screen.findByText(/New distress request queued in Chennai/);
    expect(screen.getByText(/SMS alerts remain disabled/i)).toBeDefined();
    expect(screen.getByText(/Tamil Nadu \(TN\)/)).toBeDefined();
    expect(screen.getByText(/AI_ENABLED=false/)).toBeDefined();
    expect(screen.getByText(/\[REDACTED_DB_URI\] error/)).toBeDefined();
    expect(screen.getAllByText(/Admin-Assisted Citizen Account Recovery/)).toHaveLength(1);
    expect(screen.getByText(new RegExp(`UUID: ${ADMIN_USER_ID}`))).toBeDefined();

    // Open expandable notification detail drawer
    fireEvent.click(screen.getByRole('button', { name: 'View Details' }));
    await screen.findByText('ORB-TN-DETAIL01');
    expect(screen.getByText('Karthik Rajan')).toBeDefined();
    expect(screen.getByText('+919840011223')).toBeDefined();
    expect(screen.getByText('12 Avinashi Road')).toBeDefined();
    expect(screen.getByText(/Need baby formula and clean water/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Details' }));
    await waitFor(() => expect(screen.queryByText('ORB-TN-DETAIL01')).toBeNull());

    // Mark notification read
    fireEvent.click(screen.getByRole('button', { name: 'Mark Read' }));
    await waitFor(() => expect(notifRead).toBe(true));

    // OA-02 User provisioning
    fireEvent.change(screen.getByPlaceholderText('Staff / coordinator email'), {
      target: { value: 'coord2@orbitra.local' }
    });
    fireEvent.change(screen.getByPlaceholderText('Full name'), {
      target: { value: 'Priya Coordinator' }
    });
    fireEvent.change(screen.getByPlaceholderText('Password (>=12 chars)'), {
      target: { value: 'StrongPassword#2026' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Provision User/ }));
    await waitFor(() => expect(userCreated).toBe(true));

    // OA-09 Simulated purge Dry Run -> Execute
    fireEvent.click(screen.getByRole('button', { name: 'Dry Run Purge' }));
    await screen.findByText(/Dry run complete: 2 simulated rows targeted, 0 real rows/);

    fireEvent.change(screen.getByPlaceholderText('Type PURGE SIMULATED DATA to execute'), {
      target: { value: 'PURGE SIMULATED DATA' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Execute Simulated Purge' }));
    await waitFor(() => expect(purgeExecuted).toBe(true));
  });
});
