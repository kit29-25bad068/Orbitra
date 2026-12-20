import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../src/auth/AuthContext.js';
import { CoordinatorConsolePanel } from '../src/components/CoordinatorConsolePanel.js';
import { CoordinatorOpsPanel } from '../src/components/CoordinatorOpsPanel.js';
import { ResponderTasksPanel } from '../src/components/ResponderTasksPanel.js';
import { I18nProvider } from '../src/i18n/I18nProvider.js';
import {
  listResponderOutboxItems,
  loadResponderActiveTasks,
  resetOfflineTestMemoryStore
} from '../src/offline/orbitraOfflineDb.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const INC_ID = '44444444-4444-4444-8444-444444444401';
const RES_ID = '55555555-5555-4555-8555-555555555501';
const TEAM_ID = '55555555-5555-4555-8555-555555555502';
const INV_ID = '66666666-6666-4666-8666-666666666601';
const ASN_ID = '77777777-7777-4777-8777-777777777701';
const FU_CONFLICT_ID = '77777777-7777-4777-8777-777777777702';
const REQ_ID = '33333333-3333-4333-8333-333333333301';
const COORD_USER_ID = '99999999-9999-4999-8999-999999999901';
const RESPONDER_USER_ID = '99999999-9999-4999-8999-999999999902';

function LogoutHelper() {
  const { logout } = useAuth();
  return (
    <button type="button" onClick={() => void logout()}>
      Trigger Logout
    </button>
  );
}

describe('@orbitra/frontend Phase 7 Coordinator Operations, Priority Override & Responder Field Workflows', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetOfflineTestMemoryStore();
  });

  it('supports Coordinator resource/inventory/dispatch/conflict resolution and incident priority override', async () => {
    let resolvedConflict = false;
    let priorityOverridden = false;
    let createdResource = false;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: COORD_USER_ID,
              fullName: 'Meena Coordinator',
              role: 'COORDINATOR',
              volunteerVerificationStatus: null,
              regionIds: [TN_REGION_ID],
              csrfToken: 'coord-csrf-token-value',
              idleExpiresAt: '2026-11-29T10:00:00.000Z',
              expiresAt: '2026-11-29T10:00:00.000Z',
              permissions: [
                'distress:read_region',
                'incidents:manage_region',
                'incidents:override_priority',
                'resources:manage_region',
                'inventory:move_region',
                'assignments:dispatch',
                'simulation:read',
                'simulation:create'
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/regions/${TN_REGION_ID}/districts`)) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/distress-requests?')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
      }
      if (url.includes('/incidents?')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: INC_ID,
                  incidentCode: 'INC-TN-701',
                  regionId: TN_REGION_ID,
                  title: 'Adyar Embankment Breach',
                  hazardCategory: 'FLOOD',
                  priorityBand: priorityOverridden ? 'CRITICAL' : 'HIGH',
                  status: 'VERIFIED',
                  isSimulated: false,
                  version: priorityOverridden ? 2 : 1,
                  updatedAt: '2026-11-28T10:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/incidents/${INC_ID}/priority-review`) && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        expect(typeof parsed['overrideScore']).toBe('number');
        expect(typeof parsed['overrideReason']).toBe('string');
        priorityOverridden = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: INC_ID,
              incidentCode: 'INC-TN-701',
              regionId: TN_REGION_ID,
              title: 'Adyar Embankment Breach',
              hazardCategory: 'FLOOD',
              priorityBand: parsed['overrideBand'] ?? 'P1_CRITICAL',
              effectivePriorityScore: parsed['overrideScore'] ?? 95,
              status: 'VERIFIED',
              isSimulated: false,
              version: 2,
              updatedAt: '2026-11-28T10:00:00.000Z'
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/resources') && (!init?.method || init.method === 'GET') || url.includes('/resources?')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: createdResource
                ? [
                    {
                      id: RES_ID,
                      regionId: TN_REGION_ID,
                      categoryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
                      name: 'Velachery Rescue Boat 07',
                      resourceType: 'BOAT',
                      currentStatus: 'AVAILABLE',
                      isSimulated: false,
                      version: 1,
                      updatedAt: '2026-11-28T10:00:00.000Z'
                    }
                  ]
                : []
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith('/resources') && init?.method === 'POST') {
        createdResource = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: RES_ID,
              regionId: TN_REGION_ID,
              categoryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
              name: 'Velachery Rescue Boat 07',
              resourceType: 'BOAT',
              currentStatus: 'AVAILABLE',
              isSimulated: false,
              version: 1,
              updatedAt: '2026-11-28T10:00:00.000Z'
            }),
            { status: 201 }
          )
        );
      }
      if (url.includes('/teams')) {
        return Promise.resolve(new Response(JSON.stringify({ items: [{ id: TEAM_ID, regionId: TN_REGION_ID, name: 'Team Alpha' }] }), { status: 200 }));
      }
      if (url.includes('/inventory')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: INV_ID,
                  regionId: TN_REGION_ID,
                  categoryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
                  itemName: 'Emergency Ration Kit',
                  unitOfMeasure: 'PACKS',
                  quantityOnHand: 40,
                  quantityReserved: 5,
                  quantityAvailable: 35,
                  isSimulated: false,
                  version: 1,
                  updatedAt: '2026-11-28T10:00:00.000Z'
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes(`/assignments/${ASN_ID}/conflict-notes/${FU_CONFLICT_ID}/resolve`) && init?.method === 'POST') {
        resolvedConflict = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({ fieldUpdateId: FU_CONFLICT_ID, syncConflictStatus: 'REVIEWED_RESOLVED' }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/assignments/eligible-staff')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
                  fullName: 'Ravi Responder',
                  role: 'FIELD_RESPONDER',
                  volunteerVerificationStatus: null
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/assignments') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ASN_ID,
                  regionId: TN_REGION_ID,
                  incidentId: INC_ID,
                  primaryResourceId: RES_ID,
                  status: 'IN_PROGRESS',
                  priorityBand: 'HIGH',
                  instructions: 'Deploy rescue boat to Sector 4',
                  isSimulated: false,
                  version: 2,
                  updatedAt: '2026-11-28T10:00:00.000Z',
                  preservedConflictNotes: [
                    {
                      fieldUpdateId: FU_CONFLICT_ID,
                      syncConflictStatus: resolvedConflict ? 'REVIEWED_RESOLVED' : 'PRESERVED_FOR_REVIEW',
                      progressNote: 'Road underwater near bridge',
                      createdAt: '2026-11-28T10:05:00.000Z'
                    }
                  ]
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    });

    render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <CoordinatorConsolePanel selectedRegionId={TN_REGION_ID} />
          <CoordinatorOpsPanel selectedRegionId={TN_REGION_ID} />
        </AuthProvider>
      </I18nProvider>
    );

    await screen.findByText('INC-TN-701');

    // Priority override UI works and never exposes forbidden literal endpoint segment
    expect(screen.queryByText(/priority-review/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Priority band override for INC-TN-701'), {
      target: { value: 'CRITICAL' }
    });
    fireEvent.change(screen.getByLabelText('Priority score override for INC-TN-701'), {
      target: { value: '95' }
    });
    fireEvent.change(screen.getByLabelText('Priority override reason for INC-TN-701'), {
      target: { value: 'Rising floodwaters threatening hospital' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Override Priority' }));

    await waitFor(() => {
      expect(priorityOverridden).toBe(true);
    });

    // Resource registration + RDM-03 offline conflict resolution
    fireEvent.change(screen.getByPlaceholderText('Resource name (e.g. Boat 1)'), {
      target: { value: 'Velachery Rescue Boat 07' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Register Resource' }));

    await waitFor(() => {
      expect(screen.getAllByText(/Velachery Rescue Boat 07/).length).toBeGreaterThanOrEqual(2);
    });

    expect(screen.getByText(/Road underwater near bridge/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Mark Conflict Reviewed' }));
    await waitFor(() => {
      expect(resolvedConflict).toBe(true);
    });

    expect(fetchSpy).toHaveBeenCalled();
  });

  it('manages responder active task accept/start/complete, queues offline field note, preserves note + purges task cache on 409 conflict & logout', async () => {
    let taskStatus: 'ASSIGNED' | 'ACCEPTED' | 'IN_PROGRESS' = 'ASSIGNED';
    let version = 1;
    let simulate409 = false;
    let online = true;
    const outboxCounts: number[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/auth/session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              userId: RESPONDER_USER_ID,
              fullName: 'Karthik Responder',
              role: 'FIELD_RESPONDER',
              volunteerVerificationStatus: null,
              regionIds: [TN_REGION_ID],
              csrfToken: 'resp-csrf-token-value',
              idleExpiresAt: '2026-11-29T10:00:00.000Z',
              expiresAt: '2026-11-29T10:00:00.000Z',
              permissions: ['assignments:execute_assigned']
            }),
            { status: 200 }
          )
        );
      }
      if (url.includes('/auth/logout')) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith('/assignments') && (!init?.method || init.method === 'GET')) {
        if (simulate409) {
          return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: ASN_ID,
                  regionId: TN_REGION_ID,
                  incidentId: INC_ID,
                  primaryResourceId: RES_ID,
                  status: taskStatus,
                  priorityBand: 'HIGH',
                  instructions: 'Evacuate 4 residents on East Street',
                  isSimulated: false,
                  version,
                  updatedAt: '2026-11-28T10:00:00.000Z',
                  householdTargets: [
                    {
                      distressRequestId: REQ_ID,
                      referenceCode: 'ORB-TN-9001',
                      categoryCode: 'RESCUE_TRAPPED',
                      effectiveUrgencyLevel: 'HIGH',
                      effectiveAffectedCount: 4,
                      locationSummary: '14 East Mada St, Chennai',
                      outcomeStatus: 'PENDING'
                    }
                  ]
                }
              ]
            }),
            { status: 200 }
          )
        );
      }
      if (url.endsWith(`/assignments/${ASN_ID}/accept`) && init?.method === 'POST') {
        taskStatus = 'ACCEPTED';
        version = 2;
        return Promise.resolve(new Response(JSON.stringify({ status: 'ACCEPTED', version }), { status: 200 }));
      }
      if (url.endsWith(`/assignments/${ASN_ID}/status`) && init?.method === 'PATCH') {
        taskStatus = 'IN_PROGRESS';
        version = 3;
        return Promise.resolve(new Response(JSON.stringify({ status: 'IN_PROGRESS', version }), { status: 200 }));
      }
      if (url.endsWith(`/assignments/${ASN_ID}/field-updates`) && init?.method === 'POST') {
        if (simulate409) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                error: {
                  code: 'OFFLINE_ASSIGNMENT_STALE_CONFLICT',
                  message: 'Assignment already completed by another responder; field note preserved.',
                  correlationId: '88888888-8888-4888-8888-888888888801',
                  retryable: false,
                  conflictDetails: {
                    serverCurrentStatus: 'COMPLETED',
                    preservedFieldUpdateId: FU_CONFLICT_ID,
                    syncConflictStatus: 'PRESERVED_FOR_REVIEW',
                    localCacheAction: 'PURGE_TASK_CACHE'
                  }
                }
              }),
              { status: 409 }
            )
          );
        }
        return Promise.resolve(new Response(JSON.stringify({ id: FU_CONFLICT_ID }), { status: 201 }));
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
    });

    const view = render(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <LogoutHelper />
          <ResponderTasksPanel isOnline={online} onResponderOutboxCountChange={(c) => outboxCounts.push(c)} />
        </AuthProvider>
      </I18nProvider>
    );

    await screen.findByText(/Evacuate 4 residents on East Street/);
    expect(screen.getByText(/14 East Mada St, Chennai/)).toBeDefined();

    // Cached locally in IndexedDB while active
    const cachedBefore = await loadResponderActiveTasks(RESPONDER_USER_ID);
    expect(cachedBefore?.tasks).toHaveLength(1);

    // Accept -> Start
    fireEvent.click(screen.getByRole('button', { name: 'Accept Assignment' }));
    await waitFor(() => expect(taskStatus).toBe('ACCEPTED'));

    fireEvent.click(screen.getByRole('button', { name: 'Start Field Work' }));
    await waitFor(() => expect(taskStatus).toBe('IN_PROGRESS'));

    // Queue field update while offline
    online = false;
    view.rerender(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <LogoutHelper />
          <ResponderTasksPanel isOnline={online} onResponderOutboxCountChange={(c) => outboxCounts.push(c)} />
        </AuthProvider>
      </I18nProvider>
    );

    fireEvent.change(screen.getByLabelText(`Field progress note for ${ASN_ID.slice(0, 8)}`), {
      target: { value: 'Water receding near temple lane' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send Field Update' }));

    await waitFor(async () => {
      const queued = await listResponderOutboxItems();
      expect(queued).toHaveLength(1);
    });

    // Reconnect and trigger 409 OFFLINE_ASSIGNMENT_STALE_CONFLICT -> must purge PII task cache & clear queue
    simulate409 = true;
    online = true;
    view.rerender(
      <I18nProvider initialLocale="en">
        <AuthProvider>
          <LogoutHelper />
          <ResponderTasksPanel isOnline={online} onResponderOutboxCountChange={(c) => outboxCounts.push(c)} />
        </AuthProvider>
      </I18nProvider>
    );

    await screen.findByText(/Offline Conflict \(RDM-03\)/);
    const after409Cache = await loadResponderActiveTasks(RESPONDER_USER_ID);
    expect(after409Cache?.tasks ?? []).toHaveLength(0);
    const outboxAfter409 = await listResponderOutboxItems();
    expect(outboxAfter409).toHaveLength(1);
    expect(outboxAfter409[0]?.syncStatus).toBe('CONFLICT_PRESERVED');

    // Explicit logout also guarantees empty offline responder stores
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Logout' }));
    await waitFor(async () => {
      expect(await loadResponderActiveTasks(RESPONDER_USER_ID)).toBeNull();
      expect(await listResponderOutboxItems()).toHaveLength(0);
    });
  });
});
