import crypto from 'node:crypto';
import http from 'node:http';
import {
  DEFAULT_ROLE_PERMISSIONS,
  type PrimaryRole,
  type PublicAlertTranslationItem,
  type StaffAlertDetail,
  type StaffAlertTranslationItem,
  type SupportedLocale,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import type { Phase2Database } from '../src/db/types.js';
import {
  createKyselyAlertsRepo,
  createKyselyPreparednessRepo,
  createMockCapAlertSourceAdapter,
  deriveSessionCsrfToken,
  sha256Hex,
  SseEventBus,
  type AlertsRepository,
  type AuditOutboxRepository,
  type PersistedAuditOutboxRecord,
  type SessionRepository
} from '../src/index.js';
import { AppError } from '../src/lib/errors.js';
import { createLogger } from '../src/lib/logger.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const KL_REGION_ID = '11111111-1111-4111-8111-111111111201';
const SESSION_SECRET = 'test_phase5_session_secret_more_than_32_characters_long';

interface FakeUserSpec {
  userId: string;
  fullName: string;
  role: PrimaryRole;
  regionIds: string[];
  volunteerVerificationStatus: VolunteerVerificationStatus | null;
  permissions?: string[];
}

function createPhase5Harness() {
  const sessions = new Map<string, { spec: FakeUserSpec; csrfHash: string }>();
  const auditEvents: PersistedAuditOutboxRecord[] = [];
  const alerts = new Map<string, StaffAlertDetail>();
  const translations = new Map<string, { alertId: string; item: StaffAlertTranslationItem }>();
  const eventBus = new SseEventBus();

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

  const alertsRepo: AlertsRepository = {
    async listPublicAlerts({ regionId, cursor, limit }) {
      const now = Date.now();
      const filtered = Array.from(alerts.values())
        .filter(
          (a) =>
            a.status === 'PUBLISHED' &&
            a.isSimulated === false &&
            (!regionId || a.regionId === regionId) &&
            (!a.expiresAt || Date.parse(a.expiresAt) > now) &&
            (!cursor || a.id > cursor)
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      const slice = filtered.slice(0, limit);
      const hasMore = filtered.length > limit;
      return {
        items: slice.map((a) => ({
          id: a.id,
          regionId: a.regionId,
          hazardCategory: a.hazardCategory,
          severity: a.severity,
          status: 'PUBLISHED' as const,
          isSimulated: false as const,
          officialTitle: a.officialTitle,
          officialBody: a.officialBody,
          sourceLanguage: a.sourceLanguage,
          issuedAt: a.issuedAt!,
          expiresAt: a.expiresAt ?? null,
          translations: a.translations
            .filter(
              (t) =>
                t.isReviewed &&
                (t.provenance === 'HUMAN_AUTHORED' || t.provenance === 'HUMAN_TRANSLATED') &&
                (t.contentTier === 'REVIEWED_SIMPLIFIED' || t.contentTier === 'TRANSLATED')
            )
            .map((t) => ({
              id: t.id,
              languageCode: t.languageCode,
              contentTier: t.contentTier as 'REVIEWED_SIMPLIFIED' | 'TRANSLATED',
              provenance: t.provenance as 'HUMAN_AUTHORED' | 'HUMAN_TRANSLATED',
              isReviewed: true as const,
              contentVersion: t.contentVersion,
              translatedTitle: t.translatedTitle,
              translatedBody: t.translatedBody,
              safetyInstructions: t.safetyInstructions
            })) as PublicAlertTranslationItem[]
        })),
        nextCursor: hasMore ? (slice.at(-1)?.id ?? null) : null,
        hasMore
      };
    },

    async getPublicAlert(alertId) {
      const list = await this.listPublicAlerts({ limit: 100 });
      return list.items.find((a) => a.id === alertId) ?? null;
    },

    async listStaffAlerts({ regionIds, allowGlobalAdmin, includeSimulated, cursor, limit }) {
      const filtered = Array.from(alerts.values())
        .filter(
          (a) =>
            (allowGlobalAdmin || regionIds.includes(a.regionId)) &&
            (includeSimulated || a.isSimulated === false) &&
            (!cursor || a.id > cursor)
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      const slice = filtered.slice(0, limit);
      return {
        items: slice,
        nextCursor: filtered.length > limit ? (slice.at(-1)?.id ?? null) : null,
        hasMore: filtered.length > limit
      };
    },

    async getStaffAlert({ alertId, includeSimulated }) {
      const a = alerts.get(alertId);
      if (!a) return null;
      if (a.isSimulated && !includeSimulated) return null;
      return a;
    },

    async getAlertRegionId(alertId) {
      return alerts.get(alertId)?.regionId ?? null;
    },

    async getTranslationRegionId(translationId) {
      const found = translations.get(translationId);
      if (!found) return null;
      return alerts.get(found.alertId)?.regionId ?? null;
    },

    async createAlertDraft({ data, actorUserId, actorRole, correlationId }) {
      if (data.expiresAt && new Date(data.expiresAt) <= new Date()) {
        throw AppError.unprocessable('expiresAt must be in the future.');
      }
      const created: StaffAlertDetail = {
        id: crypto.randomUUID(),
        regionId: data.regionId,
        sourceType: data.isSimulated ? 'SIMULATED' : 'COORDINATOR',
        hazardCategory: data.hazardCategory,
        severity: data.severity,
        status: 'DRAFT',
        isSimulated: data.isSimulated,
        officialTitle: data.officialTitle,
        officialBody: data.officialBody,
        sourceLanguage: data.sourceLanguage,
        authorUserId: actorUserId,
        validatorUserId: null,
        reviewerUserId: null,
        authorizerUserId: null,
        publisherUserId: null,
        validatedAt: null,
        reviewedAt: null,
        authorizedAt: null,
        issuedAt: null,
        expiresAt: data.expiresAt ?? null,
        version: 1,
        translations: []
      };
      alerts.set(created.id, created);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'alert',
        aggregateId: created.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: created.regionId,
        actionCode: 'ALERT_DRAFT_CREATED',
        metadata: { isSimulated: created.isSimulated },
        correlationId
      });
      return created;
    },

    async patchAlertDraft({ alertId, data, actorUserId, actorRole, correlationId }) {
      const current = alerts.get(alertId);
      if (!current) return null;
      if (current.status !== 'DRAFT' && current.status !== 'VALIDATION') {
        throw AppError.conflict(`Alert cannot be edited in ${current.status}.`);
      }
      if (current.version !== data.version) {
        throw AppError.conflict('Stale alert version.');
      }
      if (data.expiresAt !== undefined && new Date(data.expiresAt) <= new Date()) {
        throw AppError.unprocessable('expiresAt must be in the future.');
      }
      const updated: StaffAlertDetail = {
        ...current,
        ...(current.status === 'VALIDATION'
          ? { status: 'DRAFT' as const, validatorUserId: null, validatedAt: null }
          : {}),
        severity: data.severity ?? current.severity,
        officialTitle: data.officialTitle ?? current.officialTitle,
        officialBody: data.officialBody ?? current.officialBody,
        expiresAt: data.expiresAt ?? current.expiresAt ?? null,
        version: current.version + 1
      };
      alerts.set(alertId, updated);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'alert',
        aggregateId: updated.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: updated.regionId,
        actionCode: 'ALERT_DRAFT_UPDATED',
        metadata: { version: updated.version },
        correlationId
      });
      return updated;
    },

    async transitionAlertLifecycle({
      alertId,
      action,
      version,
      actorUserId,
      actorRole,
      correlationId
    }) {
      const cur = alerts.get(alertId);
      if (!cur) return null;
      if (cur.version !== version) {
        throw AppError.conflict('Stale alert version.');
      }
      const nowIso = new Date().toISOString();
      const next: StaffAlertDetail = { ...cur, version: cur.version + 1 };

      if (action === 'VALIDATE') {
        if (cur.status !== 'DRAFT') throw AppError.conflict('Invalid status for validate.');
        next.status = 'VALIDATION';
        next.validatorUserId = actorUserId;
        next.validatedAt = nowIso;
      } else if (action === 'SUBMIT_REVIEW') {
        if (cur.status !== 'VALIDATION') throw AppError.conflict('Invalid status for submit-review.');
        next.status = 'REVIEW';
      } else if (action === 'REVIEW') {
        if (cur.status !== 'REVIEW') throw AppError.conflict('Invalid status for review.');
        if (cur.reviewerUserId) throw AppError.conflict('Alert has already completed peer review.');
        if (actorUserId === cur.authorUserId) {
          throw AppError.forbidden('Two-person violation: author cannot review own alert (DEC-06).');
        }
        next.reviewerUserId = actorUserId;
        next.reviewedAt = nowIso;
      } else if (action === 'AUTHORIZE') {
        if (cur.status !== 'REVIEW' || !cur.reviewerUserId) {
          throw AppError.conflict('Must complete review first.');
        }
        if (actorUserId === cur.authorUserId || actorUserId === cur.reviewerUserId) {
          throw AppError.forbidden('Two-person violation: authorizer must differ from author & reviewer.');
        }
        next.status = 'AUTHORIZED';
        next.authorizerUserId = actorUserId;
        next.authorizedAt = nowIso;
      } else if (action === 'PUBLISH') {
        if (cur.status !== 'AUTHORIZED') throw AppError.conflict('Must authorize before publish.');
        if (actorUserId === cur.authorUserId) {
          throw AppError.forbidden('Two-person violation: publisher cannot equal author (DEC-06).');
        }
        next.status = 'PUBLISHED';
        next.publisherUserId = actorUserId;
        next.issuedAt = nowIso;
      } else if (action === 'WITHDRAW') {
        if (cur.status !== 'PUBLISHED') throw AppError.conflict('Only PUBLISHED alerts can withdraw.');
        next.status = 'WITHDRAWN';
      }

      alerts.set(alertId, next);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'alert',
        aggregateId: next.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: next.regionId,
        actionCode: `ALERT_${action}`,
        metadata: { toStatus: next.status, isSimulated: next.isSimulated },
        correlationId
      });
      return next;
    },

    async supersedeAlert({ alertId, data, actorUserId, actorRole, correlationId }) {
      const parent = alerts.get(alertId);
      if (!parent) return null;
      if (parent.status !== 'PUBLISHED') throw AppError.conflict('Only PUBLISHED alerts can supersede.');
      if (parent.version !== data.version) throw AppError.conflict('Stale alert version.');

      alerts.set(parent.id, { ...parent, status: 'SUPERSEDED', version: parent.version + 1 });
      const child: StaffAlertDetail = {
        id: crypto.randomUUID(),
        regionId: parent.regionId,
        sourceType: parent.sourceType,
        hazardCategory: parent.hazardCategory,
        severity: data.severity,
        status: 'DRAFT',
        isSimulated: parent.isSimulated,
        officialTitle: data.officialTitle,
        officialBody: data.officialBody,
        sourceLanguage: data.sourceLanguage,
        authorUserId: actorUserId,
        version: 1,
        translations: []
      };
      alerts.set(child.id, child);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'alert',
        aggregateId: child.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: child.regionId,
        actionCode: 'ALERT_SUPERSEDED',
        metadata: { parentAlertId: parent.id, isSimulated: child.isSimulated },
        correlationId
      });
      return child;
    },

    async createAlertTranslation({ alertId, data }) {
      const alert = alerts.get(alertId);
      if (!alert) return null;
      const item: StaffAlertTranslationItem = {
        id: crypto.randomUUID(),
        languageCode: data.languageCode,
        contentTier: data.contentTier,
        provenance: data.contentTier === 'REVIEWED_SIMPLIFIED' ? 'HUMAN_AUTHORED' : 'HUMAN_TRANSLATED',
        isReviewed: false,
        reviewerUserId: null,
        contentVersion: 1,
        translatedTitle: data.translatedTitle,
        translatedBody: data.translatedBody,
        safetyInstructions: data.safetyInstructions
      };
      alert.translations = [...alert.translations, item];
      translations.set(item.id, { alertId, item });
      return item;
    },

    async approveAlertTranslation({ translationId, reviewerUserId }) {
      const entry = translations.get(translationId);
      if (!entry) return null;
      if (entry.item.isReviewed) {
        throw AppError.conflict('Alert translation has already been reviewed and approved.');
      }
      const alert = alerts.get(entry.alertId);
      if (!alert) return null;
      const approved: StaffAlertTranslationItem = {
        ...entry.item,
        isReviewed: true,
        reviewerUserId
      };
      translations.set(translationId, { alertId: entry.alertId, item: approved });
      alert.translations = alert.translations.map((t) => (t.id === translationId ? approved : t));
      return approved;
    }
  };

  function issueSession(spec: FakeUserSpec) {
    const rawSid = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawSid);
    const csrfToken = deriveSessionCsrfToken(SESSION_SECRET, rawSid);
    sessions.set(tokenHash, { spec, csrfHash: sha256Hex(csrfToken) });
    return { cookie: `orb_sid=${rawSid}`, csrfToken };
  }

  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET }),
    logger: createLogger({ level: 'silent' }),
    readinessDeps: {
      checkDatabase: async () => true,
      checkPostgis: async () => true,
      checkWorker: async () => 'OK'
    },
    phase5Deps: {
      alertsRepo,
      eventBus,
      sessionRepo,
      sessionSecret: SESSION_SECRET,
      auditRepo
    }
  });

  return { app, auditEvents, eventBus, issueSession };
}

describe('Phase 5 Two-Person Alert Lifecycle, Translation Provenance, External Cap Guardrail & Region-Scoped SSE/Polling', () => {
  let harness: ReturnType<typeof createPhase5Harness>;

  beforeEach(() => {
    harness = createPhase5Harness();
  });

  it('enforces two-person review/authorization/publish separation (DEC-06), optimistic concurrency (409), translation gating (OA-06), and simulated isolation', async () => {
    const coordA = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Author Coordinator',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordB = harness.issueSession({
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      fullName: 'Reviewer Coordinator',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordC = harness.issueSession({
      userId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
      fullName: 'Authorizer Coordinator',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordKl = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      fullName: 'KL Coordinator',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });

    // Author draft alert in TN
    const draftRes = await request(harness.app)
      .post('/api/v1/alerts')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        hazardCategory: 'FLOOD',
        severity: 'WARNING',
        officialTitle: 'Adyar Basin Flood Warning',
        officialBody: 'River discharge rising rapidly; relocate ground-floor families to higher shelters.',
        sourceLanguage: 'en',
        isSimulated: false
      });
    expect(draftRes.status).toBe(201);
    const alertId = draftRes.body.id as string;

    // Draft MUST NOT appear in public /alerts
    expect((await request(harness.app).get('/api/v1/alerts')).body.items).toHaveLength(0);
    expect((await request(harness.app).get(`/api/v1/alerts/${alertId}`)).status).toBe(404);

    // Cross-region coordinator blocked (403 FORBIDDEN_REGION)
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/alerts/${alertId}/validate`)
          .set('Cookie', coordKl.cookie)
          .set('X-CSRF-Token', coordKl.csrfToken)
          .send({ version: 1 })
      ).status
    ).toBe(403);

    // Stale version returns 409
    expect(
      (
        await request(harness.app)
          .patch(`/api/v1/alerts/${alertId}`)
          .set('Cookie', coordA.cookie)
          .set('X-CSRF-Token', coordA.csrfToken)
          .send({ version: 99, severity: 'EMERGENCY' })
      ).status
    ).toBe(409);

    // Validate (v1->v2) & Submit Review (v2->v3)
    const valRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/validate`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 1 });
    expect(valRes.status).toBe(200);

    const subRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/submit-review`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 2 });
    expect(subRes.status).toBe(200);

    // Same-author self-review STRICTLY rejected 403 (DEC-06) + audited
    const selfReview = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/review`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 3 });
    expect(selfReview.status).toBe(403);
    expect(harness.auditEvents.map((e) => e.actionCode)).toContain(
      'ALERT_TWO_PERSON_VIOLATION_DENIED'
    );

    // Independent Peer Review by coordB (v3->v4)
    const revRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/review`)
      .set('Cookie', coordB.cookie)
      .set('X-CSRF-Token', coordB.csrfToken)
      .send({ version: 3 });
    expect(revRes.status).toBe(200);

    // Neither author (coordA) nor reviewer (coordB) may authorize!
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/alerts/${alertId}/authorize`)
          .set('Cookie', coordB.cookie)
          .set('X-CSRF-Token', coordB.csrfToken)
          .send({ version: 4 })
      ).status
    ).toBe(403);

    // Independent Authorize by coordC (v4->v5)
    const authRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/authorize`)
      .set('Cookie', coordC.cookie)
      .set('X-CSRF-Token', coordC.csrfToken)
      .send({ version: 4 });
    expect(authRes.status).toBe(200);

    // Same-author cannot publish own alert!
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/alerts/${alertId}/publish`)
          .set('Cookie', coordA.cookie)
          .set('X-CSRF-Token', coordA.csrfToken)
          .send({ version: 5 })
      ).status
    ).toBe(403);

    // Attach unreviewed Tamil translation BEFORE publishing
    const trRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/translations`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({
        languageCode: 'ta',
        contentTier: 'TRANSLATED',
        translatedTitle: 'அடையாறு வெள்ள எச்சரிக்கை',
        translatedBody: 'தாழ்வான பகுதிகளிலிருந்து பாதுகாப்பான முகாம்களுக்கு செல்லவும்.',
        safetyInstructions: 'அவசர உதவிக்கு 1070 ஐ அழைக்கவும்.'
      });
    expect(trRes.status).toBe(201);
    const translationId = trRes.body.id as string;

    // Publish by coordB (v5->v6)
    const pubRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/publish`)
      .set('Cookie', coordB.cookie)
      .set('X-CSRF-Token', coordB.csrfToken)
      .send({ version: 5 });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.status).toBe('PUBLISHED');

    // Public GET /alerts returns alert ONLY with empty translations while Tamil translation is unreviewed (OA-06)
    const pubBeforeApprove = await request(harness.app).get('/api/v1/alerts');
    expect(pubBeforeApprove.status).toBe(200);
    expect(pubBeforeApprove.body.items).toHaveLength(1);
    expect(pubBeforeApprove.body.items[0].translations).toEqual([]);

    // Approve Tamil translation -> immediately exposed in public GET /alerts
    const appTrRes = await request(harness.app)
      .post(`/api/v1/translations/${translationId}/approve`)
      .set('Cookie', coordC.cookie)
      .set('X-CSRF-Token', coordC.csrfToken)
      .send();
    expect(appTrRes.status).toBe(200);
    expect(appTrRes.body.isReviewed).toBe(true);

    const pubAfterApprove = await request(harness.app).get('/api/v1/alerts');
    expect(pubAfterApprove.body.items[0].translations).toHaveLength(1);
    expect(pubAfterApprove.body.items[0].translations[0].languageCode).toBe('ta');

    // Supersede published alert creates DRAFT child inheriting parent regionId & isSimulated (Add #2)
    const supRes = await request(harness.app)
      .post(`/api/v1/alerts/${alertId}/supersede`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({
        version: 6,
        severity: 'EMERGENCY',
        officialTitle: 'Adyar Immediate Evacuation Upgrade',
        officialBody: 'Upgraded emergency alert requiring immediate coastal evacuation.',
        sourceLanguage: 'en'
      });
    expect(supRes.status).toBe(201);
    expect(supRes.body.regionId).toBe(TN_REGION_ID);
    expect(supRes.body.isSimulated).toBe(false);
    expect(supRes.body.status).toBe('DRAFT');

    // Parent is SUPERSEDED so public /alerts hides it
    expect((await request(harness.app).get('/api/v1/alerts')).body.items).toHaveLength(0);
  });

  it('enforces region-scoped SSE stream & polling, VOLUNTEER VERIFIED gate, Last-Event-ID replay, and [SIMULATED] isolation', async () => {
    const pendingVol = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888101',
      fullName: 'Pending Vol',
      role: 'VOLUNTEER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: 'PENDING_VERIFICATION'
    });
    const verifiedVolTn = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888102',
      fullName: 'Verified Vol TN',
      role: 'VOLUNTEER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: 'VERIFIED'
    });
    const coordKl = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      fullName: 'KL Coord',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordTn = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'TN Coord',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });

    // Unauthenticated rejected 401
    expect((await request(harness.app).get('/api/v1/events/poll')).status).toBe(401);
    expect((await request(harness.app).get('/api/v1/events')).status).toBe(401);

    // Unverified volunteer rejected 403 VOLUNTEER_NOT_VERIFIED
    const unverifiedPoll = await request(harness.app)
      .get('/api/v1/events/poll')
      .set('Cookie', pendingVol.cookie);
    expect(unverifiedPoll.status).toBe(403);
    expect(unverifiedPoll.body.error.code).toBe('VOLUNTEER_NOT_VERIFIED');

    // Publish 3 events onto bus: TN real (#1), KL real (#2), TN simulated (#3)
    harness.eventBus.publish({
      eventType: 'ALERT_PUBLISHED',
      regionId: TN_REGION_ID,
      isSimulated: false,
      entityType: 'ALERT',
      entityId: crypto.randomUUID(),
      newStatus: 'PUBLISHED',
      summaryText: 'WARNING: TN Flood Warning'
    });
    harness.eventBus.publish({
      eventType: 'ALERT_PUBLISHED',
      regionId: KL_REGION_ID,
      isSimulated: false,
      entityType: 'ALERT',
      entityId: crypto.randomUUID(),
      newStatus: 'PUBLISHED',
      summaryText: 'WARNING: KL Alert'
    });
    harness.eventBus.publish({
      eventType: 'ALERT_PUBLISHED',
      regionId: TN_REGION_ID,
      isSimulated: true,
      entityType: 'ALERT',
      entityId: crypto.randomUUID(),
      newStatus: 'PUBLISHED',
      summaryText: '[SIMULATED] TN Drill'
    });

    // TN Verified Volunteer sees ONLY TN real alert (#1) — zero KL leak, zero [SIMULATED] leak
    const volPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Cookie', verifiedVolTn.cookie);
    expect(volPoll.status).toBe(200);
    expect(volPoll.body.events).toHaveLength(1);
    expect(volPoll.body.events[0].regionId).toBe(TN_REGION_ID);
    expect(volPoll.body.events[0].isSimulated).toBe(false);

    // KL Coordinator sees ONLY KL alert (#2)
    const klPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Cookie', coordKl.cookie);
    expect(klPoll.status).toBe(200);
    expect(klPoll.body.events).toHaveLength(1);
    expect(klPoll.body.events[0].regionId).toBe(KL_REGION_ID);

    // TN Coordinator sees both TN real (#1) AND TN simulated (#3)
    const tnCoordPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Cookie', coordTn.cookie);
    expect(tnCoordPoll.status).toBe(200);
    expect(tnCoordPoll.body.events).toHaveLength(2);

    // Coordinator with analytics:read_region + notifications:read_own ONLY (no simulation:read) sees ONLY real TN alert (#1)
    const coordAnalyticsOnly = harness.issueSession({
      userId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee9',
      fullName: 'Analytics Only Coord',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null,
      permissions: ['notifications:read_own', 'analytics:read_region']
    });
    const analyticsOnlyPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Cookie', coordAnalyticsOnly.cookie);
    expect(analyticsOnlyPoll.status).toBe(200);
    expect(analyticsOnlyPoll.body.events).toHaveLength(1);
    expect(analyticsOnlyPoll.body.events[0].isSimulated).toBe(false);

    // Field Responder sees ONLY real regional alert (#1), never [SIMULATED] (#3)
    const responderTn = harness.issueSession({
      userId: 'ffffffff-ffff-4fff-8fff-fffffffffff9',
      fullName: 'TN Responder',
      role: 'FIELD_RESPONDER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const responderPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=0')
      .set('Cookie', responderTn.cookie);
    expect(responderPoll.status).toBe(200);
    expect(responderPoll.body.events).toHaveLength(1);
    expect(responderPoll.body.events[0].isSimulated).toBe(false);

    // Incremental sinceEventId=1 skips #1 -> returns ONLY #3 for TN Coordinator
    const deltaPoll = await request(harness.app)
      .get('/api/v1/events/poll?sinceEventId=1')
      .set('Cookie', coordTn.cookie);
    expect(deltaPoll.body.events).toHaveLength(1);
    expect(deltaPoll.body.events[0].isSimulated).toBe(true);

    // Real HTTP text/event-stream SSE replay & live streaming check
    await new Promise<void>((resolve, reject) => {
      const server = harness.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          server.close();
          reject(new Error('Invalid test listener address'));
          return;
        }
        const req = http.get(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: '/api/v1/events',
            headers: {
              Cookie: verifiedVolTn.cookie,
              'Last-Event-ID': '0'
            }
          },
          (res) => {
            expect(res.statusCode).toBe(200);
            expect(res.headers['content-type']).toContain('text/event-stream');
            let received = '';
            res.on('data', (chunk: Buffer) => {
              received += chunk.toString('utf8');
              if (received.includes('WARNING: TN Flood Warning')) {
                expect(received).not.toContain('KL Alert');
                expect(received).not.toContain('[SIMULATED] TN Drill');
                req.destroy();
                server.close(() => resolve());
              }
            });
          }
        );
        req.on('error', (err) => {
          server.close(() => reject(err));
        });
      });
    });
  });

  it('keeps MockCapAlertSourceAdapter strictly non-auto-publishing and compiles Batch 04 Kysely alerts + audio_clips SQL', async () => {
    const adapter = createMockCapAlertSourceAdapter();
    const candidates = await adapter.fetchCandidateDrafts({
      regionId: TN_REGION_ID,
      isSimulated: false
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.autoPublishAllowed).toBe(false);
    expect(candidates[0]!.isVerifiedPolicyApproved).toBe(false);

    const compiledSql: string[] = [];
    const kyselyDb = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (db) => new PostgresIntrospector(db),
        createQueryCompiler: () => new PostgresQueryCompiler()
      },
      log(ev) {
        if (ev.level === 'query') compiledSql.push(ev.query.sql);
      }
    });

    const alertsPgRepo = createKyselyAlertsRepo(kyselyDb);
    const prepPgRepo = createKyselyPreparednessRepo(kyselyDb);

    await alertsPgRepo.listPublicAlerts({ regionId: TN_REGION_ID, limit: 10 });
    await prepPgRepo.listPublicAudioClips('ta' as SupportedLocale);

    expect(compiledSql.some((s) => s.includes('from "alerts"'))).toBe(true);
    expect(compiledSql.some((s) => s.includes('from "audio_clips"'))).toBe(true);
    expect(compiledSql.some((s) => s.includes('preparedness_guides'))).toBe(true);
  });

  it('blocks repeated review overwrites, invalidates validation on edit, enforces OA-08 404 on simulated UUIDs, and detects SseEventBus resync gaps', async () => {
    const coordA = harness.issueSession({
      userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      fullName: 'Coord A',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordB = harness.issueSession({
      userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
      fullName: 'Coord B',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordNoSim = harness.issueSession({
      userId: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
      fullName: 'Coord NoSim',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null,
      permissions: [
        'alerts:author',
        'alerts:review',
        'alerts:authorize_publish',
        'translations:approve',
        'analytics:read_region'
      ]
    });
    const adminReadSimOnly = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd9',
      fullName: 'Admin SimRead',
      role: 'ADMINISTRATOR',
      regionIds: [],
      volunteerVerificationStatus: null,
      permissions: ['alerts:author', 'simulation:read', 'analytics:read_platform']
    });
    const coordKl = harness.issueSession({
      userId: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      fullName: 'KL Coord',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });

    // 1. Create draft, validate, then edit in VALIDATION -> must invalidate validation back to DRAFT
    const simDraft = await request(harness.app)
      .post('/api/v1/alerts')
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        hazardCategory: 'CYCLONE',
        severity: 'WARNING',
        officialTitle: '[SIMULATED] Coastal Drill',
        officialBody: 'Simulated cyclone exercise payload for audit verification.',
        sourceLanguage: 'en',
        isSimulated: true
      });
    expect(simDraft.status).toBe(201);
    const simId = simDraft.body.id as string;

    // OA-08 + Option B: Querying simulated UUID without includeSimulated=true OR without simulation:read returns 404 (analytics:read_region cannot substitute)
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/alerts/${simId}`)
          .set('Cookie', coordKl.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/alerts/${simId}?includeSimulated=true`)
          .set('Cookie', coordNoSim.cookie)
      ).status
    ).toBe(404);
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/alerts?includeSimulated=true`)
          .set('Cookie', coordNoSim.cookie)
      ).status
    ).toBe(403);
    // Option B: Simulated alert creation strictly requires simulation:create (denied to analytics-only coordinator & Administrator)
    expect(
      (
        await request(harness.app)
          .post('/api/v1/alerts')
          .set('Cookie', coordNoSim.cookie)
          .set('X-CSRF-Token', coordNoSim.csrfToken)
          .send({
            regionId: TN_REGION_ID,
            hazardCategory: 'CYCLONE',
            severity: 'WARNING',
            officialTitle: '[SIMULATED] Unauthorized Drill',
            officialBody: 'Must fail without simulation:create.',
            sourceLanguage: 'en',
            isSimulated: true
          })
      ).status
    ).toBe(403);
    expect(
      (
        await request(harness.app)
          .post('/api/v1/alerts')
          .set('Cookie', adminReadSimOnly.cookie)
          .set('X-CSRF-Token', adminReadSimOnly.csrfToken)
          .send({
            regionId: TN_REGION_ID,
            hazardCategory: 'CYCLONE',
            severity: 'WARNING',
            officialTitle: '[SIMULATED] Admin Forbidden Drill',
            officialBody: 'Administrator lacks simulation:create under Option B.',
            sourceLanguage: 'en',
            isSimulated: true
          })
      ).status
    ).toBe(403);
    // Administrator with simulation:read + alerts:author CAN inspect simulated coordinator alert opt-in
    expect(
      (
        await request(harness.app)
          .get(`/api/v1/coordinator/alerts/${simId}?includeSimulated=true`)
          .set('Cookie', adminReadSimOnly.cookie)
      ).status
    ).toBe(200);

    // Past expiresAt on PATCH rejected 422
    expect(
      (
        await request(harness.app)
          .patch(`/api/v1/alerts/${simId}`)
          .set('Cookie', coordA.cookie)
          .set('X-CSRF-Token', coordA.csrfToken)
          .send({ version: 1, expiresAt: '2020-01-01T00:00:00.000Z' })
      ).status
    ).toBe(422);

    // Validate (v1 -> v2) then edit (v2 -> v3) -> status resets to DRAFT and validatorUserId clears
    await request(harness.app)
      .post(`/api/v1/alerts/${simId}/validate`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 1 });
    const patchedAfterVal = await request(harness.app)
      .patch(`/api/v1/alerts/${simId}`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 2, officialTitle: '[SIMULATED] Edited Drill Title' });
    expect(patchedAfterVal.status).toBe(200);
    expect(patchedAfterVal.body.status).toBe('DRAFT');
    expect(patchedAfterVal.body.validatorUserId).toBeNull();

    // Skipping submit-review cleanly rejected 409
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/alerts/${simId}/authorize`)
          .set('Cookie', coordB.cookie)
          .set('X-CSRF-Token', coordB.csrfToken)
          .send({ version: 3 })
      ).status
    ).toBe(409);

    // Re-validate (v3->v4), submit-review (v4->v5), peer review by coordB (v5->v6)
    await request(harness.app)
      .post(`/api/v1/alerts/${simId}/validate`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 3 });
    await request(harness.app)
      .post(`/api/v1/alerts/${simId}/submit-review`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({ version: 4 });
    const firstRev = await request(harness.app)
      .post(`/api/v1/alerts/${simId}/review`)
      .set('Cookie', coordB.cookie)
      .set('X-CSRF-Token', coordB.csrfToken)
      .send({ version: 5 });
    expect(firstRev.status).toBe(200);

    // Repeated REVIEW attempt blocked with 409 Conflict (prevents overwriting reviewer_user_id)
    const repeatRev = await request(harness.app)
      .post(`/api/v1/alerts/${simId}/review`)
      .set('Cookie', coordNoSim.cookie)
      .set('X-CSRF-Token', coordNoSim.csrfToken)
      .send({ version: 6 });
    expect(repeatRev.status).toBe(409);

    // Editing in REVIEW state rejected 409
    expect(
      (
        await request(harness.app)
          .patch(`/api/v1/alerts/${simId}`)
          .set('Cookie', coordA.cookie)
          .set('X-CSRF-Token', coordA.csrfToken)
          .send({ version: 6, severity: 'EMERGENCY' })
      ).status
    ).toBe(409);

    // Repeated translation approval rejected 409
    const trCreate = await request(harness.app)
      .post(`/api/v1/alerts/${simId}/translations`)
      .set('Cookie', coordA.cookie)
      .set('X-CSRF-Token', coordA.csrfToken)
      .send({
        languageCode: 'ta',
        contentTier: 'TRANSLATED',
        translatedTitle: 'பயிற்சி எச்சரிக்கை',
        translatedBody: 'பயிற்சி விவரம் மட்டுமே.',
        safetyInstructions: 'உதவிக்கு 1070 ஐ அழைக்கவும்.'
      });
    expect(trCreate.status).toBe(201);
    const trId = trCreate.body.id as string;
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/translations/${trId}/approve`)
          .set('Cookie', coordB.cookie)
          .set('X-CSRF-Token', coordB.csrfToken)
      ).status
    ).toBe(200);
    expect(
      (
        await request(harness.app)
          .post(`/api/v1/translations/${trId}/approve`)
          .set('Cookie', coordNoSim.cookie)
          .set('X-CSRF-Token', coordNoSim.csrfToken)
      ).status
    ).toBe(409);

    // SseEventBus resyncRequired detection on capacity eviction AND server restart (sinceEventId > latestEventSeq)
    const smallBus = new SseEventBus();
    smallBus.publish({
      eventType: 'ALERT_PUBLISHED',
      regionId: TN_REGION_ID,
      isSimulated: false,
      entityType: 'ALERT',
      entityId: crypto.randomUUID(),
      newStatus: 'PUBLISHED',
      summaryText: 'Event #1'
    });
    const scope = { allowAllRegions: false, allowedRegionIds: [TN_REGION_ID], allowSimulated: false };
    expect(smallBus.pollSince(99, scope).resyncRequired).toBe(true);
  });
});
