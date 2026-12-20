import crypto from 'node:crypto';
import {
  DEFAULT_ROLE_PERMISSIONS,
  IncidentMutationAckSchema,
  PHASE7_RESOURCE_CATEGORIES,
  STANDARD_ERROR_CODES,
  type AssignmentSummary,
  type CoordinatorDistressDetail,
  type DuplicateSuggestionItem,
  type FieldUpdateResponse,
  type IncidentSummary,
  type InventoryItemSummary,
  type InventoryMovementRequest,
  type InventoryMovementResponse,
  type PrimaryRole,
  type ResourceSummary,
  type TeamSummary,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import type { Phase2Database } from '../src/db/types.js';
import {
  createKyselyAssignmentsRepo,
  createKyselyIncidentsRepo,
  createKyselyResourcesRepo,
  deriveSessionCsrfToken,
  evaluateIncidentPriority,
  sha256Hex,
  SseEventBus,
  type AssignmentsRepository,
  type AuditOutboxRepository,
  type DistressRepository,
  type IdempotencyRepository,
  type IncidentsRepository,
  type PersistedAuditOutboxRecord,
  type ResourcesRepository,
  type SessionRepository,
  type StoredIdempotencyRecord
} from '../src/index.js';
import { AppError } from '../src/lib/errors.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const KL_REGION_ID = '11111111-1111-4111-8111-111111111201';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222201';
const COORD_USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const COORD_NO_SIM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const RESPONDER_1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const RESPONDER_2_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
const VERIFIED_VOL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
const PENDING_VOL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6';
const SESSION_SECRET = 'test_phase7_session_secret_more_than_32_chars';
const GUEST_HMAC_KEY = 'test_phase7_guest_hmac_key_more_than_32_chars';

function createPhase7Harness() {
  const sessions = new Map<
    string,
    {
      userId: string;
      role: PrimaryRole;
      volunteerVerificationStatus: VolunteerVerificationStatus | null;
      permissions: string[];
      regionIds: string[];
      csrfSecret: string;
    }
  >();

  const users = new Map<
    string,
    {
      id: string;
      role: PrimaryRole;
      accountStatus: 'ACTIVE' | 'SUSPENDED';
      volunteerStatus: VolunteerVerificationStatus | null;
      regionIds: string[];
    }
  >([
    [
      COORD_USER_ID,
      {
        id: COORD_USER_ID,
        role: 'COORDINATOR',
        accountStatus: 'ACTIVE',
        volunteerStatus: null,
        regionIds: [TN_REGION_ID]
      }
    ],
    [
      COORD_NO_SIM_ID,
      {
        id: COORD_NO_SIM_ID,
        role: 'COORDINATOR',
        accountStatus: 'ACTIVE',
        volunteerStatus: null,
        regionIds: [TN_REGION_ID]
      }
    ],
    [
      RESPONDER_1_ID,
      {
        id: RESPONDER_1_ID,
        role: 'FIELD_RESPONDER',
        accountStatus: 'ACTIVE',
        volunteerStatus: null,
        regionIds: [TN_REGION_ID]
      }
    ],
    [
      RESPONDER_2_ID,
      {
        id: RESPONDER_2_ID,
        role: 'FIELD_RESPONDER',
        accountStatus: 'ACTIVE',
        volunteerStatus: null,
        regionIds: [TN_REGION_ID]
      }
    ],
    [
      VERIFIED_VOL_ID,
      {
        id: VERIFIED_VOL_ID,
        role: 'VOLUNTEER',
        accountStatus: 'ACTIVE',
        volunteerStatus: 'VERIFIED',
        regionIds: [TN_REGION_ID]
      }
    ],
    [
      PENDING_VOL_ID,
      {
        id: PENDING_VOL_ID,
        role: 'VOLUNTEER',
        accountStatus: 'ACTIVE',
        volunteerStatus: 'PENDING_VERIFICATION',
        regionIds: [TN_REGION_ID]
      }
    ]
  ]);

  const auditEvents: PersistedAuditOutboxRecord[] = [];
  const idempotencyStore = new Map<string, StoredIdempotencyRecord>();
  const distressMap = new Map<
    string,
    CoordinatorDistressDetail & { referenceCode: string }
  >();
  const incidentsMap = new Map<string, IncidentSummary>();
  const incidentLinks: Array<{ incidentId: string; distressRequestId: string; linkStatus: 'ACTIVE' | 'UNLINKED' }> = [];
  const resourcesMap = new Map<string, ResourceSummary>();
  const teamsMap = new Map<string, TeamSummary>();
  const inventoryMap = new Map<string, InventoryItemSummary>();
  const assignmentsMap = new Map<string, AssignmentSummary>();
  const activeMembers = new Map<string, Set<string>>();
  const historicalMembers = new Map<string, Set<string>>();
  const fieldUpdatesMap = new Map<
    string,
    {
      id: string;
      assignmentId: string;
      clientUpdateId: string;
      actorUserId: string;
      reportedStatus: string | null;
      progressNote: string;
      syncConflictStatus: 'NONE' | 'PRESERVED_FOR_REVIEW' | 'REVIEW_RESOLVED';
      clientRecordedAt: string;
      serverReceivedAt: string;
    }
  >();

  const seedDistress = (id: string, refCode: string, isSimulated: boolean, regionId = TN_REGION_ID) => {
    distressMap.set(id, {
      id,
      referenceCode: refCode,
      regionId,
      districtId: TN_DISTRICT_ID,
      localityId: null,
      isSimulated,
      categoryCode: 'EVACUATION',
      status: 'RECEIVED',
      affectedCount: 4,
      effectiveAffectedCount: 4,
      waterDepthCm: 95,
      effectiveWaterDepthCm: 95,
      urgencyLevel: 'HIGH',
      effectiveUrgencyLevel: 'HIGH',
      addressText: isSimulated ? '[SIMULATED] Exercise Street 1' : '12 Adyar Main Rd',
      landmarkText: 'Near Water Tank',
      location: { type: 'Point', coordinates: [80.2565, 13.0067] },
      contactPhone: '+919000000001',
      contactName: 'Household Contact',
      notes: null,
      suggestedPriorityScore: 76,
      retentionAnchorAt: null,
      anonymizedAt: null,
      createdAt: new Date().toISOString()
    });
  };

  const REQ_REAL_1 = '99999999-9999-4999-8999-999999999001';
  const REQ_REAL_2 = '99999999-9999-4999-8999-999999999002';
  const REQ_SIM_1 = '99999999-9999-4999-8999-999999999003';
  seedDistress(REQ_REAL_1, 'ORB-TN-REAL0001', false, TN_REGION_ID);
  seedDistress(REQ_REAL_2, 'ORB-TN-REAL0002', false, TN_REGION_ID);
  seedDistress(REQ_SIM_1, 'ORB-TN-SIM00001', true, TN_REGION_ID);

  const INC_REAL_ID = '88888888-8888-4888-8888-888888888001';
  const INC_SIM_ID = '88888888-8888-4888-8888-888888888002';
  const INC_KL_ID = '88888888-8888-4888-8888-888888888003';
  incidentsMap.set(INC_REAL_ID, {
    id: INC_REAL_ID,
    incidentCode: 'INC-TN-REAL0001',
    regionId: TN_REGION_ID,
    districtId: TN_DISTRICT_ID,
    isSimulated: false,
    title: 'Adyar Flood Cluster',
    hazardCategory: 'FLOOD',
    status: 'VERIFIED',
    suggestedPriorityScore: 82,
    effectivePriorityScore: 82,
    priorityBand: 'P1_CRITICAL',
    resolvedAt: null,
    closedAt: null,
    version: 1
  });
  incidentLinks.push({ incidentId: INC_REAL_ID, distressRequestId: REQ_REAL_1, linkStatus: 'ACTIVE' });
  incidentLinks.push({ incidentId: INC_REAL_ID, distressRequestId: REQ_REAL_2, linkStatus: 'ACTIVE' });

  incidentsMap.set(INC_SIM_ID, {
    id: INC_SIM_ID,
    incidentCode: 'INC-TN-SIM00001',
    regionId: TN_REGION_ID,
    districtId: TN_DISTRICT_ID,
    isSimulated: true,
    title: '[SIMULATED] Drill Cluster',
    hazardCategory: 'FLOOD',
    status: 'VERIFIED',
    suggestedPriorityScore: 76,
    effectivePriorityScore: 76,
    priorityBand: 'P2_HIGH',
    resolvedAt: null,
    closedAt: null,
    version: 1
  });
  incidentLinks.push({ incidentId: INC_SIM_ID, distressRequestId: REQ_SIM_1, linkStatus: 'ACTIVE' });

  incidentsMap.set(INC_KL_ID, {
    id: INC_KL_ID,
    incidentCode: 'INC-KL-REAL0001',
    regionId: KL_REGION_ID,
    districtId: TN_DISTRICT_ID,
    isSimulated: false,
    title: 'Kochi Cluster',
    hazardCategory: 'FLOOD',
    status: 'VERIFIED',
    suggestedPriorityScore: 60,
    effectivePriorityScore: 60,
    priorityBand: 'P2_HIGH',
    resolvedAt: null,
    closedAt: null,
    version: 1
  });

  function issueSession(params: {
    userId: string;
    role: PrimaryRole;
    volunteerVerificationStatus?: VolunteerVerificationStatus | null;
    permissions?: string[];
    regionIds?: string[];
  }) {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const csrfToken = deriveSessionCsrfToken(SESSION_SECRET, rawToken);
    const permissions = params.permissions ?? [...DEFAULT_ROLE_PERMISSIONS[params.role]];
    const regionIds = params.regionIds ?? [TN_REGION_ID];
    sessions.set(tokenHash, {
      userId: params.userId,
      role: params.role,
      volunteerVerificationStatus: params.volunteerVerificationStatus ?? null,
      permissions,
      regionIds,
      csrfSecret: csrfToken
    });
    return {
      cookie: `orb_sid=${rawToken}`,
      csrf: csrfToken
    };
  }

  const auditRepo: AuditOutboxRepository = {
    async insertOutbox(rec) {
      const row: PersistedAuditOutboxRecord = {
        ...rec,
        id: String(auditEvents.length + 1),
        processedAt: null,
        attempts: 0,
        lastError: null,
        createdAt: new Date()
      };
      auditEvents.push(row);
      return row;
    },
    async claimUnprocessedBatch() {
      return [];
    },
    async insertAuditLogFromOutbox() {},
    async markOutboxProcessed() {},
    async markOutboxAttemptFailed() {}
  };

  const sessionRepo: SessionRepository = {
    async findActiveSessionByTokenHash(tokenHash) {
      const s = sessions.get(tokenHash);
      if (!s) return null;
      return {
        sessionId: tokenHash.slice(0, 16),
        userId: s.userId,
        fullName: `${s.role} User`,
        role: s.role,
        accountStatus: 'ACTIVE',
        volunteerVerificationStatus: s.volunteerVerificationStatus,
        permissions: s.permissions,
        regionIds: s.regionIds,
        csrfTokenHash: sha256Hex(s.csrfSecret),
        expiresAt: new Date(Date.now() + 86_400_000),
        idleExpiresAt: new Date(Date.now() + 28_800_000)
      };
    },
    async touchSessionIdleExpiry() {}
  };

  const idempotencyRepo: IdempotencyRepository = {
    async claimOrGet(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      const existing = idempotencyStore.get(k);
      if (existing) return { claimed: false, existing };
      idempotencyStore.set(k, {
        idempotencyKey: input.idempotencyKey,
        endpointKey: input.endpointKey,
        actorScope: input.actorScope,
        requestHash: input.requestHash,
        status: 'IN_PROGRESS',
        responseStatus: null,
        responseBodyJson: null,
        sealedResponseCiphertext: null,
        expiresAt: input.expiresAt
      });
      return { claimed: true };
    },
    async completeUnsealed(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      const rec = idempotencyStore.get(k);
      if (rec) {
        rec.status = 'COMPLETED';
        rec.responseStatus = input.responseStatus;
        rec.responseBodyJson = input.responseBodyJson;
      }
    },
    async completeSealed() {},
    async abortInProgress(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      idempotencyStore.delete(k);
    }
  };

  const incidentsRepo: IncidentsRepository = {
    async listIncidents() {
      return { items: Array.from(incidentsMap.values()), nextCursor: null, hasMore: false };
    },
    async getIncidentScopeMeta(incidentId) {
      const inc = incidentsMap.get(incidentId);
      return inc ? { id: inc.id, regionId: inc.regionId, isSimulated: inc.isSimulated } : null;
    },
    async getIncidentSummary({ incidentId, includeSimulated }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc || (inc.isSimulated && !includeSimulated)) return null;
      return inc;
    },
    async createIncident() {
      throw new Error('Unused in Phase 7 harness');
    },
    async patchIncidentStatus() {
      throw new Error('Unused in Phase 7 harness');
    },
    async verifyIncident() {
      throw new Error('Unused in Phase 7 harness');
    },
    async getDuplicateSuggestions(): Promise<DuplicateSuggestionItem[] | null> {
      return [];
    },
    async linkDistressRequest() {
      throw new Error('Unused');
    },
    async unlinkDistressRequest() {
      return null;
    },
    async overridePriority({ incidentId, overrideScore, overrideBand, actorUserId, actorRole, correlationId }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Incident not found');
      if (inc.status === 'CLOSED' || inc.status === 'INVALID' || inc.status === 'DUPLICATE_CLOSED') {
        throw AppError.conflict('Cannot override closed incident', STANDARD_ERROR_CODES.INVALID_INCIDENT_TRANSITION);
      }
      inc.effectivePriorityScore = overrideScore;
      inc.priorityBand = overrideBand;
      inc.version += 1;
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'incident',
        aggregateId: inc.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorTokenId: null,
        actorRole,
        regionId: inc.regionId,
        actionCode: 'INCIDENT_PRIORITY_OVERRIDDEN',
        metadataJson: { effectiveScore: overrideScore, priorityBand: overrideBand, isSimulated: inc.isSimulated },
        correlationId
      });
      return { ...inc };
    }
  };

  const resourcesRepo: ResourcesRepository = {
    async listResources({ regionIds, includeSimulated }) {
      const items = Array.from(resourcesMap.values()).filter(
        (r) => regionIds.includes(r.regionId) && (includeSimulated || !r.isSimulated)
      );
      return { items, nextCursor: null, hasMore: false };
    },
    async getResourceScopeMeta(id) {
      const r = resourcesMap.get(id);
      return r ? { id: r.id, regionId: r.regionId, isSimulated: r.isSimulated } : null;
    },
    async getResourceById({ resourceId, includeSimulated }) {
      const r = resourcesMap.get(resourceId);
      if (!r || (r.isSimulated && !includeSimulated)) return null;
      return r;
    },
    async createResource({ regionId, categoryId, name, resourceType, capabilities, isSimulated }) {
      const cat = PHASE7_RESOURCE_CATEGORIES.find((c) => c.id === categoryId && c.kind === 'REUSABLE_ASSET');
      if (!cat) {
        throw AppError.unprocessable('Invalid REUSABLE_ASSET categoryId.', STANDARD_ERROR_CODES.VALIDATION_ERROR);
      }
      const created: ResourceSummary = {
        id: crypto.randomUUID(),
        regionId,
        categoryId,
        isSimulated,
        name,
        resourceType,
        currentStatus: 'AVAILABLE',
        capabilities: capabilities ?? [],
        version: 1
      };
      resourcesMap.set(created.id, created);
      return created;
    },
    async patchResource({ resourceId, expectedVersion, currentStatus }) {
      const r = resourcesMap.get(resourceId);
      if (!r) throw AppError.notFound('Resource not found.');
      if (r.version !== expectedVersion) {
        throw AppError.conflict('Version mismatch.', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      }
      if (r.currentStatus === 'ASSIGNED' && currentStatus !== undefined) {
        throw AppError.conflict('Cannot patch ASSIGNED resource.', STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT);
      }
      const updated = {
        ...r,
        currentStatus: currentStatus ?? r.currentStatus,
        version: r.version + 1
      };
      resourcesMap.set(resourceId, updated);
      return updated;
    },
    async listTeams({ regionIds, includeSimulated }) {
      const items = Array.from(teamsMap.values()).filter(
        (t) => regionIds.includes(t.regionId) && (includeSimulated || !t.isSimulated)
      );
      return { items, nextCursor: null, hasMore: false };
    },
    async getTeamScopeMeta(id) {
      const t = teamsMap.get(id);
      return t ? { id: t.id, regionId: t.regionId, isSimulated: t.isSimulated } : null;
    },
    async getTeamById({ teamId, includeSimulated }) {
      const t = teamsMap.get(teamId);
      if (!t || (t.isSimulated && !includeSimulated)) return null;
      return t;
    },
    async createTeam({ regionId, resourceId, teamName, teamLeadUserId, memberUserIds, isSimulated }) {
      const r = resourcesMap.get(resourceId);
      if (!r) throw AppError.notFound('Resource not found.');
      if (r.regionId !== regionId) throw AppError.forbidden('Region mismatch', STANDARD_ERROR_CODES.FORBIDDEN_REGION);
      if (r.isSimulated !== isSimulated) throw AppError.conflict('Simulation mismatch');
      for (const uid of memberUserIds) {
        const u = users.get(uid);
        if (!u || !u.regionIds.includes(regionId)) throw AppError.forbidden('Invalid member region');
        if (u.role === 'VOLUNTEER' && u.volunteerStatus !== 'VERIFIED') {
          throw AppError.forbidden('Volunteer not verified', STANDARD_ERROR_CODES.VOLUNTEER_NOT_VERIFIED);
        }
      }
      const created: TeamSummary = {
        id: crypto.randomUUID(),
        regionId,
        resourceId,
        isSimulated,
        teamName,
        teamLeadUserId,
        isActive: true,
        memberUserIds
      };
      teamsMap.set(created.id, created);
      return created;
    },
    async listInventoryItems({ regionIds, includeSimulated }) {
      const items = Array.from(inventoryMap.values()).filter(
        (i) => regionIds.includes(i.regionId) && (includeSimulated || !i.isSimulated)
      );
      return { items, nextCursor: null, hasMore: false };
    },
    async getInventoryItemScopeMeta(id) {
      const item = inventoryMap.get(id);
      return item ? { id: item.id, regionId: item.regionId, isSimulated: item.isSimulated } : null;
    },
    async getInventoryItemById({ itemId, includeSimulated }) {
      const item = inventoryMap.get(itemId);
      if (!item || (item.isSimulated && !includeSimulated)) return null;
      return item;
    },
    async createInventoryItem({ regionId, categoryId, itemName, unit, initialQuantityOnHand, isSimulated }) {
      const cat = PHASE7_RESOURCE_CATEGORIES.find((c) => c.id === categoryId && c.kind === 'CONSUMABLE_SUPPLY');
      if (!cat) {
        throw AppError.unprocessable('Invalid CONSUMABLE_SUPPLY categoryId.', STANDARD_ERROR_CODES.VALIDATION_ERROR);
      }
      const created: InventoryItemSummary = {
        id: crypto.randomUUID(),
        regionId,
        categoryId,
        isSimulated,
        itemName,
        unit,
        quantityOnHand: initialQuantityOnHand,
        quantityReserved: 0,
        quantityAvailable: initialQuantityOnHand,
        version: 1
      };
      inventoryMap.set(created.id, created);
      return created;
    },
    async recordInventoryMovement({ movement }: { movement: InventoryMovementRequest }): Promise<InventoryMovementResponse> {
      const item = inventoryMap.get(movement.inventoryItemId);
      if (!item) throw AppError.notFound('Inventory item not found.');
      const nextOnHand = item.quantityOnHand + movement.onHandDelta;
      const nextReserved = item.quantityReserved + movement.reservedDelta;
      const nextAvailable = nextOnHand - nextReserved;
      if (nextOnHand < 0 || nextReserved < 0 || nextAvailable < 0) {
        throw AppError.unprocessable('Insufficient stock.', STANDARD_ERROR_CODES.INSUFFICIENT_INVENTORY);
      }
      if (movement.movementType === 'DISPATCH') {
        if (movement.reservedDelta === 0 && item.quantityAvailable < Math.abs(movement.onHandDelta)) {
          throw AppError.unprocessable('Insufficient available unreserved stock.', STANDARD_ERROR_CODES.INSUFFICIENT_INVENTORY);
        }
        if (movement.reservedDelta !== 0 && item.quantityReserved < Math.abs(movement.reservedDelta)) {
          throw AppError.unprocessable('Insufficient reserved stock.', STANDARD_ERROR_CODES.INSUFFICIENT_INVENTORY);
        }
      }
      item.quantityOnHand = nextOnHand;
      item.quantityReserved = nextReserved;
      item.quantityAvailable = nextAvailable;
      item.version += 1;
      return {
        movementId: crypto.randomUUID(),
        inventoryItemId: item.id,
        movementType: movement.movementType,
        onHandDelta: movement.onHandDelta,
        reservedDelta: movement.reservedDelta,
        quantityOnHand: item.quantityOnHand,
        quantityReserved: item.quantityReserved,
        quantityAvailable: item.quantityAvailable,
        createdAt: new Date().toISOString()
      };
    }
  };

  const buildTargets = (incidentId: string) =>
    incidentLinks
      .filter((l) => l.incidentId === incidentId && l.linkStatus === 'ACTIVE')
      .map((l) => distressMap.get(l.distressRequestId)!)
      .map((dr) => ({
        distressRequestId: dr.id,
        referenceCode: dr.referenceCode,
        categoryCode: dr.categoryCode,
        effectiveAffectedCount: dr.effectiveAffectedCount,
        effectiveUrgencyLevel: dr.effectiveUrgencyLevel,
        locationSummary: `Chennai (${dr.landmarkText ?? 'Area'})`
      }));

  const buildConflictNotes = (assignmentId: string) =>
    Array.from(fieldUpdatesMap.values())
      .filter((f) => f.assignmentId === assignmentId && f.syncConflictStatus !== 'NONE')
      .map((f) => ({
        fieldUpdateId: f.id,
        actorUserId: f.actorUserId,
        reportedStatus: f.reportedStatus,
        progressNote: f.progressNote,
        syncConflictStatus: f.syncConflictStatus,
        clientRecordedAt: f.clientRecordedAt,
        serverReceivedAt: f.serverReceivedAt
      }));

  const assignmentsRepo: AssignmentsRepository = {
    async listAssignmentsForCoordinator({ regionIds, includeSimulated }) {
      const items = Array.from(assignmentsMap.values()).filter(
        (a) => regionIds.includes(a.regionId) && (includeSimulated || !a.isSimulated)
      );
      return { items, nextCursor: null, hasMore: false };
    },
    async listActiveAssignmentsForResponder({ userId }) {
      const items = Array.from(assignmentsMap.values()).filter(
        (a) =>
          !a.isSimulated &&
          (a.status === 'ASSIGNED' || a.status === 'ACCEPTED' || a.status === 'IN_PROGRESS') &&
          activeMembers.get(a.id)?.has(userId)
      );
      return { items, nextCursor: null, hasMore: false };
    },
    async getAssignmentScopeMeta(id) {
      const a = assignmentsMap.get(id);
      return a ? { id: a.id, regionId: a.regionId, isSimulated: a.isSimulated, status: a.status } : null;
    },
    async isActiveAssignmentMember(id, userId) {
      return Boolean(activeMembers.get(id)?.has(userId));
    },
    async getAssignmentDetail({ assignmentId, includeSimulated, includeConflictNotes }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || (a.isSimulated && !includeSimulated)) return null;
      return {
        ...a,
        memberUserIds: Array.from(activeMembers.get(a.id) ?? []),
        householdTargets: buildTargets(a.incidentId),
        ...(includeConflictNotes ? { preservedConflictNotes: buildConflictNotes(a.id) } : {})
      };
    },
    async createAssignment({ incidentId, resourceId, instructions, memberUserIds, isSimulated }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Incident not found.');
      if (inc.isSimulated !== isSimulated) throw AppError.conflict('Simulation mode mismatch');
      const res = resourcesMap.get(resourceId);
      if (!res) throw AppError.notFound('Resource not found.');
      if (res.regionId !== inc.regionId) throw AppError.forbidden('Resource outside region', STANDARD_ERROR_CODES.FORBIDDEN_REGION);
      if (res.isSimulated !== isSimulated) throw AppError.conflict('Resource simulation mismatch');
      if (res.currentStatus !== 'AVAILABLE') {
        throw AppError.conflict('Resource is already ASSIGNED.', STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT);
      }
      for (const uid of memberUserIds) {
        const u = users.get(uid);
        if (!u || !u.regionIds.includes(inc.regionId)) throw AppError.forbidden('Invalid member region');
        if (u.role === 'VOLUNTEER' && u.volunteerStatus !== 'VERIFIED') {
          throw AppError.forbidden('Volunteer unverified', STANDARD_ERROR_CODES.VOLUNTEER_NOT_VERIFIED);
        }
      }

      res.currentStatus = 'ASSIGNED';
      res.version += 1;
      const created: AssignmentSummary = {
        id: crypto.randomUUID(),
        incidentId: inc.id,
        regionId: inc.regionId,
        resourceId: res.id,
        isSimulated,
        status: 'ASSIGNED',
        instructions,
        priorityBand: inc.priorityBand,
        version: 1,
        memberUserIds,
        householdTargets: buildTargets(inc.id),
        preservedConflictNotes: []
      };
      assignmentsMap.set(created.id, created);
      activeMembers.set(created.id, new Set(memberUserIds));
      historicalMembers.set(created.id, new Set(memberUserIds));
      inc.status = 'IN_PROGRESS';
      return created;
    },
    async acceptAssignment({ assignmentId, expectedVersion, actorUserId }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || a.isSimulated) throw AppError.notFound('Assignment not found.');
      if (!activeMembers.get(assignmentId)?.has(actorUserId)) throw AppError.forbidden('Not active member.');
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      if (a.status !== 'ASSIGNED') throw AppError.conflict('Invalid state', STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT);
      a.status = 'ACCEPTED';
      a.version += 1;
      return a;
    },
    async declineAssignment({ assignmentId, expectedVersion, actorUserId }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || a.isSimulated) throw AppError.notFound('Assignment not found.');
      if (!activeMembers.get(assignmentId)?.has(actorUserId)) throw AppError.forbidden('Not active member.');
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      a.status = 'DECLINED';
      a.version += 1;
      activeMembers.get(assignmentId)?.clear();
      if (a.resourceId) {
        const res = resourcesMap.get(a.resourceId);
        if (res) {
          res.currentStatus = 'AVAILABLE';
          res.version += 1;
        }
      }
      return a;
    },
    async reassignAssignment({ assignmentId, expectedVersion, newResourceId, newMemberUserIds, reason }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a) throw AppError.notFound('Assignment not found.');
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      if (a.resourceId) {
        const oldRes = resourcesMap.get(a.resourceId);
        if (oldRes) oldRes.currentStatus = 'AVAILABLE';
      }
      const nextRes = resourcesMap.get(newResourceId);
      if (!nextRes) throw AppError.notFound('New resource not found.');
      if (nextRes.currentStatus !== 'AVAILABLE') throw AppError.conflict('Resource busy', STANDARD_ERROR_CODES.ASSIGNMENT_CONFLICT);
      a.status = 'REASSIGNED';
      a.version += 1;
      activeMembers.get(assignmentId)?.clear();
      nextRes.currentStatus = 'ASSIGNED';
      const replacement: AssignmentSummary = {
        id: crypto.randomUUID(),
        incidentId: a.incidentId,
        regionId: a.regionId,
        resourceId: nextRes.id,
        isSimulated: a.isSimulated,
        status: 'ASSIGNED',
        instructions: `${a.instructions} [Reassigned: ${reason}]`,
        priorityBand: a.priorityBand,
        version: 1,
        memberUserIds: newMemberUserIds,
        householdTargets: buildTargets(a.incidentId),
        preservedConflictNotes: []
      };
      assignmentsMap.set(replacement.id, replacement);
      activeMembers.set(replacement.id, new Set(newMemberUserIds));
      historicalMembers.set(replacement.id, new Set(newMemberUserIds));
      return replacement;
    },
    async cancelAssignment({ assignmentId, expectedVersion }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a) throw AppError.notFound('Assignment not found.');
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      a.status = 'CANCELLED';
      a.version += 1;
      activeMembers.get(assignmentId)?.clear();
      if (a.resourceId) {
        const res = resourcesMap.get(a.resourceId);
        if (res) res.currentStatus = 'AVAILABLE';
      }
      return a;
    },
    async patchAssignmentStatus({ assignmentId, expectedVersion, actorUserId }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || a.isSimulated) throw AppError.notFound('Assignment not found.');
      if (!historicalMembers.get(assignmentId)?.has(actorUserId)) throw AppError.forbidden('Not member');
      if (a.status === 'CANCELLED' || a.status === 'REASSIGNED' || a.status === 'COMPLETED' || !activeMembers.get(assignmentId)?.has(actorUserId)) {
        const preservedId = crypto.randomUUID();
        fieldUpdatesMap.set(preservedId, {
          id: preservedId,
          assignmentId,
          clientUpdateId: crypto.randomUUID(),
          actorUserId,
          reportedStatus: 'IN_PROGRESS',
          progressNote: 'Attempted IN_PROGRESS transition after server cancellation/reassignment',
          syncConflictStatus: 'PRESERVED_FOR_REVIEW',
          clientRecordedAt: new Date().toISOString(),
          serverReceivedAt: new Date().toISOString()
        });
        throw new AppError({
          statusCode: 409,
          code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
          message: `Assignment is ${a.status}; preserved for coordinator review.`,
          retryable: false,
          conflictDetails: {
            serverCurrentStatus: a.status,
            preservedFieldUpdateId: preservedId,
            syncConflictStatus: 'PRESERVED_FOR_REVIEW',
            localCacheAction: 'PURGE_TASK_CACHE'
          }
        });
      }
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      a.status = 'IN_PROGRESS';
      a.version += 1;
      return a;
    },
    async submitFieldUpdate({ assignmentId, clientUpdateId, reportedStatus, progressNote, clientRecordedAt, actorUserId }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || a.isSimulated) throw AppError.notFound('Assignment not found.');
      if (!historicalMembers.get(assignmentId)?.has(actorUserId)) throw AppError.forbidden('Not member.');
      const isStale =
        !activeMembers.get(assignmentId)?.has(actorUserId) ||
        a.status === 'CANCELLED' ||
        a.status === 'REASSIGNED' ||
        a.status === 'COMPLETED' ||
        a.status === 'DECLINED';
      if (isStale) {
        const preservedId = crypto.randomUUID();
        fieldUpdatesMap.set(preservedId, {
          id: preservedId,
          assignmentId,
          clientUpdateId,
          actorUserId,
          reportedStatus: reportedStatus ?? null,
          progressNote,
          syncConflictStatus: 'PRESERVED_FOR_REVIEW',
          clientRecordedAt: clientRecordedAt.toISOString(),
          serverReceivedAt: new Date().toISOString()
        });
        throw new AppError({
          statusCode: 409,
          code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
          message: `Assignment is ${a.status}; note preserved for review.`,
          retryable: false,
          conflictDetails: {
            serverCurrentStatus: a.status,
            preservedFieldUpdateId: preservedId,
            syncConflictStatus: 'PRESERVED_FOR_REVIEW',
            localCacheAction: 'PURGE_TASK_CACHE'
          }
        });
      }
      const id = crypto.randomUUID();
      const serverReceivedAt = new Date().toISOString();
      fieldUpdatesMap.set(id, {
        id,
        assignmentId,
        clientUpdateId,
        actorUserId,
        reportedStatus: reportedStatus ?? null,
        progressNote,
        syncConflictStatus: 'NONE',
        clientRecordedAt: clientRecordedAt.toISOString(),
        serverReceivedAt
      });
      return { fieldUpdateId: id, assignmentId, syncConflictStatus: 'NONE', serverReceivedAt };
    },
    async completeAssignment({ assignmentId, expectedVersion, summary, householdOutcomes, actorUserId }) {
      const a = assignmentsMap.get(assignmentId);
      if (!a || a.isSimulated) throw AppError.notFound('Assignment not found.');
      if (!historicalMembers.get(assignmentId)?.has(actorUserId)) throw AppError.forbidden('Not member');
      if (!activeMembers.get(assignmentId)?.has(actorUserId) || a.status === 'CANCELLED' || a.status === 'REASSIGNED') {
        const preservedId = crypto.randomUUID();
        fieldUpdatesMap.set(preservedId, {
          id: preservedId,
          assignmentId,
          clientUpdateId: crypto.randomUUID(),
          actorUserId,
          reportedStatus: 'IN_PROGRESS',
          progressNote: summary,
          syncConflictStatus: 'PRESERVED_FOR_REVIEW',
          clientRecordedAt: new Date().toISOString(),
          serverReceivedAt: new Date().toISOString()
        });
        throw new AppError({
          statusCode: 409,
          code: STANDARD_ERROR_CODES.OFFLINE_ASSIGNMENT_STALE_CONFLICT,
          message: 'Assignment no longer active.',
          retryable: false,
          conflictDetails: {
            serverCurrentStatus: a.status,
            preservedFieldUpdateId: preservedId,
            syncConflictStatus: 'PRESERVED_FOR_REVIEW',
            localCacheAction: 'PURGE_TASK_CACHE'
          }
        });
      }
      if (a.version !== expectedVersion) throw AppError.conflict('Version mismatch', STANDARD_ERROR_CODES.OPTIMISTIC_LOCK_CONFLICT);
      const activeIds = new Set(incidentLinks.filter((l) => l.incidentId === a.incidentId && l.linkStatus === 'ACTIVE').map((l) => l.distressRequestId));
      const submittedIds = new Set(householdOutcomes.map((o) => o.distressRequestId));
      for (const reqId of activeIds) {
        if (!submittedIds.has(reqId)) {
          throw AppError.unprocessable(`Missing outcome for ${reqId}`, STANDARD_ERROR_CODES.VALIDATION_ERROR);
        }
      }
      for (const subId of submittedIds) {
        if (!activeIds.has(subId)) {
          throw AppError.unprocessable(`Unknown household ${subId}`, STANDARD_ERROR_CODES.VALIDATION_ERROR);
        }
      }
      a.status = 'COMPLETED';
      a.version += 1;
      activeMembers.get(assignmentId)?.clear();
      if (a.resourceId) {
        const res = resourcesMap.get(a.resourceId);
        if (res) res.currentStatus = 'AVAILABLE';
      }
      return a;
    },
    async resolveConflictNote({ assignmentId, updateId }): Promise<FieldUpdateResponse | null> {
      const f = fieldUpdatesMap.get(updateId);
      if (!f || f.assignmentId !== assignmentId) return null;
      f.syncConflictStatus = 'REVIEW_RESOLVED';
      return {
        fieldUpdateId: f.id,
        assignmentId: f.assignmentId,
        syncConflictStatus: f.syncConflictStatus,
        serverReceivedAt: f.serverReceivedAt
      };
    }
  };

  const distressRepo = {
    async authenticateGuestTokenWithLockout() {
      throw AppError.unauthorized('Not needed');
    }
  } as unknown as DistressRepository;

  const eventBus = new SseEventBus();
  const config = loadConfig({ NODE_ENV: 'test' });
  const app = createApp({
    config,
    readinessDeps: {
      checkDatabase: async () => true,
      checkPostgis: async () => true,
      checkWorker: async () => 'OK'
    },
    phase6Deps: {
      distressRepo,
      incidentsRepo,
      idempotencyRepo,
      eventBus,
      sessionRepo,
      sessionSecret: SESSION_SECRET,
      guestTokenHmacKey: GUEST_HMAC_KEY,
      auditRepo
    },
    phase7Deps: {
      resourcesRepo,
      assignmentsRepo,
      idempotencyRepo,
      eventBus,
      sessionRepo,
      sessionSecret: SESSION_SECRET,
      auditRepo
    }
  });

  return {
    app,
    issueSession,
    auditEvents,
    resourcesMap,
    inventoryMap,
    assignmentsMap,
    INC_REAL_ID,
    INC_SIM_ID,
    INC_KL_ID,
    REQ_REAL_1,
    REQ_REAL_2,
    REQ_SIM_1
  };
}

describe('Phase 7 Prioritization, Resources, Inventory, Assignments & RDM-03 Offline Conflict Handling', () => {
  let h: ReturnType<typeof createPhase7Harness>;

  beforeEach(() => {
    h = createPhase7Harness();
  });

  it('computes deterministic AI-free priority scores & enforces audited priority-review with AUD-FIN-01 separation', async () => {
    const det = evaluateIncidentPriority({
      maxHouseholdScore: 76,
      householdCount: 3,
      totalAffectedPeople: 10,
      hasMedicalOrCritical: true,
      hasVulnerableHousehold: true
    });
    expect(det.factors.aiEnabled).toBe(false);
    expect(det.score).toBe(96);
    expect(det.band).toBe('P1_CRITICAL');

    const coord = h.issueSession({ userId: COORD_USER_ID, role: 'COORDINATOR' });
    const coordNoSim = h.issueSession({
      userId: COORD_NO_SIM_ID,
      role: 'COORDINATOR',
      permissions: DEFAULT_ROLE_PERMISSIONS.COORDINATOR.filter((p) => p !== 'simulation:read')
    });

    // Short override reason (<5) rejected
    const badReason = await request(h.app)
      .post(`/api/v1/incidents/${h.INC_REAL_ID}/priority-review`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({ overrideScore: 95, overrideBand: 'P1_CRITICAL', overrideReason: 'bad' });
    expect(badReason.status).toBe(422);

    // Valid override on real incident returns full IncidentSummary & writes audit
    const okReal = await request(h.app)
      .post(`/api/v1/incidents/${h.INC_REAL_ID}/priority-review`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        overrideScore: 99,
        overrideBand: 'P1_CRITICAL',
        overrideReason: 'Hospital access road submerged; imminent life-safety rescue'
      });
    expect(okReal.status).toBe(200);
    expect(okReal.body.incidentCode).toBe('INC-TN-REAL0001');
    expect(okReal.body.effectivePriorityScore).toBe(99);
    expect(h.auditEvents.some((e) => e.actionCode === 'INCIDENT_PRIORITY_OVERRIDDEN')).toBe(true);

    // Simulated priority override without simulation:read returns strict 3-field AUD-FIN-01 ack
    const okSimNoRead = await request(h.app)
      .post(`/api/v1/incidents/${h.INC_SIM_ID}/priority-review`)
      .set('Cookie', coordNoSim.cookie)
      .set('X-CSRF-Token', coordNoSim.csrf)
      .send({
        overrideScore: 88,
        overrideBand: 'P1_CRITICAL',
        overrideReason: 'Simulated exercise escalation validation'
      });
    expect(okSimNoRead.status).toBe(200);
    expect(IncidentMutationAckSchema.safeParse(okSimNoRead.body).success).toBe(true);
    expect(Object.keys(okSimNoRead.body).sort()).toEqual(['id', 'status', 'version']);

    // Cross-region priority override rejected 403
    const crossRegion = await request(h.app)
      .post(`/api/v1/incidents/${h.INC_KL_ID}/priority-review`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        overrideScore: 90,
        overrideBand: 'P1_CRITICAL',
        overrideReason: 'Cross-region unauthorized override attempt'
      });
    expect(crossRegion.status).toBe(403);
  });

  it('enforces Resources, Teams, Consumable Inventory (non-negative stock & idempotency) and OA-08/DEF-02 isolation', async () => {
    const coord = h.issueSession({ userId: COORD_USER_ID, role: 'COORDINATOR' });
    const coordNoSim = h.issueSession({
      userId: COORD_NO_SIM_ID,
      role: 'COORDINATOR',
      permissions: DEFAULT_ROLE_PERMISSIONS.COORDINATOR.filter((p) => p !== 'simulation:read' && p !== 'simulation:create')
    });

    // Reject simulated resource creation without simulation:create
    const simCreateDenied = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coordNoSim.cookie)
      .set('X-CSRF-Token', coordNoSim.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[0].id,
        name: '[SIMULATED] Boat Alpha',
        resourceType: 'BOAT',
        isSimulated: true
      });
    expect(simCreateDenied.status).toBe(403);

    // Create real boat & simulated boat
    const resReal = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[0].id,
        name: 'Adyar Inflatable Boat 1',
        resourceType: 'BOAT',
        capabilities: ['FLOOD_RESCUE', 'NIGHT_OPS'],
        isSimulated: false
      });
    expect(resReal.status).toBe(201);
    const boatId = resReal.body.id as string;

    const resSim = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[2].id,
        name: '[SIMULATED] Drill Team Unit',
        resourceType: 'TEAM',
        isSimulated: true
      });
    expect(resSim.status).toBe(201);
    const simTeamResId = resSim.body.id as string;

    // OA-08 + DEF-02: simulated GET without sim read -> 404; real GET with ?includeSimulated=true without sim read -> 403
    expect((await request(h.app).get(`/api/v1/resources/${simTeamResId}`).set('Cookie', coordNoSim.cookie)).status).toBe(404);
    expect((await request(h.app).get(`/api/v1/resources/${boatId}?includeSimulated=true`).set('Cookie', coordNoSim.cookie)).status).toBe(403);

    // Version lock patch 409 on stale version, 200 on matching version
    expect(
      (
        await request(h.app)
          .patch(`/api/v1/resources/${boatId}`)
          .set('Cookie', coord.cookie)
          .set('X-CSRF-Token', coord.csrf)
          .send({ currentStatus: 'MAINTENANCE', version: 99 })
      ).status
    ).toBe(409);
    const patched = await request(h.app)
      .patch(`/api/v1/resources/${boatId}`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({ currentStatus: 'MAINTENANCE', version: 1 });
    expect(patched.status).toBe(200);
    expect(patched.body.version).toBe(2);

    // Team creation rejects unverified PENDING_VERIFICATION volunteer (403) & succeeds with RESPONDER + VERIFIED VOLUNTEER
    const teamBad = await request(h.app)
      .post('/api/v1/teams')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        resourceId: simTeamResId,
        teamName: '[SIMULATED] Drill Alpha Team',
        teamLeadUserId: RESPONDER_1_ID,
        memberUserIds: [RESPONDER_1_ID, PENDING_VOL_ID],
        isSimulated: true
      });
    expect(teamBad.status).toBe(403);

    const teamOk = await request(h.app)
      .post('/api/v1/teams')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        resourceId: simTeamResId,
        teamName: '[SIMULATED] Drill Alpha Team',
        teamLeadUserId: RESPONDER_1_ID,
        memberUserIds: [RESPONDER_1_ID, VERIFIED_VOL_ID],
        isSimulated: true
      });
    expect(teamOk.status).toBe(201);
    expect((await request(h.app).get(`/api/v1/teams/${teamOk.body.id}?includeSimulated=true`).set('Cookie', coord.cookie)).status).toBe(200);

    // Consumable inventory creation + RESTOCK / DISPATCH negative prevention + Idempotency replay
    const invCreate = await request(h.app)
      .post('/api/v1/inventory/items')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[4].id,
        itemName: 'Bottled Water 20L Cans',
        unit: 'CANS',
        initialQuantityOnHand: 10,
        isSimulated: false
      });
    expect(invCreate.status).toBe(201);
    const invId = invCreate.body.id as string;

    const restockKey = crypto.randomUUID();
    const restockBody = {
      movementType: 'RESTOCK',
      inventoryItemId: invId,
      onHandDelta: 15,
      reservedDelta: 0,
      notes: 'TN warehouse truck arrival'
    };
    const mv1 = await request(h.app)
      .post('/api/v1/inventory/movements')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .set('Idempotency-Key', restockKey)
      .send(restockBody);
    expect(mv1.status).toBe(201);
    expect(mv1.body.quantityOnHand).toBe(25);

    // Replay same Idempotency-Key + body returns 201 with X-Idempotency-Replay: true and DOES NOT double-restock
    const mvReplay = await request(h.app)
      .post('/api/v1/inventory/movements')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .set('Idempotency-Key', restockKey)
      .send(restockBody);
    expect(mvReplay.status).toBe(201);
    expect(mvReplay.headers['x-idempotency-replay']).toBe('true');
    expect(mvReplay.body.quantityOnHand).toBe(25);

    // Negative inventory prevented (dispatch 999 -> 422 INSUFFICIENT_INVENTORY)
    const fakeAsn = await request(h.app)
      .patch(`/api/v1/resources/${boatId}`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({ currentStatus: 'AVAILABLE', version: 2 });
    expect(fakeAsn.status).toBe(200);

    const asn = await request(h.app)
      .post('/api/v1/assignments')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        incidentId: h.INC_REAL_ID,
        resourceId: boatId,
        instructions: 'Deliver water cans and evacuate medical household',
        memberUserIds: [RESPONDER_1_ID],
        isSimulated: false
      });
    expect(asn.status).toBe(201);

    const overDispatch = await request(h.app)
      .post('/api/v1/inventory/movements')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        movementType: 'DISPATCH',
        inventoryItemId: invId,
        assignmentId: asn.body.id,
        onHandDelta: -100,
        reservedDelta: 0
      });
    expect(overDispatch.status).toBe(422);
    expect(overDispatch.body.error.code).toBe('INSUFFICIENT_INVENTORY');
  });

  it('prevents double assignment, isolates responders from simulated data, preserves offline stale 409 notes (RDM-03), and revokes PII on completion', async () => {
    const coord = h.issueSession({ userId: COORD_USER_ID, role: 'COORDINATOR' });
    const resp1 = h.issueSession({ userId: RESPONDER_1_ID, role: 'FIELD_RESPONDER' });
    const _resp2 = h.issueSession({ userId: RESPONDER_2_ID, role: 'FIELD_RESPONDER' });
    const verifiedVol = h.issueSession({
      userId: VERIFIED_VOL_ID,
      role: 'VOLUNTEER',
      volunteerVerificationStatus: 'VERIFIED'
    });
    const pendingVol = h.issueSession({
      userId: PENDING_VOL_ID,
      role: 'VOLUNTEER',
      volunteerVerificationStatus: 'PENDING_VERIFICATION'
    });

    const boat1 = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[0].id,
        name: 'Rescue Boat 1',
        resourceType: 'BOAT',
        isSimulated: false
      });
    const boat2 = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[0].id,
        name: 'Rescue Boat 2',
        resourceType: 'BOAT',
        isSimulated: false
      });
    const simBoat = await request(h.app)
      .post('/api/v1/resources')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        regionId: TN_REGION_ID,
        categoryId: PHASE7_RESOURCE_CATEGORIES[0].id,
        name: '[SIMULATED] Drill Boat',
        resourceType: 'BOAT',
        isSimulated: true
      });

    // Dispatch simulated assignment -> responder NEVER sees simulated assignment
    const simAsn = await request(h.app)
      .post('/api/v1/assignments')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        incidentId: h.INC_SIM_ID,
        resourceId: simBoat.body.id,
        instructions: '[SIMULATED] Execute evacuation drill',
        memberUserIds: [RESPONDER_1_ID],
        isSimulated: true
      });
    expect(simAsn.status).toBe(201);
    expect((await request(h.app).get('/api/v1/assignments?includeSimulated=true').set('Cookie', resp1.cookie)).status).toBe(403);
    expect((await request(h.app).get(`/api/v1/assignments/${simAsn.body.id}`).set('Cookie', resp1.cookie)).status).toBe(404);

    // Pending volunteer denied assignment list (403 VOLUNTEER_NOT_VERIFIED)
    expect((await request(h.app).get('/api/v1/assignments').set('Cookie', pendingVol.cookie)).status).toBe(403);

    // Dispatch real assignment to RESPONDER_1 + boat1
    const realAsn1 = await request(h.app)
      .post('/api/v1/assignments')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        incidentId: h.INC_REAL_ID,
        resourceId: boat1.body.id,
        instructions: 'Evacuate 2 households on Adyar Main Rd',
        memberUserIds: [RESPONDER_1_ID],
        isSimulated: false
      });
    expect(realAsn1.status).toBe(201);
    const asn1Id = realAsn1.body.id as string;

    // Concurrent second dispatch using SAME boat1 fails 409 ASSIGNMENT_CONFLICT (zero double assignment)
    const doubleAssign = await request(h.app)
      .post('/api/v1/assignments')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        incidentId: h.INC_REAL_ID,
        resourceId: boat1.body.id,
        instructions: 'Second parallel dispatch on already busy boat',
        memberUserIds: [RESPONDER_2_ID],
        isSimulated: false
      });
    expect(doubleAssign.status).toBe(409);
    expect(doubleAssign.body.error.code).toBe('ASSIGNMENT_CONFLICT');

    // Responder 1 accepts and starts IN_PROGRESS
    const acc = await request(h.app)
      .post(`/api/v1/assignments/${asn1Id}/accept`)
      .set('Cookie', resp1.cookie)
      .set('X-CSRF-Token', resp1.csrf)
      .send({ version: 1 });
    expect(acc.status).toBe(200);
    expect(acc.body.status).toBe('ACCEPTED');

    // Meanwhile Coordinator reassigns asn1 -> asn2 (boat2 + VERIFIED_VOL_ID) while Responder 1 is offline!
    const reassigned = await request(h.app)
      .post(`/api/v1/assignments/${asn1Id}/reassign`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({
        version: 2,
        newResourceId: boat2.body.id,
        newMemberUserIds: [VERIFIED_VOL_ID],
        reason: 'Boat 1 engine stalled; swapping to Boat 2 crew'
      });
    expect(reassigned.status).toBe(200);
    const asn2Id = reassigned.body.id as string;
    expect(asn2Id).not.toBe(asn1Id);

    // Offline Responder 1 comes online and syncs stale field update on asn1 -> MUST return 409 OFFLINE_ASSIGNMENT_STALE_CONFLICT + preserve note + instruct cache purge (RDM-03)
    const staleUpdate = await request(h.app)
      .post(`/api/v1/assignments/${asn1Id}/field-updates`)
      .set('Cookie', resp1.cookie)
      .set('X-CSRF-Token', resp1.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        clientUpdateId: '', // overwritten right below
        reportedStatus: 'IN_PROGRESS',
        progressNote: 'Cleared fallen tree and reached eastern block offline',
        clientRecordedAt: new Date().toISOString()
      });
    // Wait: clientUpdateId must match Idempotency-Key -> test matching UUID cleanly:
    expect(staleUpdate.status).toBe(422);

    const staleClientId = crypto.randomUUID();
    const staleConflict = await request(h.app)
      .post(`/api/v1/assignments/${asn1Id}/field-updates`)
      .set('Cookie', resp1.cookie)
      .set('X-CSRF-Token', resp1.csrf)
      .set('Idempotency-Key', staleClientId)
      .send({
        clientUpdateId: staleClientId,
        reportedStatus: 'IN_PROGRESS',
        progressNote: 'Cleared fallen tree and reached eastern block offline',
        clientRecordedAt: new Date().toISOString()
      });
    expect(staleConflict.status).toBe(409);
    expect(staleConflict.body.error.code).toBe('OFFLINE_ASSIGNMENT_STALE_CONFLICT');
    expect(staleConflict.body.error.conflictDetails).toMatchObject({
      serverCurrentStatus: 'REASSIGNED',
      syncConflictStatus: 'PRESERVED_FOR_REVIEW',
      localCacheAction: 'PURGE_TASK_CACHE'
    });
    const preservedId = staleConflict.body.error.conflictDetails.preservedFieldUpdateId as string;

    // Responder 1's active task PII access on asn1 is revoked immediately (403)
    expect((await request(h.app).get(`/api/v1/assignments/${asn1Id}`).set('Cookie', resp1.cookie)).status).toBe(403);

    // Coordinator resolves the preserved conflict note cleanly
    const resolvedNote = await request(h.app)
      .post(`/api/v1/assignments/${asn1Id}/conflict-notes/${preservedId}/resolve`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrf)
      .send({});
    expect(resolvedNote.status).toBe(200);
    expect(resolvedNote.body.syncConflictStatus).toBe('REVIEW_RESOLVED');

    // Verified volunteer accepts & starts replacement asn2
    const acc2 = await request(h.app)
      .post(`/api/v1/assignments/${asn2Id}/accept`)
      .set('Cookie', verifiedVol.cookie)
      .set('X-CSRF-Token', verifiedVol.csrf)
      .send({ version: 1 });
    expect(acc2.status).toBe(200);
    const inProg2 = await request(h.app)
      .patch(`/api/v1/assignments/${asn2Id}/status`)
      .set('Cookie', verifiedVol.cookie)
      .set('X-CSRF-Token', verifiedVol.csrf)
      .send({ status: 'IN_PROGRESS', version: 2 });
    expect(inProg2.status).toBe(200);

    // Complete missing one household -> 422 validation error (Add #4)
    const missingOutcome = await request(h.app)
      .post(`/api/v1/assignments/${asn2Id}/complete`)
      .set('Cookie', verifiedVol.cookie)
      .set('X-CSRF-Token', verifiedVol.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        version: 3,
        summary: 'Completed partial assist without second household',
        householdOutcomes: [{ distressRequestId: h.REQ_REAL_1, outcomeStatus: 'ASSISTED' }]
      });
    expect(missingOutcome.status).toBe(422);

    // Complete with BOTH active households -> 200 COMPLETED, boat2 back to AVAILABLE, verifiedVol PII access revoked
    const completeOk = await request(h.app)
      .post(`/api/v1/assignments/${asn2Id}/complete`)
      .set('Cookie', verifiedVol.cookie)
      .set('X-CSRF-Token', verifiedVol.csrf)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        version: 3,
        summary: 'All 2 households evacuated safely to Adyar shelter.',
        householdOutcomes: [
          { distressRequestId: h.REQ_REAL_1, outcomeStatus: 'ASSISTED', outcomeNotes: 'Evacuated by boat' },
          { distressRequestId: h.REQ_REAL_2, outcomeStatus: 'PARTIAL', outcomeNotes: 'Delivered medical kit' }
        ]
      });
    expect(completeOk.status).toBe(200);
    expect(completeOk.body.status).toBe('COMPLETED');
    expect(h.resourcesMap.get(boat2.body.id)?.currentStatus).toBe('AVAILABLE');
    expect((await request(h.app).get(`/api/v1/assignments/${asn2Id}`).set('Cookie', verifiedVol.cookie)).status).toBe(403);
  });

  it('compiles Phase 7 Kysely PostgreSQL SQL cleanly via DummyDriver', async () => {
    const db = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (k) => new PostgresIntrospector(k),
        createQueryCompiler: () => new PostgresQueryCompiler()
      }
    });
    const resRepo = createKyselyResourcesRepo(db);
    const asnRepo = createKyselyAssignmentsRepo(db);
    const incRepo = createKyselyIncidentsRepo(db);

    expect(typeof resRepo.recordInventoryMovement).toBe('function');
    expect(typeof asnRepo.submitFieldUpdate).toBe('function');
    expect(typeof asnRepo.listEligibleDispatchStaff).toBe('function');
    expect(typeof incRepo.overridePriority).toBe('function');

    const resList = await resRepo.listResources({
      regionIds: [TN_REGION_ID],
      includeSimulated: false,
      limit: 10
    });
    expect(resList.items).toEqual([]);
    const staffList = await asnRepo.listEligibleDispatchStaff({ regionIds: [TN_REGION_ID] });
    expect(staffList).toEqual([]);
    const asnList = await asnRepo.listActiveAssignmentsForResponder({
      userId: RESPONDER_1_ID,
      limit: 10
    });
    expect(asnList.items).toEqual([]);
  });
});
