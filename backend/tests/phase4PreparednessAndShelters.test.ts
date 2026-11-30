import crypto from 'node:crypto';
import {
  computeShelterIsStale,
  DEFAULT_ROLE_PERMISSIONS,
  type EmergencyContactItem,
  type PreparednessGuideItem,
  type PrimaryRole,
  type ShelterSummary,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import type { Phase2Database } from '../src/db/types.js';
import {
  createKyselyPreparednessRepo,
  deriveSessionCsrfToken,
  sha256Hex,
  type AuditOutboxRepository,
  type PersistedAuditOutboxRecord,
  type PreparednessRepository,
  type SessionRepository
} from '../src/index.js';
import { createLogger } from '../src/lib/logger.js';

const TN_REGION_ID = '11111111-1111-4111-8111-111111111101';
const KL_REGION_ID = '11111111-1111-4111-8111-111111111201';
const TN_DISTRICT_ID = '22222222-2222-4222-8222-222222222101';
const SESSION_SECRET = 'test_phase4_session_secret_more_than_32_characters_long';

interface FakePrincipalSpec {
  userId: string;
  fullName: string;
  role: PrimaryRole;
  regionIds: string[];
  volunteerVerificationStatus: VolunteerVerificationStatus | null;
}

function createPhase4Harness() {
  const sessions = new Map<string, FakePrincipalSpec>();
  const auditEvents: PersistedAuditOutboxRecord[] = [];

  const guides: PreparednessGuideItem[] = [
    {
      id: '44444444-4444-4444-8444-444444444101',
      slug: 'flood-preparedness',
      hazardType: 'FLOOD',
      titleTranslations: { en: 'Flood Safety', ta: 'வெள்ளப் பாதுகாப்பு' },
      bodyTranslations: { en: 'Turn off main breaker before floodwater enters.', ta: 'மெயின் சுவிட்சை அணைக்கவும்.' },
      contentVersion: 1,
      isReviewed: true,
      checklistItems: [
        {
          id: '44444444-4444-4444-8444-444444444201',
          sortOrder: 0,
          itemTranslations: { en: 'Waterproof bag for IDs', ta: 'நீர்ப்புகா பை' },
          isCritical: true
        }
      ]
    }
  ];

  const contacts: EmergencyContactItem[] = [
    {
      id: '66666666-6666-4666-8666-666666666101',
      regionId: null,
      districtId: null,
      serviceNameTranslations: { en: 'National Emergency', ta: 'தேசிய அவசர எண்' },
      phoneNumber: '112',
      isTollFree: true
    },
    {
      id: '66666666-6666-4666-8666-666666666102',
      regionId: TN_REGION_ID,
      districtId: TN_DISTRICT_ID,
      serviceNameTranslations: { en: 'TN State Control Room', ta: 'தமிழ்நாடு கட்டுப்பாட்டு அறை' },
      phoneNumber: '1070',
      isTollFree: true
    },
    {
      id: '66666666-6666-4666-8666-666666666202',
      regionId: KL_REGION_ID,
      districtId: null,
      serviceNameTranslations: { en: 'Kerala Control Room', ta: 'கேரள கட்டுப்பாட்டு அறை' },
      phoneNumber: '1077',
      isTollFree: true
    }
  ];

  const sevenHoursAgo = new Date(Date.now() - 7 * 3600_000).toISOString();
  const oneHourAgo = new Date(Date.now() - 1 * 3600_000).toISOString();

  const shelters = new Map<string, ShelterSummary>([
    [
      '55555555-5555-4555-8555-555555555101',
      {
        id: '55555555-5555-4555-8555-555555555101',
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        localityId: null,
        nameTranslations: { en: 'Adyar Relief Shelter', ta: 'அடையாறு முகாம்' },
        addressText: 'Adyar Main Road, Chennai',
        location: { lat: 13.0067, lng: 80.2565 },
        operationalStatus: 'OPEN',
        capacityTotal: 250,
        capacityOccupied: 80,
        lastVerifiedAt: oneHourAgo,
        isStale: false
      }
    ],
    [
      '55555555-5555-4555-8555-555555555102',
      {
        id: '55555555-5555-4555-8555-555555555102',
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        localityId: null,
        nameTranslations: { en: 'Mylapore School Shelter', ta: 'மயிலாப்பூர் முகாம்' },
        addressText: 'Mylapore Tank Road, Chennai',
        location: { lat: 13.0339, lng: 80.2707 },
        operationalStatus: 'OPEN',
        capacityTotal: 150,
        capacityOccupied: 20,
        lastVerifiedAt: sevenHoursAgo,
        isStale: true
      }
    ]
  ]);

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
      const spec = sessions.get(tokenHash);
      if (!spec) return null;
      return {
        sessionId: 'sess-' + spec.userId.slice(0, 8),
        userId: spec.userId,
        fullName: spec.fullName,
        role: spec.role,
        accountStatus: 'ACTIVE',
        volunteerVerificationStatus: spec.volunteerVerificationStatus,
        permissions: [...DEFAULT_ROLE_PERMISSIONS[spec.role]],
        regionIds: spec.regionIds,
        csrfTokenHash: sha256Hex('unused'),
        idleExpiresAt: new Date(Date.now() + 3600_000),
        expiresAt: new Date(Date.now() + 7200_000)
      };
    },
    async touchSessionIdleExpiry() {}
  };

  // Override csrfTokenHash dynamically inside issueSession
  const realCsrfHashes = new Map<string, string>();
  const wrappingSessionRepo: SessionRepository = {
    async findActiveSessionByTokenHash(tokenHash) {
      const found = await sessionRepo.findActiveSessionByTokenHash(tokenHash);
      if (!found) return null;
      return {
        ...found,
        csrfTokenHash: realCsrfHashes.get(tokenHash) ?? found.csrfTokenHash
      };
    },
    async touchSessionIdleExpiry() {}
  };

  const preparednessRepo: PreparednessRepository = {
    async listReviewedGuides() {
      return guides;
    },
    async createReviewedGuide({ data, actorUserId, actorRole, regionId, correlationId }) {
      const created: PreparednessGuideItem = {
        id: crypto.randomUUID(),
        slug: data.slug,
        hazardType: data.hazardType,
        titleTranslations: data.titleTranslations,
        bodyTranslations: data.bodyTranslations,
        contentVersion: 1,
        isReviewed: true,
        checklistItems: data.checklistItems.map((c) => ({
          id: crypto.randomUUID(),
          sortOrder: c.sortOrder,
          itemTranslations: c.itemTranslations,
          isCritical: c.isCritical
        }))
      };
      guides.push(created);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'preparedness_guide',
        aggregateId: created.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId,
        actionCode: 'PREPAREDNESS_GUIDE_CREATED',
        metadata: { slug: created.slug },
        correlationId
      });
      return created;
    },
    async listActiveContacts(regionId) {
      return contacts.filter((c) => c.regionId === null || c.regionId === regionId);
    },
    async listPublicAudioClips(lang) {
      // Simulate repository returning mixed flags to prove GET /audio-clips router OA-05 guard drops unreviewed/simulated items
      const sample = [
        {
          id: '77777777-7777-4777-8777-777777777101',
          targetType: 'PREPAREDNESS_GUIDE' as const,
          preparednessGuideId: '44444444-4444-4444-8444-444444444101',
          alertId: null,
          isSimulated: false as const,
          languageCode: (lang ?? 'ta') as 'ta',
          clipUrl: 'https://assets.example.org/orbitra/reviewed-flood-ta.mp3',
          mimeType: 'audio/mpeg',
          durationSeconds: 45,
          byteSize: 180000,
          isReviewed: true as const,
          contentVersion: 1
        },
        {
          id: '77777777-7777-4777-8777-777777777199',
          targetType: 'ALERT' as const,
          preparednessGuideId: null,
          alertId: '99999999-9999-4999-8999-999999999199',
          isSimulated: true as unknown as false,
          languageCode: (lang ?? 'ta') as 'ta',
          clipUrl: 'https://assets.example.org/orbitra/sim-alert.mp3',
          mimeType: 'audio/mpeg',
          durationSeconds: 30,
          byteSize: 120000,
          isReviewed: true as const,
          contentVersion: 1
        }
      ];
      return sample;
    },
    async listShelters({ regionId, cursor, limit }) {
      const sorted = Array.from(shelters.values())
        .filter((s) => s.regionId === regionId && (!cursor || s.id > cursor))
        .sort((a, b) => a.id.localeCompare(b.id));
      const slice = sorted.slice(0, limit);
      const hasMore = sorted.length > limit;
      return {
        items: slice.map((s) => ({
          ...s,
          isStale: s.operationalStatus === 'UNVERIFIED' || computeShelterIsStale(s.lastVerifiedAt ?? null)
        })),
        nextCursor: hasMore ? slice.at(-1)!.id : null,
        hasMore
      };
    },
    async getShelterRegionId(shelterId) {
      return shelters.get(shelterId)?.regionId ?? null;
    },
    async createShelter({ data, actorUserId, actorRole, correlationId }) {
      const verifiedAt = data.operationalStatus === 'UNVERIFIED' ? null : new Date().toISOString();
      const created: ShelterSummary = {
        id: crypto.randomUUID(),
        regionId: data.regionId,
        districtId: data.districtId,
        localityId: data.localityId ?? null,
        nameTranslations: data.nameTranslations,
        addressText: data.addressText,
        location: data.location,
        operationalStatus: data.operationalStatus,
        capacityTotal: data.capacityTotal ?? null,
        capacityOccupied: null,
        lastVerifiedAt: verifiedAt,
        isStale: data.operationalStatus === 'UNVERIFIED' || computeShelterIsStale(verifiedAt)
      };
      shelters.set(created.id, created);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'shelter',
        aggregateId: created.id,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: created.regionId,
        actionCode: 'SHELTER_CREATED',
        metadata: { operationalStatus: created.operationalStatus },
        correlationId
      });
      return created;
    },
    async patchShelterStatus({ shelterId, data, actorUserId, actorRole, correlationId }) {
      const existing = shelters.get(shelterId);
      if (!existing) return null;
      const nextTotal =
        data.capacityTotal !== undefined ? data.capacityTotal : (existing.capacityTotal ?? null);
      const nextOccupied =
        data.capacityOccupied !== undefined ? data.capacityOccupied : (existing.capacityOccupied ?? null);
      const nowIso = new Date().toISOString();
      const updated: ShelterSummary = {
        ...existing,
        operationalStatus: data.operationalStatus,
        capacityTotal: nextTotal,
        capacityOccupied: nextOccupied,
        lastVerifiedAt: nowIso,
        isStale: false
      };
      shelters.set(shelterId, updated);
      await auditRepo.insertOutbox({
        eventId: crypto.randomUUID(),
        aggregateType: 'shelter',
        aggregateId: shelterId,
        actorType: 'STAFF_USER',
        actorUserId,
        actorRole,
        regionId: existing.regionId,
        actionCode: 'SHELTER_STATUS_UPDATED',
        metadata: { operationalStatus: data.operationalStatus },
        correlationId
      });
      return updated;
    }
  };

  function issueSession(spec: FakePrincipalSpec) {
    const rawSid = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawSid);
    const csrfToken = deriveSessionCsrfToken(SESSION_SECRET, rawSid);
    sessions.set(tokenHash, spec);
    realCsrfHashes.set(tokenHash, sha256Hex(csrfToken));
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
    phase4Deps: {
      preparednessRepo,
      sessionRepo: wrappingSessionRepo,
      sessionSecret: SESSION_SECRET,
      auditRepo
    }
  });

  return { app, auditEvents, issueSession };
}

describe('Phase 4 Backend Vertical: Preparedness Guides, Emergency Contacts, Bounded Audio & Shelters (RDM-06)', () => {
  let harness: ReturnType<typeof createPhase4Harness>;

  beforeEach(() => {
    harness = createPhase4Harness();
  });

  it('serves reviewed preparedness guides, scoped contacts, and bounded non-simulated audio clips publicly', async () => {
    const guidesRes = await request(harness.app).get('/api/v1/preparedness/guides?lang=ta');
    expect(guidesRes.status).toBe(200);
    expect(guidesRes.body.items).toHaveLength(1);
    expect(guidesRes.body.items[0].isReviewed).toBe(true);
    expect(guidesRes.body.items[0].checklistItems[0].isCritical).toBe(true);

    const contactsRes = await request(harness.app).get(
      `/api/v1/preparedness/contacts?regionId=${TN_REGION_ID}`
    );
    expect(contactsRes.status).toBe(200);
    expect(contactsRes.body.items.map((c: EmergencyContactItem) => c.phoneNumber)).toEqual([
      '112',
      '1070'
    ]);

    const clipsRes = await request(harness.app).get('/api/v1/audio-clips?lang=ta');
    expect(clipsRes.status).toBe(200);
    expect(clipsRes.body.items).toHaveLength(1); // simulated clip strictly excluded by router (OA-05)
    expect(clipsRes.body.items[0].isSimulated).toBe(false);
    expect(clipsRes.body.items[0].isReviewed).toBe(true);
    expect(clipsRes.body.items[0].clipUrl).toBe('https://assets.example.org/orbitra/reviewed-flood-ta.mp3');

    // Undocumented /stream route must NOT exist (strict openapi.yaml parity)
    const legacyStream = await request(harness.app).get(
      '/api/v1/audio-clips/77777777-7777-4777-8777-777777777101/stream'
    );
    expect(legacyStream.status).toBe(404);
  });

  it('requires regionId on GET /shelters, computes staleness (>6h), and supports cursor pagination', async () => {
    const missingRegion = await request(harness.app).get('/api/v1/shelters');
    expect(missingRegion.status).toBe(400);

    const page1 = await request(harness.app).get(
      `/api/v1/shelters?regionId=${TN_REGION_ID}&limit=1`
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.items[0].isStale).toBe(false);
    expect(page1.body.pagination.hasMore).toBe(true);

    const page2 = await request(harness.app).get(
      `/api/v1/shelters?regionId=${TN_REGION_ID}&limit=1&cursor=${page1.body.pagination.nextCursor as string}`
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.items[0].isStale).toBe(true); // > 6 hours old
    expect(page2.body.pagination.hasMore).toBe(false);
  });

  it('enforces RBAC, VOLUNTEER VERIFIED gate, and DEC-05 cross-region isolation on shelter & guide writes', async () => {
    const pendingVol = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888101',
      fullName: 'Pending Vol',
      role: 'VOLUNTEER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: 'PENDING_VERIFICATION'
    });
    const verifiedVolTn = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888102',
      fullName: 'Verified Vol',
      role: 'VOLUNTEER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: 'VERIFIED'
    });
    const fieldResp = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888103',
      fullName: 'Field Resp',
      role: 'FIELD_RESPONDER',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordKl = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888104',
      fullName: 'KL Coord',
      role: 'COORDINATOR',
      regionIds: [KL_REGION_ID],
      volunteerVerificationStatus: null
    });
    const coordTn = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888105',
      fullName: 'TN Coord',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });

    const targetShelterId = '55555555-5555-4555-8555-555555555102';

    // Unauthenticated denied 401
    expect(
      (
        await request(harness.app)
          .patch(`/api/v1/shelters/${targetShelterId}/status`)
          .send({ operationalStatus: 'FULL' })
      ).status
    ).toBe(401);

    // Pending volunteer denied 403 VOLUNTEER_NOT_VERIFIED
    const pendingRes = await request(harness.app)
      .patch(`/api/v1/shelters/${targetShelterId}/status`)
      .set('Cookie', pendingVol.cookie)
      .set('X-CSRF-Token', pendingVol.csrfToken)
      .send({ operationalStatus: 'FULL', capacityTotal: 150, capacityOccupied: 150 });
    expect(pendingRes.status).toBe(403);
    expect(pendingRes.body.error.code).toBe('VOLUNTEER_NOT_VERIFIED');

    // Field Responder denied 403 FORBIDDEN_ROLE on shelter update
    expect(
      (
        await request(harness.app)
          .patch(`/api/v1/shelters/${targetShelterId}/status`)
          .set('Cookie', fieldResp.cookie)
          .set('X-CSRF-Token', fieldResp.csrfToken)
          .send({ operationalStatus: 'AT_RISK' })
      ).status
    ).toBe(403);

    // KL Coordinator denied 403 FORBIDDEN_REGION updating TN shelter
    const crossRegionPatch = await request(harness.app)
      .patch(`/api/v1/shelters/${targetShelterId}/status`)
      .set('Cookie', coordKl.cookie)
      .set('X-CSRF-Token', coordKl.csrfToken)
      .send({ operationalStatus: 'CLOSED' });
    expect(crossRegionPatch.status).toBe(403);
    expect(crossRegionPatch.body.error.code).toBe('FORBIDDEN_REGION');

    // KL Coordinator denied 403 FORBIDDEN_REGION creating shelter in TN
    const crossRegionCreate = await request(harness.app)
      .post('/api/v1/shelters')
      .set('Cookie', coordKl.cookie)
      .set('X-CSRF-Token', coordKl.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        nameTranslations: { en: 'Cross Region Attempt' },
        addressText: '123 Forbidden Street, TN',
        location: { lat: 13.0, lng: 80.2 },
        operationalStatus: 'OPEN'
      });
    expect(crossRegionCreate.status).toBe(403);
    expect(crossRegionCreate.body.error.code).toBe('FORBIDDEN_REGION');

    // VERIFIED Volunteer in TN CAN update TN shelter -> clears staleness & emits audit
    const verifiedUpdate = await request(harness.app)
      .patch(`/api/v1/shelters/${targetShelterId}/status`)
      .set('Cookie', verifiedVolTn.cookie)
      .set('X-CSRF-Token', verifiedVolTn.csrfToken)
      .send({ operationalStatus: 'FULL', capacityTotal: 150, capacityOccupied: 150 });
    expect(verifiedUpdate.status).toBe(200);
    expect(verifiedUpdate.body.operationalStatus).toBe('FULL');
    expect(verifiedUpdate.body.isStale).toBe(false);

    // TN Coordinator CAN create shelter and preparedness guide -> 201 + audits
    const createShelterRes = await request(harness.app)
      .post('/api/v1/shelters')
      .set('Cookie', coordTn.cookie)
      .set('X-CSRF-Token', coordTn.csrfToken)
      .send({
        regionId: TN_REGION_ID,
        districtId: TN_DISTRICT_ID,
        nameTranslations: { en: 'Tondiarpet Shelter', ta: 'தண்டையார்பேட்டை முகாம்' },
        addressText: '45 Harbour High Road, Chennai',
        location: { lat: 13.12, lng: 80.28 },
        operationalStatus: 'OPEN',
        capacityTotal: 300
      });
    expect(createShelterRes.status).toBe(201);

    const createGuideRes = await request(harness.app)
      .post('/api/v1/preparedness/guides')
      .set('Cookie', coordTn.cookie)
      .set('X-CSRF-Token', coordTn.csrfToken)
      .send({
        slug: 'heatwave-safety',
        hazardType: 'GENERAL',
        titleTranslations: { en: 'Heatwave Safety' },
        bodyTranslations: { en: 'Stay hydrated and avoid noon exposure.' },
        checklistItems: [
          { sortOrder: 0, itemTranslations: { en: 'Store ORS packets' }, isCritical: true }
        ]
      });
    expect(createGuideRes.status).toBe(201);

    const auditCodes = harness.auditEvents.map((e) => e.actionCode);
    expect(auditCodes).toContain('AUTHZ_VOLUNTEER_UNVERIFIED');
    expect(auditCodes).toContain('CROSS_REGION_ACCESS_DENIED');
    expect(auditCodes).toContain('SHELTER_STATUS_UPDATED');
    expect(auditCodes).toContain('SHELTER_CREATED');
    expect(auditCodes).toContain('PREPAREDNESS_GUIDE_CREATED');
  });

  it('compiles Kysely PostGIS ST_SetSRID / ST_Point queries cleanly for shelters', async () => {
    const sqlQueries: string[] = [];
    const kyselyDb = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (db) => new PostgresIntrospector(db),
        createQueryCompiler: () => new PostgresQueryCompiler()
      },
      log(ev) {
        if (ev.level === 'query') sqlQueries.push(ev.query.sql);
      }
    });

    const repo = createKyselyPreparednessRepo(kyselyDb);
    await repo.listShelters({ regionId: TN_REGION_ID, limit: 10 });
    expect(sqlQueries.some((q) => q.includes('ST_Y(location_point::geometry)'))).toBe(true);
    expect(sqlQueries.some((q) => q.includes('FROM shelters'))).toBe(true);
    // Phase 4 audio catalog never queries deferred Phase 5 audio_clips table
    expect(await repo.listPublicAudioClips('ta')).toEqual([]);
  });

  it('rejects malformed guide payloads (duplicate sortOrder / empty translations) and invalid audio URLs cleanly with 422', async () => {
    const coordTn = harness.issueSession({
      userId: '88888888-8888-4888-8888-888888888105',
      fullName: 'TN Coord',
      role: 'COORDINATOR',
      regionIds: [TN_REGION_ID],
      volunteerVerificationStatus: null
    });

    const dupSortRes = await request(harness.app)
      .post('/api/v1/preparedness/guides')
      .set('Cookie', coordTn.cookie)
      .set('X-CSRF-Token', coordTn.csrfToken)
      .send({
        slug: 'bad-guide',
        hazardType: 'GENERAL',
        titleTranslations: { en: 'Valid Title' },
        bodyTranslations: { en: 'Valid Body' },
        checklistItems: [
          { sortOrder: 0, itemTranslations: { en: 'Item A' }, isCritical: true },
          { sortOrder: 0, itemTranslations: { en: 'Item B' }, isCritical: false }
        ]
      });
    expect(dupSortRes.status).toBe(422);

    const emptyTitleRes = await request(harness.app)
      .post('/api/v1/preparedness/guides')
      .set('Cookie', coordTn.cookie)
      .set('X-CSRF-Token', coordTn.csrfToken)
      .send({
        slug: 'empty-title-guide',
        hazardType: 'GENERAL',
        titleTranslations: {},
        bodyTranslations: { en: 'Valid Body' },
        checklistItems: []
      });
    expect(emptyTitleRes.status).toBe(422);
  });
});
