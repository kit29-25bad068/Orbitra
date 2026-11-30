import crypto from 'node:crypto';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import {
  computeSuggestedDistressPriority,
  DEFAULT_ROLE_PERMISSIONS,
  IncidentMutationAckSchema,
  type CoordinatorDistressDetail,
  type DistressAppendResponse,
  type DistressRequestStatus,
  type DistressTrackAppendHistoryItem,
  type DistressTrackRedactedResponse,
  type DistressUrgencyLevel,
  type DuplicateSuggestionItem,
  type IncidentSummary,
  type PrimaryRole,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import type { Phase2Database } from '../src/db/types.js';
import {
  AdaptiveDualKeyRateLimiter,
  computeClosureTokenExpiry,
  computeInitialTokenExpiry,
  computeReissueTokenExpiry,
  computeUnclosedTokenRefreshExpiry,
  createKyselyDistressRepo,
  createKyselyIncidentsRepo,
  deriveSessionCsrfToken,
  hashGuestTrackingSecret,
  sha256Hex,
  SseEventBus,
  verifyGuestTrackingSecret,
  type AuditOutboxRepository,
  type DistressRepository,
  type IdempotencyRepository,
  type IncidentsRepository,
  type PersistedAuditOutboxRecord,
  type SessionRepository,
  type StoredIdempotencyRecord
} from '../src/index.js';
import { AppError } from '../src/lib/errors.js';
import { createLogger } from '../src/lib/logger.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222201';
const KL_REGION_ID = '11111111-1111-4111-8111-111111111201';
const SESSION_SECRET = 'test_phase6_session_secret_more_than_32_characters_long';
const GUEST_HMAC_KEY = 'test_phase6_guest_hmac_key_more_than_32_characters_long';

function makeSealKeyB64u(fillByte = 0x42): string {
  return Buffer.alloc(32, fillByte).toString('base64url');
}

interface StoredDistressRow {
  id: string;
  referenceCode: string;
  clientSubmissionId: string;
  regionId: string;
  districtId: string;
  localityId: string | null;
  isSimulated: boolean;
  categoryCode: CoordinatorDistressDetail['categoryCode'];
  status: DistressRequestStatus;
  affectedCount: number;
  effectiveAffectedCount: number;
  waterDepthCm: number | null;
  effectiveWaterDepthCm: number | null;
  urgencyLevel: DistressUrgencyLevel;
  effectiveUrgencyLevel: DistressUrgencyLevel;
  appendCount: number;
  addressText: string | null;
  landmarkText: string | null;
  location: { lat: number; lng: number; accuracyMeters?: number } | null;
  contactPhone: string | null;
  contactName: string | null;
  notes: string | null;
  suggestedPriorityScore: number;
  closedAt: Date | null;
  retentionAnchorAt: Date | null;
  anonymizedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredTokenRow {
  id: string;
  distressRequestId: string;
  isSimulated: boolean;
  tokenHash: string;
  replacesTokenId: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  failedAttempts: number;
  lockedUntil: Date | null;
  createdAt: Date;
}

interface FakeUserSpec {
  userId: string;
  fullName: string;
  role: PrimaryRole;
  regionIds: string[];
  volunteerVerificationStatus: VolunteerVerificationStatus | null;
  permissions?: string[];
}

function createPhase6Harness(opts?: { maxPerDevice?: number; maxPerSubnet?: number }) {
  const sessions = new Map<string, { spec: FakeUserSpec; csrfHash: string }>();
  const idempotency = new Map<string, StoredIdempotencyRecord>();
  const auditEvents: PersistedAuditOutboxRecord[] = [];
  const distressMap = new Map<string, StoredDistressRow>();
  const tokens: StoredTokenRow[] = [];
  const updates: Array<{ distressRequestId: string; clientUpdateId: string; item: DistressTrackAppendHistoryItem }> = [];
  const incidentsMap = new Map<string, IncidentSummary & { districtId: string }>();
  const links: Array<{ incidentId: string; distressRequestId: string; regionId: string; isSimulated: boolean; linkStatus: 'ACTIVE' | 'UNLINKED' }> = [];
  const eventBus = new SseEventBus();
  const logStream = new PassThrough();
  let capturedLogs = '';
  logStream.on('data', (c) => {
    capturedLogs += c.toString('utf8');
  });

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
    async markOutboxFailed() {}
  };

  const idempotencyRepo: IdempotencyRepository = {
    async claimOrGet(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      const existing = idempotency.get(k);
      if (existing) return { claimed: false, existing };
      idempotency.set(k, {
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
      const rec = idempotency.get(k)!;
      rec.status = 'COMPLETED';
      rec.responseStatus = input.responseStatus;
      rec.responseBodyJson = input.responseBodyJson;
      rec.sealedResponseCiphertext = null;
    },
    async completeSealed(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      const rec = idempotency.get(k)!;
      rec.status = 'COMPLETED';
      rec.responseStatus = input.responseStatus;
      rec.responseBodyJson = null;
      rec.sealedResponseCiphertext = input.sealedResponseCiphertext;
    },
    async abortInProgress(input) {
      const k = `${input.idempotencyKey}|${input.endpointKey}|${input.actorScope}`;
      const rec = idempotency.get(k);
      if (rec?.status === 'IN_PROGRESS') idempotency.delete(k);
    }
  };

  const sessionRepo: SessionRepository = {
    async findActiveSessionByTokenHash(tokenHash) {
      const entry = sessions.get(tokenHash);
      if (!entry) return null;
      return {
        sessionId: 'sess-' + entry.spec.userId.slice(0, 8),
        userId: entry.spec.userId,
        fullName: entry.spec.fullName,
        role: entry.spec.role,
        accountStatus: 'ACTIVE',
        volunteerVerificationStatus: entry.spec.volunteerVerificationStatus,
        permissions: entry.spec.permissions ?? [...DEFAULT_ROLE_PERMISSIONS[entry.spec.role]],
        regionIds: entry.spec.regionIds,
        csrfTokenHash: entry.csrfHash,
        idleExpiresAt: new Date(Date.now() + 3600_000),
        expiresAt: new Date(Date.now() + 7200_000)
      };
    },
    async touchSessionIdleExpiry() {}
  };

  const distressRepo: DistressRepository = {
    async verifyGeographyHierarchy({ regionId, districtId }) {
      if (regionId === TN_REGION_ID && districtId === TN_DISTRICT_ID) return { regionCode: 'TN' };
      if (regionId === KL_REGION_ID) return { regionCode: 'KL' };
      return null;
    },
    async findUnsealedSummaryBySubmissionId(clientSubmissionId) {
      const found = Array.from(distressMap.values()).find((d) => d.clientSubmissionId === clientSubmissionId);
      return found ? { requestId: found.id, referenceCode: found.referenceCode, status: found.status } : null;
    },
    async createDistressRequest(input) {
      if (Array.from(distressMap.values()).some((d) => d.clientSubmissionId === input.clientSubmissionId)) {
        throw AppError.conflict('Duplicate submission after TTL.', 'DUPLICATE_SUBMISSION_EXPIRED');
      }
      const id = crypto.randomUUID();
      const now = new Date();
      distressMap.set(id, {
        id,
        referenceCode: input.referenceCode,
        clientSubmissionId: input.clientSubmissionId,
        regionId: input.regionId,
        districtId: input.districtId,
        localityId: input.localityId,
        isSimulated: input.isSimulated,
        categoryCode: input.categoryCode,
        status: 'RECEIVED',
        affectedCount: input.affectedCount,
        effectiveAffectedCount: input.affectedCount,
        waterDepthCm: input.waterDepthCm,
        effectiveWaterDepthCm: input.waterDepthCm,
        urgencyLevel: input.urgencyLevel,
        effectiveUrgencyLevel: input.urgencyLevel,
        appendCount: 0,
        addressText: input.addressText,
        landmarkText: input.landmarkText,
        location: input.location,
        contactPhone: input.contactPhone,
        contactName: input.contactName,
        notes: input.notes,
        suggestedPriorityScore: input.suggestedPriorityScore,
        closedAt: null,
        retentionAnchorAt: null,
        anonymizedAt: null,
        createdAt: now,
        updatedAt: now
      });
      const tokId = crypto.randomUUID();
      tokens.push({
        id: tokId,
        distressRequestId: id,
        isSimulated: input.isSimulated,
        tokenHash: input.tokenHash,
        replacesTokenId: null,
        expiresAt: input.expiresAt,
        revokedAt: null,
        failedAttempts: 0,
        lockedUntil: null,
        createdAt: now
      });
      await auditRepo.insertOutbox({
        aggregateType: 'distress_request',
        aggregateId: id,
        actorType: input.actorUserId ? 'STAFF_USER' : 'CITIZEN_PUBLIC',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole ?? 'CITIZEN',
        regionId: input.regionId,
        actionCode: input.isSimulated ? 'DISTRESS_SIMULATED_CREATED' : 'DISTRESS_REQUEST_SUBMITTED',
        isSimulated: input.isSimulated,
        metadata: { referenceCode: input.referenceCode, tokenId: tokId },
        correlationId: input.correlationId
      });
      return {
        requestId: id,
        referenceCode: input.referenceCode,
        status: 'RECEIVED',
        isSimulated: input.isSimulated,
        serverReceivedAt: now.toISOString(),
        expiresAt: input.expiresAt.toISOString()
      };
    },
    async authenticateGuestTokenWithLockout({
      referenceCode,
      trackingSecret,
      hmacKey,
      expectedRequestId,
      correlationId,
      now = new Date()
    }) {
      const dummyHash = hashGuestTrackingSecret('orbitra-dummy-timing-parity', hmacKey);
      const dr = Array.from(distressMap.values()).find(
        (d) => d.referenceCode === referenceCode.trim().toUpperCase()
      );
      const activeTok = dr
        ? tokens.find((t) => t.distressRequestId === dr.id && t.revokedAt === null)
        : undefined;
      const matched = verifyGuestTrackingSecret(trackingSecret, activeTok?.tokenHash ?? dummyHash, hmacKey);
      if (activeTok?.lockedUntil && activeTok.lockedUntil.getTime() > now.getTime()) {
        throw AppError.tooManyRequests('Tracking credentials temporarily locked.');
      }
      const reqMatch = !expectedRequestId || dr?.id === expectedRequestId;
      const unexpired = activeTok ? activeTok.expiresAt.getTime() > now.getTime() : false;
      if (!dr || !activeTok || !matched || !reqMatch || !unexpired) {
        if (dr && activeTok && !matched && reqMatch) {
          activeTok.failedAttempts += 1;
          if (activeTok.failedAttempts >= 5) {
            activeTok.lockedUntil = new Date(now.getTime() + 60_000);
            await auditRepo.insertOutbox({
              aggregateType: 'request_access_token',
              aggregateId: activeTok.id,
              actorType: 'GUEST_TOKEN',
              actorTokenId: activeTok.id,
              actorRole: 'CITIZEN',
              regionId: dr.regionId,
              actionCode: 'GUEST_TOKEN_LOCKED',
              isSimulated: dr.isSimulated,
              metadata: { distressRequestId: dr.id, tokenId: activeTok.id },
              correlationId
            });
            throw AppError.tooManyRequests('Tracking credentials temporarily locked.');
          }
        }
        throw AppError.unauthorized('Invalid tracking credentials.');
      }
      activeTok.failedAttempts = 0;
      activeTok.lockedUntil = null;
      return {
        tokenId: activeTok.id,
        distressRequestId: dr.id,
        referenceCode: dr.referenceCode,
        regionId: dr.regionId,
        isSimulated: dr.isSimulated,
        expiresAt: activeTok.expiresAt
      };
    },
    async getRedactedTrackView(requestId): Promise<DistressTrackRedactedResponse | null> {
      const dr = distressMap.get(requestId);
      if (!dr) return null;
      const activeLink = links.find((l) => l.distressRequestId === dr.id && l.linkStatus === 'ACTIVE');
      const inc = activeLink ? incidentsMap.get(activeLink.incidentId) : undefined;
      return {
        requestId: dr.id,
        referenceCode: dr.referenceCode,
        status: dr.status,
        isSimulated: dr.isSimulated,
        categoryCode: dr.categoryCode,
        effectiveUrgencyLevel: dr.effectiveUrgencyLevel,
        effectiveAffectedCount: dr.effectiveAffectedCount,
        effectiveWaterDepthCm: dr.effectiveWaterDepthCm,
        regionName: 'Tamil Nadu (Demo)',
        districtName: 'Chennai (Demo)',
        locationSummary: dr.anonymizedAt ? 'Chennai (Anonymized)' : 'Chennai (Demo)',
        assignmentStatusSummary:
          inc?.status === 'RESOLVED' || inc?.status === 'CLOSED'
            ? 'COMPLETED'
            : inc?.status === 'IN_PROGRESS'
              ? 'IN_PROGRESS'
              : inc
                ? 'ASSIGNED'
                : 'UNASSIGNED',
        appendHistory: updates
          .filter((u) => u.distressRequestId === dr.id)
          .map((u) => u.item)
          .sort((a, b) => a.sequenceNo - b.sequenceNo),
        createdAt: dr.createdAt.toISOString(),
        updatedAt: dr.updatedAt.toISOString()
      };
    },
    async appendDistressUpdate(input): Promise<DistressAppendResponse> {
      const dr = distressMap.get(input.requestId);
      if (!dr) throw AppError.notFound('Not found');
      if (input.expectedRegionId && dr.regionId !== input.expectedRegionId) {
        throw AppError.forbidden('Region mismatch', 'FORBIDDEN_REGION');
      }
      if (dr.status === 'CLOSED' || dr.status === 'DUPLICATE_CLOSED') {
        throw AppError.conflict('Closed request cannot be appended.', 'DISTRESS_REQUEST_CLOSED');
      }
      if (dr.anonymizedAt !== null) {
        throw AppError.conflict('Anonymized request cannot be appended.', 'DISTRESS_REQUEST_ANONYMIZED');
      }
      if (updates.some((u) => u.clientUpdateId === input.body.clientUpdateId)) {
        throw AppError.conflict('Expired duplicate update', 'DUPLICATE_SUBMISSION_EXPIRED');
      }
      const delta = input.body.affectedCountDelta ?? 0;
      const nextCount = dr.effectiveAffectedCount + delta;
      if (nextCount < 1 || nextCount > 5000) {
        throw AppError.unprocessable('Effective affectedCount must remain >= 1.');
      }
      dr.effectiveAffectedCount = nextCount;
      if (input.body.updatedWaterDepthCm !== undefined) {
        dr.effectiveWaterDepthCm = input.body.updatedWaterDepthCm;
      }
      if (input.body.updatedUrgency !== undefined) {
        dr.effectiveUrgencyLevel = input.body.updatedUrgency;
      }
      dr.appendCount += 1;
      const now = new Date();
      dr.updatedAt = now;
      const updateId = crypto.randomUUID();
      updates.push({
        distressRequestId: dr.id,
        clientUpdateId: input.body.clientUpdateId,
        item: {
          sequenceNo: dr.appendCount,
          actorType: input.actorMode === 'GUEST' ? 'GUEST_TOKEN' : 'COORDINATOR',
          updateNote: input.body.updateNote,
          affectedCountDelta: delta,
          resultingEffectiveCount: nextCount,
          createdAt: now.toISOString()
        }
      });
      await auditRepo.insertOutbox({
        aggregateType: 'distress_request',
        aggregateId: dr.id,
        actorType: input.actorMode === 'GUEST' ? 'GUEST_TOKEN' : 'STAFF_USER',
        actorUserId: input.actorUserId,
        actorTokenId: input.actorTokenId,
        actorRole: input.actorRole ?? 'CITIZEN',
        regionId: dr.regionId,
        actionCode: 'DISTRESS_REQUEST_APPENDED',
        isSimulated: dr.isSimulated,
        metadata: { sequenceNo: dr.appendCount, isSimulated: dr.isSimulated },
        correlationId: input.correlationId
      });
      return {
        updateId,
        distressRequestId: dr.id,
        sequenceNo: dr.appendCount,
        effectiveAffectedCount: dr.effectiveAffectedCount,
        effectiveWaterDepthCm: dr.effectiveWaterDepthCm,
        effectiveUrgencyLevel: dr.effectiveUrgencyLevel,
        createdAt: now.toISOString()
      };
    },
    async getDistressScopeMeta(requestId) {
      const dr = distressMap.get(requestId);
      return dr ? { id: dr.id, regionId: dr.regionId, isSimulated: dr.isSimulated } : null;
    },
    async listCoordinatorDistressRequests({ regionIds, includeSimulated, limit }) {
      const items = Array.from(distressMap.values())
        .filter((d) => regionIds.includes(d.regionId) && (includeSimulated || !d.isSimulated))
        .slice(0, limit)
        .map((d): CoordinatorDistressDetail => ({
          id: d.id,
          referenceCode: d.referenceCode,
          regionId: d.regionId,
          districtId: d.districtId,
          localityId: d.localityId,
          isSimulated: d.isSimulated,
          categoryCode: d.categoryCode,
          status: d.status,
          affectedCount: d.affectedCount,
          effectiveAffectedCount: d.effectiveAffectedCount,
          waterDepthCm: d.waterDepthCm,
          effectiveWaterDepthCm: d.effectiveWaterDepthCm,
          urgencyLevel: d.urgencyLevel,
          effectiveUrgencyLevel: d.effectiveUrgencyLevel,
          addressText: d.addressText,
          landmarkText: d.landmarkText,
          location: d.location,
          contactPhone: d.contactPhone,
          contactName: d.contactName,
          notes: d.notes,
          suggestedPriorityScore: d.suggestedPriorityScore,
          retentionAnchorAt: d.retentionAnchorAt ? d.retentionAnchorAt.toISOString() : null,
          anonymizedAt: d.anonymizedAt ? d.anonymizedAt.toISOString() : null,
          createdAt: d.createdAt.toISOString()
        }));
      return { items, nextCursor: null, hasMore: false };
    },
    async getCoordinatorDistressDetail({ requestId, includeSimulated }) {
      const d = distressMap.get(requestId);
      if (!d || (d.isSimulated && !includeSimulated)) return null;
      return {
        id: d.id,
        referenceCode: d.referenceCode,
        regionId: d.regionId,
        districtId: d.districtId,
        localityId: d.localityId,
        isSimulated: d.isSimulated,
        categoryCode: d.categoryCode,
        status: d.status,
        affectedCount: d.affectedCount,
        effectiveAffectedCount: d.effectiveAffectedCount,
        waterDepthCm: d.waterDepthCm,
        effectiveWaterDepthCm: d.effectiveWaterDepthCm,
        urgencyLevel: d.urgencyLevel,
        effectiveUrgencyLevel: d.effectiveUrgencyLevel,
        addressText: d.addressText,
        landmarkText: d.landmarkText,
        location: d.location,
        contactPhone: d.contactPhone,
        contactName: d.contactName,
        notes: d.notes,
        suggestedPriorityScore: d.suggestedPriorityScore,
        retentionAnchorAt: d.retentionAnchorAt ? d.retentionAnchorAt.toISOString() : null,
        anonymizedAt: d.anonymizedAt ? d.anonymizedAt.toISOString() : null,
        createdAt: d.createdAt.toISOString()
      };
    },
    async revokeOrReissueGuestToken({ requestId, reissue, reason, actorUserId, actorRole, newTokenHash, correlationId, now = new Date() }) {
      const dr = distressMap.get(requestId);
      if (!dr) return null;
      const active = tokens.find((t) => t.distressRequestId === dr.id && t.revokedAt === null);
      const isLinked = links.some((l) => l.distressRequestId === dr.id && l.linkStatus === 'ACTIVE');
      let newExp: Date | null = null;
      if (reissue && newTokenHash) {
        newExp = computeReissueTokenExpiry({
          requestCreatedAt: dr.createdAt,
          closedAt: dr.closedAt,
          previousExpiresAt: active?.expiresAt ?? null,
          isLinkedToActiveIncident: isLinked,
          now
        });
      }
      if (active) active.revokedAt = now;
      if (reissue && newTokenHash && newExp) {
        tokens.push({
          id: crypto.randomUUID(),
          distressRequestId: dr.id,
          isSimulated: dr.isSimulated,
          tokenHash: newTokenHash,
          replacesTokenId: active?.id ?? null,
          expiresAt: newExp,
          revokedAt: null,
          failedAttempts: 0,
          lockedUntil: null,
          createdAt: now
        });
      }
      await auditRepo.insertOutbox({
        aggregateType: 'request_access_token',
        aggregateId: dr.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: dr.regionId,
        actionCode: 'GUEST_TOKEN_REVOKED_REISSUED',
        isSimulated: dr.isSimulated,
        metadata: { oldTokenId: active?.id ?? null, reissue, reason: reason ?? null },
        correlationId
      });
      return {
        revoked: Boolean(active),
        reissued: reissue,
        expiresAt: newExp ? newExp.toISOString() : null,
        regionId: dr.regionId,
        isSimulated: dr.isSimulated
      };
    },
    async anonymizeEligibleDistressRequests({ piiRetentionDays = 90, unlinkedAbandonedDays = 180, correlationId, now = new Date() }) {
      let abandonedClosedCount = 0;
      let anonymizedRequestCount = 0;
      const abCut = now.getTime() - unlinkedAbandonedDays * 86400_000;
      for (const dr of distressMap.values()) {
        const hasActiveLink = links.some((l) => l.distressRequestId === dr.id && l.linkStatus === 'ACTIVE');
        if (!hasActiveLink && !['CLOSED', 'DUPLICATE_CLOSED', 'COMPLETED'].includes(dr.status) && dr.updatedAt.getTime() <= abCut) {
          dr.status = 'CLOSED';
          dr.closedAt = now;
          dr.retentionAnchorAt = now;
          abandonedClosedCount += 1;
        }
      }
      const retCut = now.getTime() - piiRetentionDays * 86400_000;
      for (const dr of distressMap.values()) {
        if (dr.anonymizedAt === null && dr.retentionAnchorAt && dr.retentionAnchorAt.getTime() <= retCut) {
          dr.addressText = null;
          dr.landmarkText = null;
          dr.location = null;
          dr.contactPhone = null;
          dr.contactName = null;
          dr.notes = null;
          dr.anonymizedAt = now;
          for (const u of updates) {
            if (u.distressRequestId === dr.id) u.item.updateNote = null;
          }
          for (const t of tokens) {
            if (t.distressRequestId === dr.id && t.revokedAt === null) t.revokedAt = now;
          }
          anonymizedRequestCount += 1;
          await auditRepo.insertOutbox({
            aggregateType: 'distress_request',
            aggregateId: dr.id,
            actorType: 'SYSTEM_WORKER',
            actorRole: 'SYSTEM_WORKER',
            regionId: dr.regionId,
            actionCode: 'DISTRESS_PII_ANONYMIZED',
            isSimulated: dr.isSimulated,
            metadata: { piiRetentionDays },
            correlationId
          });
        }
      }
      return { abandonedClosedCount, anonymizedRequestCount };
    }
  };

  const incidentsRepo: IncidentsRepository = {
    async listIncidents({ regionIds, includeSimulated, limit }) {
      const items = Array.from(incidentsMap.values())
        .filter((i) => regionIds.includes(i.regionId) && (includeSimulated || !i.isSimulated))
        .slice(0, limit);
      return { items, nextCursor: null, hasMore: false };
    },
    async getIncidentScopeMeta(incidentId) {
      const i = incidentsMap.get(incidentId);
      return i ? { id: i.id, regionId: i.regionId, isSimulated: i.isSimulated } : null;
    },
    async getIncidentSummary({ incidentId, includeSimulated }) {
      const i = incidentsMap.get(incidentId);
      if (!i || (i.isSimulated && !includeSimulated)) return null;
      return i;
    },
    async createIncident({ regionId, districtId, title, hazardCategory, isSimulated, distressRequestIds, actorUserId, actorRole, correlationId }) {
      const reqs = distressRequestIds.map((id) => distressMap.get(id)).filter((r): r is StoredDistressRow => Boolean(r));
      if (reqs.length !== distressRequestIds.length) throw AppError.notFound('Missing distress request');
      for (const r of reqs) {
        if (r.regionId !== regionId) throw AppError.forbidden('Cross-region disallowed', 'FORBIDDEN_REGION');
        if (r.isSimulated !== isSimulated) throw AppError.conflict('Cannot mix real and simulated distress requests.');
        if (links.some((l) => l.distressRequestId === r.id && l.linkStatus === 'ACTIVE')) {
          throw AppError.conflict('Already linked', 'DISTRESS_ALREADY_LINKED');
        }
      }
      const incId = crypto.randomUUID();
      const score = Math.max(...reqs.map((r) => r.suggestedPriorityScore), 25);
      const created: IncidentSummary & { districtId: string } = {
        id: incId,
        incidentCode: 'INC-TN-' + incId.slice(0, 8).toUpperCase(),
        regionId,
        districtId,
        isSimulated,
        title,
        hazardCategory,
        status: 'OPEN',
        suggestedPriorityScore: score,
        effectivePriorityScore: score,
        priorityBand: score >= 80 ? 'P1_CRITICAL' : score >= 60 ? 'P2_HIGH' : 'P3_MEDIUM',
        resolvedAt: null,
        closedAt: null,
        version: 1,
        linkedRequestCount: reqs.length
      };
      incidentsMap.set(incId, created);
      for (const r of reqs) {
        links.push({ incidentId: incId, distressRequestId: r.id, regionId, isSimulated, linkStatus: 'ACTIVE' });
        if (r.status === 'RECEIVED') r.status = 'UNDER_REVIEW';
      }
      await auditRepo.insertOutbox({
        aggregateType: 'incident',
        aggregateId: incId,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId,
        actionCode: 'INCIDENT_CREATED',
        isSimulated,
        metadata: { isSimulated },
        correlationId
      });
      return created;
    },
    async patchIncidentStatus({ incidentId, targetStatus, expectedVersion, actorUserId, actorRole, correlationId, now = new Date() }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Not found');
      if (inc.version !== expectedVersion) throw AppError.conflict('Version conflict');
      const valid: Record<string, string[]> = {
        OPEN: ['VERIFIED', 'INVALID', 'DUPLICATE_CLOSED'],
        VERIFIED: ['IN_PROGRESS', 'RESOLVED', 'INVALID', 'DUPLICATE_CLOSED'],
        IN_PROGRESS: ['RESOLVED', 'CLOSED', 'DUPLICATE_CLOSED'],
        RESOLVED: ['CLOSED', 'IN_PROGRESS'],
        CLOSED: [],
        INVALID: [],
        DUPLICATE_CLOSED: []
      };
      if (!valid[inc.status]!.includes(targetStatus)) throw AppError.conflict('Invalid transition');
      const activeLinks = links.filter((l) => l.incidentId === inc.id && l.linkStatus === 'ACTIVE');
      if (targetStatus === 'DUPLICATE_CLOSED' && activeLinks.length > 0) {
        throw AppError.conflict('Unlink active households before DUPLICATE_CLOSED');
      }
      const isTerm = targetStatus === 'CLOSED' || targetStatus === 'INVALID' || targetStatus === 'DUPLICATE_CLOSED';
      inc.status = targetStatus;
      inc.version += 1;
      if (targetStatus === 'RESOLVED') inc.resolvedAt = now.toISOString();
      if (targetStatus === 'IN_PROGRESS') inc.resolvedAt = null;
      inc.closedAt = isTerm ? now.toISOString() : null;
      for (const l of activeLinks) {
        const dr = distressMap.get(l.distressRequestId)!;
        if (targetStatus === 'RESOLVED') {
          dr.status = 'COMPLETED';
          dr.retentionAnchorAt = null;
        } else if (isTerm) {
          dr.status = 'CLOSED';
          dr.closedAt = now;
          dr.retentionAnchorAt = now;
          for (const t of tokens) {
            if (t.distressRequestId === dr.id && t.revokedAt === null) {
              t.expiresAt = new Date(now.getTime() + 30 * 86400_000);
            }
          }
        }
      }
      await auditRepo.insertOutbox({
        aggregateType: 'incident',
        aggregateId: inc.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: inc.regionId,
        actionCode: 'INCIDENT_STATUS_CHANGED',
        isSimulated: inc.isSimulated,
        metadata: { toStatus: targetStatus, isSimulated: inc.isSimulated },
        correlationId
      });
      return inc;
    },
    async verifyIncident({ incidentId, verificationMethod, actorUserId, actorRole, correlationId }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Not found');
      if (['CLOSED', 'INVALID', 'DUPLICATE_CLOSED'].includes(inc.status)) throw AppError.conflict('Closed');
      if (inc.status === 'OPEN') {
        inc.status = 'VERIFIED';
        inc.version += 1;
      }
      await auditRepo.insertOutbox({
        aggregateType: 'incident',
        aggregateId: inc.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: inc.regionId,
        actionCode: 'INCIDENT_VERIFIED',
        isSimulated: inc.isSimulated,
        metadata: { verificationMethod },
        correlationId
      });
      return inc;
    },
    async getDuplicateSuggestions({ incidentId, includeSimulated }): Promise<DuplicateSuggestionItem[] | null> {
      const target = incidentsMap.get(incidentId);
      if (!target || (target.isSimulated && !includeSimulated)) return null;
      return Array.from(incidentsMap.values())
        .filter((o) => o.id !== target.id && o.regionId === target.regionId && o.isSimulated === target.isSimulated)
        .map((o) => ({
          relatedIncidentId: o.id,
          relationshipType: 'POTENTIAL_DUPLICATE',
          similarityScore: 0.85,
          suggestionStatus: 'PENDING',
          relatedIncidentCode: o.incidentCode,
          relatedIncidentTitle: o.title
        }));
    },
    async linkDistressRequest({ incidentId, distressRequestId }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Incident not found');
      const dr = distressMap.get(distressRequestId);
      if (!dr) throw AppError.notFound('Distress request not found');
      if (dr.regionId !== inc.regionId) throw AppError.forbidden('Region mismatch', 'FORBIDDEN_REGION');
      if (dr.isSimulated !== inc.isSimulated) throw AppError.conflict('Mode mismatch');
      if (links.some((l) => l.distressRequestId === dr.id && l.linkStatus === 'ACTIVE')) {
        throw AppError.conflict('Already linked', 'DISTRESS_ALREADY_LINKED');
      }
      const existingSame = links.find((l) => l.incidentId === inc.id && l.distressRequestId === dr.id);
      if (existingSame) {
        existingSame.linkStatus = 'ACTIVE';
        return { relinked: true, regionId: inc.regionId, isSimulated: inc.isSimulated };
      }
      links.push({ incidentId: inc.id, distressRequestId: dr.id, regionId: inc.regionId, isSimulated: inc.isSimulated, linkStatus: 'ACTIVE' });
      dr.retentionAnchorAt = null;
      return { relinked: false, regionId: inc.regionId, isSimulated: inc.isSimulated };
    },
    async unlinkDistressRequest({ incidentId, distressRequestId }) {
      const l = links.find((x) => x.incidentId === incidentId && x.distressRequestId === distressRequestId && x.linkStatus === 'ACTIVE');
      if (!l) return null;
      l.linkStatus = 'UNLINKED';
      return { unlinked: true, regionId: l.regionId, isSimulated: l.isSimulated };
    },
    async overridePriority({ incidentId, overrideScore, overrideBand }) {
      const inc = incidentsMap.get(incidentId);
      if (!inc) throw AppError.notFound('Incident not found');
      if (inc.status === 'CLOSED' || inc.status === 'INVALID' || inc.status === 'DUPLICATE_CLOSED') {
        throw AppError.conflict('Cannot override closed incident', 'INVALID_INCIDENT_TRANSITION');
      }
      inc.effectivePriorityScore = overrideScore;
      inc.priorityBand = overrideBand;
      inc.version += 1;
      return inc;
    }
  };

  const config = loadConfig({ NODE_ENV: 'test' });
  const logger = createLogger({ level: 'info', destination: logStream });
  const rateLimiter = new AdaptiveDualKeyRateLimiter({
    windowMs: 60_000,
    maxPerDevice: opts?.maxPerDevice ?? 10,
    maxPerSubnet: opts?.maxPerSubnet ?? 50
  });

  const app = createApp({
    config,
    logger,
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
      auditRepo,
      rateLimiter
    }
  });

  function issueSession(spec: FakeUserSpec) {
    const rawSid = crypto.randomBytes(32).toString('base64url');
    const csrfToken = deriveSessionCsrfToken(SESSION_SECRET, rawSid);
    sessions.set(sha256Hex(rawSid), { spec, csrfHash: sha256Hex(csrfToken) });
    return { cookie: `orb_sid=${rawSid}`, csrfToken };
  }

  return {
    app,
    idempotency,
    auditEvents,
    distressMap,
    tokens,
    updates,
    eventBus,
    distressRepo,
    issueSession,
    getLogs: () => capturedLogs
  };
}

describe('Phase 6 Distress Requests, Guest Tracking, Sealed Replay, Incidents & AUD-FIN-01', () => {
  let harness: ReturnType<typeof createPhase6Harness>;

  beforeEach(() => {
    harness = createPhase6Harness();
  });

  it('enforces public distress intake, AES-256-GCM sealed replay & fallback, isSimulated=true rejection (403), and CGNAT dual-key rate limiting', async () => {
    const subId = crypto.randomUUID();
    const sealKey = makeSealKeyB64u(0x21);
    const intakeBody = {
      clientSubmissionId: subId,
      regionId: TN_REGION_ID,
      districtId: TN_DISTRICT_ID,
      categoryCode: 'EVACUATION',
      affectedCount: 4,
      waterDepthCm: 95,
      hasMedicalNeed: true,
      urgencyLevel: 'CRITICAL',
      addressText: '42 Adyar Canal Road',
      contactPhone: '+919876543210',
      contactName: 'K. Meena'
    };

    // Public route MUST reject isSimulated=true with 403 SIMULATION_CREATION_DENIED
    const badSimId = crypto.randomUUID();
    const badPublicSim = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', badSimId)
      .send({ ...intakeBody, clientSubmissionId: badSimId, isSimulated: true });
    expect(badPublicSim.status).toBe(403);
    expect(badPublicSim.body.error.code).toBe('SIMULATION_CREATION_DENIED');

    // Initial public intake with X-Idempotency-Seal-Key
    const res1 = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .set('X-Idempotency-Seal-Key', sealKey)
      .set('X-Client-Device-Token', 'device-alpha')
      .send(intakeBody);
    expect(res1.status).toBe(201);
    expect(res1.headers['cache-control']).toBe('no-store');
    expect(res1.body.referenceCode).toMatch(/^ORB-TN-/);
    expect(res1.body.trackingSecret.length).toBeGreaterThanOrEqual(32);

    // Retry with SAME X-Idempotency-Seal-Key -> decrypted 201 + X-Idempotency-Replay: true
    const replayOk = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .set('X-Idempotency-Seal-Key', sealKey)
      .send(intakeBody);
    expect(replayOk.status).toBe(201);
    expect(replayOk.headers['x-idempotency-replay']).toBe('true');
    expect(replayOk.body.trackingSecret).toBe(res1.body.trackingSecret);

    // Retry WITHOUT X-Idempotency-Seal-Key -> 200 DistessCreateReplayUnsealedResponse (zero secret)
    const replayUnsealed = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .send(intakeBody);
    expect(replayUnsealed.status).toBe(200);
    expect(replayUnsealed.body.secretReplayUnavailable).toBe(true);
    expect(replayUnsealed.body.trackingSecret).toBeUndefined();

    // Retry with WRONG X-Idempotency-Seal-Key -> 422 SEAL_KEY_DECRYPTION_FAILED
    const replayWrongKey = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .set('X-Idempotency-Seal-Key', makeSealKeyB64u(0x99))
      .send(intakeBody);
    expect(replayWrongKey.status).toBe(422);
    expect(replayWrongKey.body.error.code).toBe('SEAL_KEY_DECRYPTION_FAILED');

    // Simulated AAD context-swap tampering on stored record -> 422 SEAL_ENVELOPE_INTEGRITY_FAILED
    const idemKey = `${subId}|POST:/api/v1/distress-requests|PUBLIC`;
    const stored = harness.idempotency.get(idemKey)!;
    const envObj = JSON.parse(stored.sealedResponseCiphertext!) as { aadBindingHash: string };
    envObj.aadBindingHash = '0'.repeat(64);
    stored.sealedResponseCiphertext = JSON.stringify(envObj);
    const replayTampered = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .set('X-Idempotency-Seal-Key', sealKey)
      .send(intakeBody);
    expect(replayTampered.status).toBe(422);
    expect(replayTampered.body.error.code).toBe('SEAL_ENVELOPE_INTEGRITY_FAILED');

    // Expire idempotency row -> retry yields 409 DUPLICATE_SUBMISSION_EXPIRED
    stored.expiresAt = new Date(Date.now() - 1000);
    const expiredRetry = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .set('X-Idempotency-Seal-Key', sealKey)
      .send(intakeBody);
    expect(expiredRetry.status).toBe(409);
    expect(expiredRetry.body.error.code).toBe('DUPLICATE_SUBMISSION_EXPIRED');

    // Adaptive dual-key rate limiter: small device cap blocks device-A without blocking device-B on same CGNAT subnet
    const rlHarness = createPhase6Harness({ maxPerDevice: 2, maxPerSubnet: 10 });
    for (let i = 0; i < 2; i += 1) {
      const id = crypto.randomUUID();
      const ok = await request(rlHarness.app)
        .post('/api/v1/distress-requests')
        .set('Idempotency-Key', id)
        .set('X-Client-Device-Token', 'cgnat-phone-A')
        .send({ ...intakeBody, clientSubmissionId: id });
      expect(ok.status).toBe(201);
    }
    const blockedId = crypto.randomUUID();
    const blockedDevA = await request(rlHarness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', blockedId)
      .set('X-Client-Device-Token', 'cgnat-phone-A')
      .send({ ...intakeBody, clientSubmissionId: blockedId });
    expect(blockedDevA.status).toBe(429);

    const devBId = crypto.randomUUID();
    const allowedDevB = await request(rlHarness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', devBId)
      .set('X-Client-Device-Token', 'cgnat-phone-B')
      .send({ ...intakeBody, clientSubmissionId: devBId });
    expect(allowedDevB.status).toBe(201);

    // Zero raw secrets or PII leaked into Pino logs
    expect(rlHarness.getLogs()).not.toContain('+919876543210');
    expect(rlHarness.getLogs()).not.toContain('42 Adyar Canal Road');
    expect(rlHarness.getLogs()).not.toContain(res1.body.trackingSecret);
  });

  it('enforces guest tracking, 5-fail lockout (429), Relative Append (OA-01 & monotonicity), revoke/reissue, and guest SSE (OA-04)', async () => {
    const subId = crypto.randomUUID();
    const createRes = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', subId)
      .send({
        clientSubmissionId: subId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        categoryCode: 'MEDICAL',
        affectedCount: 2,
        urgencyLevel: 'HIGH',
        addressText: '19 Anna Salai',
        contactPhone: '+919999988888',
        contactName: 'S. Mani'
      });
    expect(createRes.status).toBe(201);
    const { requestId, referenceCode, trackingSecret } = createRes.body as {
      requestId: string;
      referenceCode: string;
      trackingSecret: string;
    };

    // Redacted /track returns ZERO raw PII (phone, contactName, addressText)
    const trackOk = await request(harness.app)
      .post('/api/v1/distress-requests/track')
      .send({ referenceCode, trackingSecret });
    expect(trackOk.status).toBe(200);
    expect(trackOk.headers['cache-control']).toBe('no-store');
    expect(trackOk.body.contactPhone).toBeUndefined();
    expect(trackOk.body.contactName).toBeUndefined();
    expect(trackOk.body.addressText).toBeUndefined();
    expect(trackOk.body.effectiveAffectedCount).toBe(2);

    // Nonexistent reference code -> identical 401
    expect(
      (
        await request(harness.app)
          .post('/api/v1/distress-requests/track')
          .send({ referenceCode: 'ORB-TN-MISSING1', trackingSecret })
      ).status
    ).toBe(401);

    // OA-01: empty {} /append rejected 401
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/distress-requests/${requestId}/append`)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({})
      ).status
    ).toBe(401);

    // Guest append with Bearer + X-Reference-Code updates effective fields while keeping original affectedCount intact
    const upd1Id = crypto.randomUUID();
    const appRes = await request(harness.app)
      .post(`/api/v1/distress-requests/${requestId}/append`)
      .set('Authorization', `Bearer ${trackingSecret}`)
      .set('X-Reference-Code', referenceCode)
      .set('Idempotency-Key', upd1Id)
      .send({
        actorMode: 'GUEST',
        clientUpdateId: upd1Id,
        referenceCode,
        updateNote: 'Neighbor injured, urgent insulin needed',
        affectedCountDelta: 2,
        updatedUrgency: 'CRITICAL'
      });
    expect(appRes.status).toBe(201);
    expect(appRes.body.sequenceNo).toBe(1);
    expect(appRes.body.effectiveAffectedCount).toBe(4);
    expect(appRes.body.effectiveUrgencyLevel).toBe('CRITICAL');
    expect(harness.distressMap.get(requestId)!.affectedCount).toBe(2); // immutable original
    expect(harness.distressMap.get(requestId)!.urgencyLevel).toBe('HIGH'); // immutable original

    // Reject delta pushing effectiveAffectedCount < 1 (422)
    const badDeltaId = crypto.randomUUID();
    const badDelta = await request(harness.app)
      .post(`/api/v1/distress-requests/${requestId}/append`)
      .set('Authorization', `Bearer ${trackingSecret}`)
      .set('X-Reference-Code', referenceCode)
      .set('Idempotency-Key', badDeltaId)
      .send({
        actorMode: 'GUEST',
        clientUpdateId: badDeltaId,
        referenceCode,
        updateNote: 'Reduce too far',
        affectedCountDelta: -10
      });
    expect(badDelta.status).toBe(422);

    // Guest SSE polling (OA-04) sees OWN distress events and NEVER regional ALERT events
    harness.eventBus.publish({
      eventType: 'ALERT_PUBLISHED',
      regionId: TN_REGION_ID,
      isSimulated: false,
      entityType: 'ALERT',
      entityId: crypto.randomUUID(),
      newStatus: 'PUBLISHED',
      summaryText: 'Regional alert should NOT appear in guest stream'
    });
    const guestPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Authorization', `Bearer ${trackingSecret}`)
      .set('X-Reference-Code', referenceCode);
    expect(guestPoll.status).toBe(200);
    expect(guestPoll.body.events.every((e: { payload: { entityId?: string; entityType?: string } }) => e.payload.entityType === 'DISTRESS_REQUEST' && e.payload.entityId === requestId)).toBe(true);

    // Live SSE streaming over HTTP with Guest Bearer + X-Reference-Code
    await new Promise<void>((resolve, reject) => {
      const srv = harness.app.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          srv.close();
          reject(new Error('Invalid port'));
          return;
        }
        const req = http.get(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: '/api/v1/events',
            headers: {
              Authorization: `Bearer ${trackingSecret}`,
              'X-Reference-Code': referenceCode,
              'Last-Event-ID': '0'
            }
          },
          (res) => {
            expect(res.statusCode).toBe(200);
            let buf = '';
            res.on('data', (chunk: Buffer) => {
              buf += chunk.toString('utf8');
              if (buf.includes('DISTRESS_REQUEST_APPENDED')) {
                expect(buf).not.toContain('Regional alert should NOT appear');
                req.destroy();
                srv.close(() => resolve());
              }
            });
          }
        );
        req.on('error', (err) => srv.close(() => reject(err)));
      });
    });

    // 5 failed attempts trigger lockout (429) & GUEST_TOKEN_LOCKED audit
    for (let i = 0; i < 4; i += 1) {
      const fail = await request(harness.app)
        .post('/api/v1/distress-requests/track')
        .send({ referenceCode, trackingSecret: 'wrong_secret_guess_padding_12345' });
      expect(fail.status).toBe(401);
    }
    const fifthFail = await request(harness.app)
      .post('/api/v1/distress-requests/track')
      .send({ referenceCode, trackingSecret: 'wrong_secret_guess_padding_12345' });
    expect(fifthFail.status).toBe(429);
    expect(harness.auditEvents.some((a) => a.actionCode === 'GUEST_TOKEN_LOCKED')).toBe(true);

    // Coordinator revokes & reissues guest token; old token stays invalid (401), new secret works & redacted in logs
    const coord = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Coord TN',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const revRes = await request(harness.app)
      .post(`/api/v1/coordinator/distress-requests/${requestId}/revoke-token`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ reissue: true, reason: 'Citizen device replaced' });
    expect(revRes.status).toBe(200);
    expect(revRes.headers['cache-control']).toBe('no-store');
    expect(revRes.body.reissued).toBe(true);
    const newSecret = revRes.body.newTrackingSecret as string;
    expect(newSecret).not.toBe(trackingSecret);
    expect(harness.getLogs()).not.toContain(newSecret);

    // Old secret denied 401
    expect(
      (
        await request(harness.app)
          .post('/api/v1/distress-requests/track')
          .send({ referenceCode, trackingSecret })
      ).status
    ).toBe(401);
    // New secret succeeds 200
    expect(
      (
        await request(harness.app)
          .post('/api/v1/distress-requests/track')
          .send({ referenceCode, trackingSecret: newSecret })
      ).status
    ).toBe(200);
  });

  it('enforces Option B simulation separation, OA-08 404 concealment, AUD-FIN-01 3-field ack, incident lifecycle, relink & anonymization, plus Kysely SQL compilation', async () => {
    const coordSimFull = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Coord Full',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    // Coordinator with incidents:manage_region + simulation:create + analytics:read_region, WITHOUT simulation:read
    const coordNoSimRead = harness.issueSession({
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      fullName: 'Coord MutateOnly',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null,
      permissions: [
        'distress:read_region',
        'distress:append_token',
        'incidents:manage_region',
        'simulation:create',
        'analytics:read_region'
      ]
    });
    // Coordinator with analytics:read_region ONLY (lacks simulation:create and simulation:read)
    const coordAnalyticsOnly = harness.issueSession({
      userId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
      fullName: 'Coord AnalyticsOnly',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null,
      permissions: ['distress:read_region', 'incidents:manage_region', 'analytics:read_region']
    });
    const coordKl = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      fullName: 'Coord KL',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });

    // Analytics-only denied 403 on simulated distress intake
    const simIntakeDenied = await request(harness.app)
      .post('/api/v1/coordinator/distress-requests/simulated')
      .set('Cookie', coordAnalyticsOnly.cookie)
      .set('X-CSRF-Token', coordAnalyticsOnly.csrfToken)
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        clientSubmissionId: crypto.randomUUID(),
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        isSimulated: true,
        categoryCode: 'EVACUATION',
        affectedCount: 5,
        urgencyLevel: 'HIGH',
        addressText: '[SIMULATED] Drill Camp 1'
      });
    expect(simIntakeDenied.status).toBe(403);

    const simSubId = crypto.randomUUID();
    const simDistRes = await request(harness.app)
      .post('/api/v1/coordinator/distress-requests/simulated')
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .set('Idempotency-Key', simSubId)
      .send({
        clientSubmissionId: simSubId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        isSimulated: true,
        categoryCode: 'EVACUATION',
        affectedCount: 5,
        urgencyLevel: 'HIGH',
        addressText: '[SIMULATED] Marina Flood Drill'
      });
    expect(simDistRes.status).toBe(201);
    const simDistId = simDistRes.body.requestId as string;

    // OA-08: coordinator without simulation:read gets 404 on simulated distress single GET & duplicate suggestions
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/distress-requests/${simDistId}?includeSimulated=true`)
          .set('Cookie', coordNoSimRead.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/distress-requests/${simDistId}`)
          .set('Cookie', coordKl.cookie)
      ).status
    ).toBe(404);

    // AUD-FIN-01: POST /incidents with isSimulated=true by coordNoSimRead -> STRICT 3-field IncidentMutationAck { id, status, version }
    const simIncAck = await request(harness.app)
      .post('/api/v1/incidents')
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        title: '[SIMULATED] Exercise Incident Alpha',
        hazardCategory: 'FLOOD',
        isSimulated: true,
        distressRequestIds: [simDistId]
      });
    expect(simIncAck.status).toBe(201);
    expect(IncidentMutationAckSchema.safeParse(simIncAck.body).success).toBe(true);
    expect(Object.keys(simIncAck.body).sort()).toEqual(['id', 'status', 'version']);
    const simIncId = simIncAck.body.id as string;

    // OA-08 on GET /incidents/:id and GET /incidents/:id/duplicate-suggestions -> 404 without simulation:read
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/incidents/${simIncId}?includeSimulated=true`)
          .set('Cookie', coordNoSimRead.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/incidents/${simIncId}/duplicate-suggestions?includeSimulated=true`)
          .set('Cookie', coordNoSimRead.cookie)
      ).status
    ).toBe(404);

    // AUD-FIN-01: POST /verify and PATCH /status on simulated incident by coordNoSimRead return STRICT 3-field ack
    const verifyAck = await request(harness.app)
      .post(`/api/v1/incidents/${simIncId}/verify`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ verificationMethod: 'FIELD_CALL' });
    expect(verifyAck.status).toBe(200);
    expect(Object.keys(verifyAck.body).sort()).toEqual(['id', 'status', 'version']);
    expect(verifyAck.body.status).toBe('VERIFIED');
    expect(verifyAck.body.version).toBe(2);

    const statusAck = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ status: 'IN_PROGRESS', version: 2 });
    expect(statusAck.status).toBe(200);
    expect(Object.keys(statusAck.body).sort()).toEqual(['id', 'status', 'version']);
    expect(statusAck.body.status).toBe('IN_PROGRESS');

    // Coordinator WITH simulation:read receives full IncidentSummary on verify/status/GET
    const fullGet = await request(harness.app)
      .get(`/api/v1/incidents/${simIncId}?includeSimulated=true`)
      .set('Cookie', coordSimFull.cookie);
    expect(fullGet.status).toBe(200);
    expect(fullGet.body.title).toBe('[SIMULATED] Exercise Incident Alpha');

    // Reopen RESOLVED -> IN_PROGRESS clears resolvedAt, and RESOLVED keeps distress retentionAnchorAt NULL
    const resRes = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ status: 'RESOLVED', version: 3 });
    expect(resRes.status).toBe(200);
    expect(resRes.body.resolvedAt).toBeTruthy();
    expect(harness.distressMap.get(simDistId)!.retentionAnchorAt).toBeNull();

    const reopenRes = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ status: 'IN_PROGRESS', version: 4 });
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.resolvedAt).toBeNull();

    // Unlink & re-link reactivates household preserving record; blocks DUPLICATE_CLOSED while active links exist
    const dupCloseBlocked = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ status: 'DUPLICATE_CLOSED', version: 5 });
    expect(dupCloseBlocked.status).toBe(409);

    const unlinkRes = await request(harness.app)
      .delete(`/api/v1/incidents/${simIncId}/requests/${simDistId}`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ reason: 'Moved temporarily to verify clustering' });
    expect(unlinkRes.status).toBe(200);

    const relinkRes = await request(harness.app)
      .post(`/api/v1/incidents/${simIncId}/requests`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ distressRequestId: simDistId });
    expect(relinkRes.status).toBe(200);
    expect(relinkRes.body.message).toContain('re-linked');

    // Resolve + Close sets retentionAnchorAt and token expiry = closedAt + 30d; +91d anonymization scrubs 7 PII fields while preserving tokens
    await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ status: 'RESOLVED', version: 5 });
    const closedRes = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordSimFull.cookie)
      .set('X-CSRF-Token', coordSimFull.csrfToken)
      .send({ status: 'CLOSED', version: 6 });
    expect(closedRes.status).toBe(200);
    expect(closedRes.body.closedAt).toBeTruthy();

    const drAfterClose = harness.distressMap.get(simDistId)!;
    expect(drAfterClose.retentionAnchorAt).not.toBeNull();

    const anonResult = await harness.distressRepo.anonymizeEligibleDistressRequests({
      piiRetentionDays: 90,
      unlinkedAbandonedDays: 180,
      correlationId: crypto.randomUUID(),
      now: new Date(Date.now() + 91 * 86400_000)
    });
    expect(anonResult.anonymizedRequestCount).toBe(1);
    expect(drAfterClose.addressText).toBeNull();
    expect(drAfterClose.contactPhone).toBeNull();
    expect(harness.tokens.some((t) => t.distressRequestId === simDistId && t.revokedAt !== null)).toBe(true);

    // Invalid hazard category blocked at Zod (422)
    expect(
      (
        await request(harness.app)
          .post('/api/v1/incidents')
          .set('Cookie', coordSimFull.cookie)
          .set('X-CSRF-Token', coordSimFull.csrfToken)
          .send({
            regionId: TN_REGION_ID,
            districtId: TN_DISTRICT_ID,
            title: 'Invalid Hazard',
            hazardCategory: 'EARTHQUAKE',
            isSimulated: true,
            distressRequestIds: [simDistId]
          })
      ).status
    ).toBe(422);

    // Live DummyDriver Kysely SQL compilation checks for Phase 6 repositories
    const compiledSql: string[] = [];
    const dummyDb = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => new PostgresIntrospector(d),
        createQueryCompiler: () => new PostgresQueryCompiler()
      },
      log(ev) {
        if (ev.level === 'query') compiledSql.push(ev.query.sql);
      }
    });
    const kyselyDistress = createKyselyDistressRepo(dummyDb);
    const kyselyIncidents = createKyselyIncidentsRepo(dummyDb);
    await kyselyDistress.listCoordinatorDistressRequests({
      regionIds: [TN_REGION_ID],
      includeSimulated: false,
      limit: 10
    });
    await kyselyIncidents.listIncidents({
      regionIds: [TN_REGION_ID],
      includeSimulated: true,
      limit: 10
    });
    expect(compiledSql.some((s) => s.includes('from "distress_requests"'))).toBe(true);
    expect(compiledSql.some((s) => s.includes('from "incidents"'))).toBe(true);
    expect(computeSuggestedDistressPriority({ categoryCode: 'EVACUATION', urgencyLevel: 'CRITICAL', affectedCount: 5 })).toBeGreaterThan(70);
  });

  it('DEF-01: enforces exact 90d initial expiry, unlinked <=180d vs linked refresh, closed_at+30d closure, and post-closure reissue boundaries', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const t0 = new Date('2026-01-01T00:00:00.000Z');
    const exp90 = computeInitialTokenExpiry(t0);
    expect(exp90.toISOString()).toBe('2026-04-01T00:00:00.000Z'); // created_at + 90d

    // > 15d remaining -> no refresh
    expect(
      computeUnclosedTokenRefreshExpiry({
        requestCreatedAt: t0,
        closedAt: null,
        currentExpiresAt: exp90,
        isLinkedToActiveIncident: false,
        now: new Date(exp90.getTime() - 20 * DAY_MS)
      })
    ).toBeNull();

    // Unlinked within 15d of 180d -> capped strictly at created_at + 180d
    const near180Expiry = new Date(t0.getTime() + 170 * DAY_MS);
    const refreshedUnlinked = computeUnclosedTokenRefreshExpiry({
      requestCreatedAt: t0,
      closedAt: null,
      currentExpiresAt: near180Expiry,
      isLinkedToActiveIncident: false,
      now: new Date(t0.getTime() + 165 * DAY_MS) // now + 30d = day 195 -> capped at day 180
    });
    expect(refreshedUnlinked).not.toBeNull();
    expect(refreshedUnlinked!.getTime() - t0.getTime()).toBe(180 * DAY_MS);

    // Further append at day 178 while still unlinked must NOT exceed day 180
    expect(
      computeUnclosedTokenRefreshExpiry({
        requestCreatedAt: t0,
        closedAt: null,
        currentExpiresAt: refreshedUnlinked!,
        isLinkedToActiveIncident: false,
        now: new Date(t0.getTime() + 178 * DAY_MS)
      })
    ).toBeNull();

    // Linked to active unclosed incident -> NOT restricted by 180d unlinked cap
    const refreshedLinked = computeUnclosedTokenRefreshExpiry({
      requestCreatedAt: t0,
      closedAt: null,
      currentExpiresAt: near180Expiry,
      isLinkedToActiveIncident: true,
      now: new Date(t0.getTime() + 165 * DAY_MS)
    });
    expect(refreshedLinked).not.toBeNull();
    expect(refreshedLinked!.getTime() - t0.getTime()).toBe(195 * DAY_MS);

    // Closure sets closed_at + 30d
    const closedAt = new Date(t0.getTime() + 10 * DAY_MS);
    const expClosed = computeClosureTokenExpiry(closedAt);
    expect(expClosed.getTime() - closedAt.getTime()).toBe(30 * DAY_MS);

    // Closed request never refreshes via append/link
    expect(
      computeUnclosedTokenRefreshExpiry({
        requestCreatedAt: t0,
        closedAt,
        currentExpiresAt: expClosed,
        isLinkedToActiveIncident: true,
        now: new Date(closedAt.getTime() + 25 * DAY_MS)
      })
    ).toBeNull();

    // Post-closure reissue inside 30d window preserves exact closed_at + 30d (no silent extension)
    const reissuedInWindow = computeReissueTokenExpiry({
      requestCreatedAt: t0,
      closedAt,
      previousExpiresAt: expClosed,
      isLinkedToActiveIncident: true,
      now: new Date(closedAt.getTime() + 20 * DAY_MS)
    });
    expect(reissuedInWindow.getTime()).toBe(expClosed.getTime());

    // Post-closure reissue AFTER closed_at + 30d elapsed -> 409 CONFLICT (never silently extend)
    expect(() =>
      computeReissueTokenExpiry({
        requestCreatedAt: t0,
        closedAt,
        previousExpiresAt: expClosed,
        isLinkedToActiveIncident: true,
        now: new Date(closedAt.getTime() + 31 * DAY_MS)
      })
    ).toThrow(/30-day post-closure/);

    // HTTP end-to-end closed request reissue within 30d preserves exact closed_at + 30d & expired post-closure fails 409 while revoke-only succeeds
    const coord = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Coord Lifecycle',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const drId = crypto.randomUUID();
    const createRes = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', drId)
      .send({
        clientSubmissionId: drId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        categoryCode: 'EVACUATION',
        affectedCount: 2,
        urgencyLevel: 'HIGH',
        addressText: '55 Marina Loop Rd'
      });
    expect(createRes.status).toBe(201);
    const reqUuid = createRes.body.requestId as string;

    const incRes = await request(harness.app)
      .post('/api/v1/incidents')
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        title: 'Closed Lifecycle Check',
        hazardCategory: 'FLOOD',
        isSimulated: false,
        distressRequestIds: [reqUuid]
      });
    const incUuid = incRes.body.id as string;
    await request(harness.app)
      .patch(`/api/v1/incidents/${incUuid}/status`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ status: 'VERIFIED', version: 1 });
    await request(harness.app)
      .patch(`/api/v1/incidents/${incUuid}/status`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ status: 'IN_PROGRESS', version: 2 });
    await request(harness.app)
      .patch(`/api/v1/incidents/${incUuid}/status`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ status: 'RESOLVED', version: 3 });
    await request(harness.app)
      .patch(`/api/v1/incidents/${incUuid}/status`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ status: 'CLOSED', version: 4 });

    const closedDr = harness.distressMap.get(reqUuid)!;
    const expectedClosureIso = new Date(closedDr.closedAt!.getTime() + 30 * DAY_MS).toISOString();
    const reissueWithin = await request(harness.app)
      .post(`/api/v1/coordinator/distress-requests/${reqUuid}/revoke-token`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ reissue: true, reason: 'Inside 30d window' });
    expect(reissueWithin.status).toBe(200);
    expect(reissueWithin.body.expiresAt).toBe(expectedClosureIso);

    // Move closed_at 31 days into the past -> reissue=true MUST reject 409; reissue=false revoke succeeds
    closedDr.closedAt = new Date(Date.now() - 31 * DAY_MS);
    const reissuePast = await request(harness.app)
      .post(`/api/v1/coordinator/distress-requests/${reqUuid}/revoke-token`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ reissue: true, reason: 'Past 30d boundary' });
    expect(reissuePast.status).toBe(409);

    const revokeOnly = await request(harness.app)
      .post(`/api/v1/coordinator/distress-requests/${reqUuid}/revoke-token`)
      .set('Cookie', coord.cookie)
      .set('X-CSRF-Token', coord.csrfToken)
      .send({ reissue: false, reason: 'Revoke after closure' });
    expect(revokeOnly.status).toBe(200);
    expect(revokeOnly.body.revoked).toBe(true);
    expect(revokeOnly.body.reissued).toBe(false);
    // Revoked token immediately fails /track with 401
    expect(
      (
        await request(harness.app)
          .post('/api/v1/distress-requests/track')
          .send({
            referenceCode: createRes.body.referenceCode,
            trackingSecret: reissueWithin.body.newTrackingSecret
          })
      ).status
    ).toBe(401);
  });

  it('DEF-02 & DEF-03: enforces includeSimulated matrix and full 9-cell AUD-FIN-01 matrix across real and simulated incidents', async () => {
    const coordWithSim = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Coord WithSim',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordNoSimRead = harness.issueSession({
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      fullName: 'Coord NoSimRead',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null,
      permissions: ['distress:read_region', 'incidents:manage_region', 'simulation:create', 'analytics:read_region']
    });
    const coordKlWithSim = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      fullName: 'Coord KL Sim',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });

    // Create 1 real distress + incident and 1 simulated distress + incident
    const realSubId = crypto.randomUUID();
    const realDr = await request(harness.app)
      .post('/api/v1/distress-requests')
      .set('Idempotency-Key', realSubId)
      .send({
        clientSubmissionId: realSubId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        categoryCode: 'EVACUATION',
        affectedCount: 3,
        urgencyLevel: 'HIGH',
        addressText: 'Real Household 101'
      });
    const realDrId = realDr.body.requestId as string;

    const simSubId = crypto.randomUUID();
    const simDr = await request(harness.app)
      .post('/api/v1/coordinator/distress-requests/simulated')
      .set('Cookie', coordWithSim.cookie)
      .set('X-CSRF-Token', coordWithSim.csrfToken)
      .set('Idempotency-Key', simSubId)
      .send({
        clientSubmissionId: simSubId,
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        isSimulated: true,
        categoryCode: 'EVACUATION',
        affectedCount: 3,
        urgencyLevel: 'HIGH',
        addressText: '[SIMULATED] Household 102'
      });
    const simDrId = simDr.body.requestId as string;

    // DEF-03 Case 1: Real incident POST -> verify -> PATCH /status without simulation:read returns FULL IncidentSummary
    const realIncCreate = await request(harness.app)
      .post('/api/v1/incidents')
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        title: 'Real Adyar Flooding',
        hazardCategory: 'FLOOD',
        isSimulated: false,
        distressRequestIds: [realDrId]
      });
    expect(realIncCreate.status).toBe(201);
    expect(realIncCreate.body.incidentCode).toBeTruthy();
    expect(realIncCreate.body.title).toBe('Real Adyar Flooding');
    expect(realIncCreate.body.isSimulated).toBe(false);
    const realIncId = realIncCreate.body.id as string;

    const realVerify = await request(harness.app)
      .post(`/api/v1/incidents/${realIncId}/verify`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ verificationMethod: 'FIELD_CALL' });
    expect(realVerify.status).toBe(200);
    expect(realVerify.body.title).toBe('Real Adyar Flooding');
    expect(realVerify.body.status).toBe('VERIFIED');
    expect(realVerify.body.priorityBand).toBeTruthy();

    const realPatch = await request(harness.app)
      .patch(`/api/v1/incidents/${realIncId}/status`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ status: 'IN_PROGRESS', version: 2 });
    expect(realPatch.status).toBe(200);
    expect(realPatch.body.title).toBe('Real Adyar Flooding');
    expect(realPatch.body.status).toBe('IN_PROGRESS');

    // DEF-03 Case 2: Simulated incident WITH simulation:read returns FULL IncidentSummary across all 3 ops
    const simCreateFull = await request(harness.app)
      .post('/api/v1/incidents')
      .set('Cookie', coordWithSim.cookie)
      .set('X-CSRF-Token', coordWithSim.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        title: '[SIMULATED] Drill Incident Full',
        hazardCategory: 'CYCLONE',
        isSimulated: true,
        distressRequestIds: [simDrId]
      });
    expect(simCreateFull.status).toBe(201);
    expect(simCreateFull.body.title).toBe('[SIMULATED] Drill Incident Full');
    expect(simCreateFull.body.incidentCode).toBeTruthy();
    const simIncId = simCreateFull.body.id as string;

    const simVerifyFull = await request(harness.app)
      .post(`/api/v1/incidents/${simIncId}/verify`)
      .set('Cookie', coordWithSim.cookie)
      .set('X-CSRF-Token', coordWithSim.csrfToken)
      .send({ verificationMethod: 'DRILL_CHECK' });
    expect(simVerifyFull.status).toBe(200);
    expect(simVerifyFull.body.title).toBe('[SIMULATED] Drill Incident Full');

    const simPatchFull = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordWithSim.cookie)
      .set('X-CSRF-Token', coordWithSim.csrfToken)
      .send({ status: 'IN_PROGRESS', version: 2 });
    expect(simPatchFull.status).toBe(200);
    expect(simPatchFull.body.title).toBe('[SIMULATED] Drill Incident Full');

    // DEF-03 Case 3: Simulated incident WITHOUT simulation:read returns STRICT { id, status, version }
    const simPatchAck = await request(harness.app)
      .patch(`/api/v1/incidents/${simIncId}/status`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ status: 'RESOLVED', version: 3 });
    expect(simPatchAck.status).toBe(200);
    expect(Object.keys(simPatchAck.body).sort()).toEqual(['id', 'status', 'version']);

    const simVerifyAck = await request(harness.app)
      .post(`/api/v1/incidents/${simIncId}/verify`)
      .set('Cookie', coordNoSimRead.cookie)
      .set('X-CSRF-Token', coordNoSimRead.csrfToken)
      .send({ verificationMethod: 'DRILL_AUDIT' });
    expect(simVerifyAck.status).toBe(200);
    expect(Object.keys(simVerifyAck.body).sort()).toEqual(['id', 'status', 'version']);

    // DEF-02 Single-Record GET includeSimulated matrix across distress, incident, and duplicate-suggestions
    const singlePaths = [
      { kind: 'distress', realPath: `/api/v1/coordinator/distress-requests/${realDrId}`, simPath: `/api/v1/coordinator/distress-requests/${simDrId}` },
      { kind: 'incident', realPath: `/api/v1/incidents/${realIncId}`, simPath: `/api/v1/incidents/${simIncId}` },
      { kind: 'dup', realPath: `/api/v1/incidents/${realIncId}/duplicate-suggestions`, simPath: `/api/v1/incidents/${simIncId}/duplicate-suggestions` }
    ];

    for (const p of singlePaths) {
      // Real ID + includeSimulated=false without sim perm -> 200
      expect((await request(harness.app).get(p.realPath).set('Cookie', coordNoSimRead.cookie)).status).toBe(200);
      // Real ID + includeSimulated=true without sim perm -> 403 (never treated as harmless/privilege)
      expect((await request(harness.app).get(`${p.realPath}?includeSimulated=true`).set('Cookie', coordNoSimRead.cookie)).status).toBe(403);
      // Real ID + cross-region -> 403
      expect((await request(harness.app).get(`${p.realPath}?includeSimulated=true`).set('Cookie', coordKlWithSim.cookie)).status).toBe(403);
      // Simulated ID without simulation:read (with or without includeSimulated=true) -> 404 (OA-08)
      expect((await request(harness.app).get(p.simPath).set('Cookie', coordNoSimRead.cookie)).status).toBe(404);
      expect((await request(harness.app).get(`${p.simPath}?includeSimulated=true`).set('Cookie', coordNoSimRead.cookie)).status).toBe(404);
      // Simulated ID with simulation:read + includeSimulated=false -> 404 (OA-08)
      expect((await request(harness.app).get(p.simPath).set('Cookie', coordWithSim.cookie)).status).toBe(404);
      // Simulated ID with simulation:read + includeSimulated=true (in-region) -> 200
      expect((await request(harness.app).get(`${p.simPath}?includeSimulated=true`).set('Cookie', coordWithSim.cookie)).status).toBe(200);
      // Simulated ID cross-region + sim perm + includeSimulated=true -> 403
      expect((await request(harness.app).get(`${p.simPath}?includeSimulated=true`).set('Cookie', coordKlWithSim.cookie)).status).toBe(403);
    }
  });
});
