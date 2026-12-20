import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_PERMISSIONS,
  ErrorEnvelopeSchema,
  type DistrictSummary,
  type PrimaryRole,
  type RegionSummary,
  type VolunteerProfileResponse
} from '@orbitra/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import type {
  AuditOutboxRepository,
  AuthRepository,
  AuthUserRecord,
  AuthenticatedPrincipal,
  PersistedAuditOutboxRecord,
  RegionsRepository,
  SessionRepository
} from '../src/index.js';
import {
  createKyselyAuthRepo,
  createKyselyRegionsRepo,
  generateGuestReferenceCode,
  generateGuestTrackingSecret,
  hashGuestTrackingSecret,
  hashPasswordArgon2id,
  resolveAuthorizedStreamScope,
  verifyGuestTrackingSecret
} from '../src/index.js';
import type { Phase2Database } from '../src/db/types.js';
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';

const REGION_TN_ID = '11111111-1111-4111-8111-111111111111';
const REGION_KL_ID = '22222222-2222-4222-8222-222222222222';
const DISTRICT_CHN_ID = '33333333-3333-4333-8333-333333333333';
const SESSION_SECRET = 'test_session_secret_with_more_than_32_characters_for_orbitra';
const GUEST_HMAC_KEY = 'test_guest_hmac_key_with_more_than_32_characters_for_orbitra';

interface MemorySessionRecord {
  sessionId: string;
  userId: string;
  tokenHash: string;
  csrfTokenHash: string;
  idleExpiresAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

function createInMemoryPhase3Harness() {
  const users = new Map<string, AuthUserRecord>();
  const sessions = new Map<string, MemorySessionRecord>();
  const resetTokens = new Map<string, { userId: string; expiresAt: Date; used: boolean }>();
  const volunteerProfiles = new Map<string, VolunteerProfileResponse>();
  const regions = new Map<string, RegionSummary>([
    [
      REGION_TN_ID,
      {
        id: REGION_TN_ID,
        code: 'TN',
        nameEn: 'Tamil Nadu',
        nameTranslations: { en: 'Tamil Nadu', ta: 'தமிழ்நாடு' },
        isActive: true
      }
    ],
    [
      REGION_KL_ID,
      {
        id: REGION_KL_ID,
        code: 'KL',
        nameEn: 'Kerala',
        nameTranslations: { en: 'Kerala', ta: 'கேரளா' },
        isActive: true
      }
    ]
  ]);
  const districts = new Map<string, DistrictSummary[]>([
    [
      REGION_TN_ID,
      [
        {
          id: DISTRICT_CHN_ID,
          regionId: REGION_TN_ID,
          code: 'TN-CHN-DEMO',
          nameEn: 'Chennai (Demo Synthetic)',
          nameTranslations: { en: 'Chennai (Demo Synthetic)', ta: 'சென்னை (மாதிரி)' },
          isActive: true
        }
      ]
    ]
  ]);
  const issuedResetTokens: Array<{ userId: string; resetToken: string }> = [];

  const authRepo: AuthRepository = {
    async findUserByIdentifier(identifier) {
      const normalized = identifier.trim().toLowerCase();
      for (const user of users.values()) {
        if (
          user.email?.toLowerCase() === normalized ||
          user.phone?.toLowerCase() === normalized
        ) {
          return { ...user };
        }
      }
      return null;
    },
    async recordFailedLoginAttempt(userId, newCount, lockedUntil) {
      const user = users.get(userId);
      if (user) {
        user.failedLoginCount = newCount;
        user.lockedUntil = lockedUntil;
      }
    },
    async recordSuccessfulLoginAndCreateSession(input) {
      const user = users.get(input.userId);
      if (user) {
        user.failedLoginCount = 0;
        user.lockedUntil = null;
      }
      sessions.set(input.tokenHash, {
        sessionId: crypto.randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        csrfTokenHash: input.csrfTokenHash,
        idleExpiresAt: input.idleExpiresAt,
        expiresAt: input.expiresAt,
        revokedAt: null
      });
    },
    async revokeSessionByTokenHash(input) {
      const rec = sessions.get(input.tokenHash);
      if (rec) {
        rec.revokedAt = new Date();
      }
    },
    async createPasswordResetToken(input) {
      resetTokens.set(input.tokenHash, {
        userId: input.userId,
        expiresAt: input.expiresAt,
        used: false
      });
    },
    async consumePasswordResetTokenAndUpdatePassword(input) {
      const token = resetTokens.get(input.tokenHash);
      if (!token || token.used || token.expiresAt.getTime() <= Date.now()) {
        return null;
      }
      token.used = true;
      const user = users.get(token.userId);
      if (!user) return null;
      user.passwordHash = input.newPasswordHash;
      user.failedLoginCount = 0;
      user.lockedUntil = null;
      for (const sess of sessions.values()) {
        if (sess.userId === user.id && sess.revokedAt === null) {
          sess.revokedAt = new Date();
        }
      }
      return { userId: user.id };
    },
    async registerVolunteer(input) {
      const userId = crypto.randomUUID();
      const rec: AuthUserRecord = {
        id: userId,
        email: input.email,
        phone: input.phone,
        passwordHash: input.passwordHash,
        fullName: input.fullName,
        accountStatus: 'ACTIVE',
        failedLoginCount: 0,
        lockedUntil: null,
        role: 'VOLUNTEER',
        permissions: [...DEFAULT_ROLE_PERMISSIONS.VOLUNTEER],
        regionIds: [input.regionId],
        volunteerVerificationStatus: 'PENDING_VERIFICATION'
      };
      users.set(userId, rec);
      const profile: VolunteerProfileResponse = {
        userId,
        fullName: input.fullName,
        regionId: input.regionId,
        verificationStatus: 'PENDING_VERIFICATION',
        availabilityStatus: 'UNAVAILABLE',
        skills: [...input.skills]
      };
      volunteerProfiles.set(userId, profile);
      return profile;
    },
    async getVolunteerProfile(userId) {
      return volunteerProfiles.get(userId) ?? null;
    },
    async patchVolunteerProfile(input) {
      const existing = volunteerProfiles.get(input.userId);
      if (!existing) return null;
      const updated: VolunteerProfileResponse = {
        ...existing,
        skills: input.skills ?? existing.skills,
        availabilityStatus: input.availabilityStatus ?? existing.availabilityStatus
      };
      volunteerProfiles.set(input.userId, updated);
      return updated;
    },
    async listVerifiedVolunteerOpportunities(regionIds) {
      return regionIds.map((regionId) => ({
        id: crypto.randomUUID(),
        regionId,
        title: `Flood Relief Intake Support (${regionId.slice(0, 4)})`,
        requiredSkills: ['FIRST_AID'],
        status: 'OPEN'
      }));
    },
    async getVolunteerRegionId(userId) {
      return volunteerProfiles.get(userId)?.regionId ?? null;
    },
    async verifyVolunteerLifecycle(input) {
      const profile = volunteerProfiles.get(input.targetUserId);
      const user = users.get(input.targetUserId);
      if (!profile || !user) return null;
      user.volunteerVerificationStatus = input.targetStatus;
      const updated: VolunteerProfileResponse = {
        ...profile,
        verificationStatus: input.targetStatus
      };
      volunteerProfiles.set(input.targetUserId, updated);
      return updated;
    }
  };

  const sessionRepo: SessionRepository = {
    async findActiveSessionByTokenHash(tokenHash) {
      const rec = sessions.get(tokenHash);
      if (!rec || rec.revokedAt !== null) return null;
      const now = Date.now();
      if (rec.idleExpiresAt.getTime() <= now || rec.expiresAt.getTime() <= now) return null;
      const user = users.get(rec.userId);
      if (!user) return null;
      return {
        sessionId: rec.sessionId,
        userId: user.id,
        fullName: user.fullName,
        role: user.role,
        accountStatus: user.accountStatus,
        volunteerVerificationStatus: user.volunteerVerificationStatus,
        permissions: user.permissions,
        regionIds: user.regionIds,
        csrfTokenHash: rec.csrfTokenHash,
        idleExpiresAt: rec.idleExpiresAt,
        expiresAt: rec.expiresAt
      };
    },
    async touchSessionIdleExpiry(sessionId, newIdleExpiresAt) {
      for (const rec of sessions.values()) {
        if (rec.sessionId === sessionId) {
          rec.idleExpiresAt = newIdleExpiresAt;
        }
      }
    }
  };

  const regionsRepo: RegionsRepository = {
    async listActiveRegions() {
      return Array.from(regions.values()).filter((r) => r.isActive);
    },
    async getRegionById(regionId) {
      return regions.get(regionId) ?? null;
    },
    async listDistrictsByRegion(regionId) {
      if (!regions.has(regionId)) return null;
      return districts.get(regionId) ?? [];
    },
    async listLocalitiesByDistrict(regionId, districtId) {
      const regDistricts = districts.get(regionId);
      if (!regDistricts || !regDistricts.some((d) => d.id === districtId)) return null;
      return [];
    },
    async createRegion(input) {
      const created: RegionSummary = {
        id: crypto.randomUUID(),
        code: input.data.code,
        nameEn: input.data.nameEn,
        nameTranslations: input.data.nameTranslations ?? { en: input.data.nameEn },
        isActive: true
      };
      regions.set(created.id, created);
      return created;
    },
    async patchRegion(input) {
      const existing = regions.get(input.regionId);
      if (!existing) return null;
      const updated: RegionSummary = {
        ...existing,
        nameEn: input.data.nameEn ?? existing.nameEn,
        nameTranslations: input.data.nameTranslations ?? existing.nameTranslations,
        isActive: input.data.isActive ?? existing.isActive
      };
      regions.set(updated.id, updated);
      return updated;
    },
    async findContainingJurisdiction() {
      return { regionId: REGION_TN_ID, districtId: DISTRICT_CHN_ID };
    }
  };

  const auditEvents: PersistedAuditOutboxRecord[] = [];
  const auditRepo: AuditOutboxRepository = {
    async insertOutbox(rec) {
      const created: PersistedAuditOutboxRecord = {
        ...rec,
        id: String(auditEvents.length + 1),
        processedAt: null,
        attempts: 0,
        lastError: null,
        createdAt: new Date()
      };
      auditEvents.push(created);
      return created;
    },
    async claimUnprocessedBatch() {
      return [];
    },
    async insertAuditLogFromOutbox() {},
    async markOutboxProcessed() {},
    async markOutboxFailed() {}
  };

  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET }),
    logger: createLogger({ level: 'silent' }),
    readinessDeps: {
      checkDatabase: async () => true,
      checkPostgis: async () => true,
      checkWorker: async () => 'OK'
    },
    phase3Deps: {
      authRepo,
      sessionRepo,
      regionsRepo,
      auditRepo,
      sessionSecret: SESSION_SECRET,
      onPasswordResetTokenIssued: (userId, resetToken) => {
        issuedResetTokens.push({ userId, resetToken });
      }
    }
  });

  async function seedUser(params: {
    id?: string;
    email: string;
    phone: string;
    password: string;
    fullName: string;
    role: PrimaryRole;
    regionIds: string[];
    accountStatus?: 'ACTIVE' | 'SUSPENDED';
  }): Promise<AuthUserRecord> {
    const id = params.id ?? crypto.randomUUID();
    const record: AuthUserRecord = {
      id,
      email: params.email,
      phone: params.phone,
      passwordHash: await hashPasswordArgon2id(params.password),
      fullName: params.fullName,
      accountStatus: params.accountStatus ?? 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      role: params.role,
      permissions: [...DEFAULT_ROLE_PERMISSIONS[params.role]],
      regionIds: params.regionIds,
      volunteerVerificationStatus: params.role === 'VOLUNTEER' ? 'PENDING_VERIFICATION' : null
    };
    users.set(id, record);
    return record;
  }

  return { app, users, sessions, issuedResetTokens, auditEvents, seedUser };
}

function extractOrbCookie(setCookieHeader: string[] | string | undefined): string {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const orb = arr.find((c) => c.startsWith('orb_sid='));
  if (!orb) throw new Error('Missing orb_sid cookie');
  return orb.split(';')[0]!;
}

describe('Phase 3 Authentication, Password Recovery, CSRF, 7-Dimension RBAC, Regions & Volunteer Lifecycle', () => {
  let harness: ReturnType<typeof createInMemoryPhase3Harness>;

  beforeEach(() => {
    harness = createInMemoryPhase3Harness();
  });

  it('enforces Argon2id login, HttpOnly cookie, session validation, CSRF enforcement, and logout revocation', async () => {
    await harness.seedUser({
      email: 'coord-tn@orbitra.org',
      phone: '+919000000001',
      password: 'CorrectPassword#123',
      fullName: 'Meenakshi Coordinator',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID]
    });

    // Wrong password returns 401 Envelope
    const badRes = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord-tn@orbitra.org', password: 'WrongPassword#999' });
    expect(badRes.status).toBe(401);
    expect(ErrorEnvelopeSchema.safeParse(badRes.body).success).toBe(true);

    // Valid login sets HttpOnly cookie and returns CSRF token
    const loginRes = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord-tn@orbitra.org', password: 'CorrectPassword#123' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.role).toBe('COORDINATOR');
    expect(loginRes.body.regionIds).toEqual([REGION_TN_ID]);
    expect(typeof loginRes.body.csrfToken).toBe('string');

    const rawSetCookies = loginRes.headers['set-cookie'] as string[];
    expect(rawSetCookies[0]).toContain('HttpOnly');
    expect(rawSetCookies[0]).toContain('SameSite=Lax');
    const cookie = extractOrbCookie(rawSetCookies);

    // GET /auth/session succeeds with cookie
    const sessRes = await request(harness.app)
      .get('/api/v1/auth/session')
      .set('Cookie', cookie);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.csrfToken).toBe(loginRes.body.csrfToken);

    // POST /auth/logout WITHOUT CSRF token fails 403
    const noCsrfLogout = await request(harness.app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie);
    expect(noCsrfLogout.status).toBe(403);
    expect(noCsrfLogout.body.error.code).toBe('CSRF_INVALID');

    // POST /auth/logout WITH CSRF token succeeds 204 and revokes session
    const logoutRes = await request(harness.app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', loginRes.body.csrfToken as string);
    expect(logoutRes.status).toBe(204);

    const afterLogoutRes = await request(harness.app)
      .get('/api/v1/auth/session')
      .set('Cookie', cookie);
    expect(afterLogoutRes.status).toBe(401);
  });

  it('locks account for 15 minutes after 5 failed attempts and blocks suspended accounts', async () => {
    await harness.seedUser({
      email: 'lockout@orbitra.org',
      phone: '+919000000002',
      password: 'ValidPassword#123',
      fullName: 'Responder Lockout',
      role: 'FIELD_RESPONDER',
      regionIds: [REGION_TN_ID]
    });

    for (let i = 0; i < 4; i += 1) {
      const r = await request(harness.app)
        .post('/api/v1/auth/login')
        .send({ identifier: 'lockout@orbitra.org', password: 'BadPassword!' });
      expect(r.status).toBe(401);
    }

    // 5th attempt triggers 429 lockout & AUTH_ACCOUNT_LOCKED audit event
    const fifth = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'lockout@orbitra.org', password: 'BadPassword!' });
    expect(fifth.status).toBe(429);
    expect(fifth.body.error.retryable).toBe(true);
    expect(harness.auditEvents.map((e) => e.actionCode)).toContain('AUTH_ACCOUNT_LOCKED');

    // Even valid password rejected while locked out
    const duringLock = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'lockout@orbitra.org', password: 'ValidPassword#123' });
    expect(duringLock.status).toBe(429);

    // Suspended user denied
    await harness.seedUser({
      email: 'suspended@orbitra.org',
      phone: '+919000000003',
      password: 'ValidPassword#123',
      fullName: 'Suspended User',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID],
      accountStatus: 'SUSPENDED'
    });
    const suspRes = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'suspended@orbitra.org', password: 'ValidPassword#123' });
    expect(suspRes.status).toBe(401);
  });

  it('provides anti-enumeration password forgot (202), single-use reset, and revokes all active sessions', async () => {
    const user = await harness.seedUser({
      email: 'resetme@orbitra.org',
      phone: '+919000000004',
      password: 'OldPassword#123',
      fullName: 'Reset Target',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID]
    });

    const loginRes = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'resetme@orbitra.org', password: 'OldPassword#123' });
    const oldCookie = extractOrbCookie(loginRes.headers['set-cookie']);

    // Non-existent account returns IDENTICAL 202 anti-enumeration status
    const unknownForgot = await request(harness.app)
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: 'nonexistent@orbitra.org' });
    expect(unknownForgot.status).toBe(202);

    const knownForgot = await request(harness.app)
      .post('/api/v1/auth/password/forgot')
      .send({ identifier: 'resetme@orbitra.org' });
    expect(knownForgot.status).toBe(202);
    expect(harness.issuedResetTokens).toHaveLength(1);
    const resetToken = harness.issuedResetTokens[0]!.resetToken;
    expect(harness.issuedResetTokens[0]!.userId).toBe(user.id);

    // Reset consumes single-use token & revokes existing active session
    const resetRes = await request(harness.app)
      .post('/api/v1/auth/password/reset')
      .send({ resetToken, newPassword: 'BrandNewPassword#456' });
    expect(resetRes.status).toBe(200);

    // Replay reset token fails 400
    const replayRes = await request(harness.app)
      .post('/api/v1/auth/password/reset')
      .send({ resetToken, newPassword: 'AnotherPassword#789' });
    expect(replayRes.status).toBe(400);

    // Previous session was revoked
    const oldSessRes = await request(harness.app)
      .get('/api/v1/auth/session')
      .set('Cookie', oldCookie);
    expect(oldSessRes.status).toBe(401);

    // Login succeeds with new password
    const newLoginRes = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'resetme@orbitra.org', password: 'BrandNewPassword#456' });
    expect(newLoginRes.status).toBe(200);
  });

  it('enforces volunteer PENDING_VERIFICATION gate, self-patch restrictions, cross-region isolation, and coordinator verification', async () => {
    await harness.seedUser({
      email: 'coord-tn@orbitra.org',
      phone: '+919000000010',
      password: 'CoordPassword#123',
      fullName: 'TN Coordinator',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID]
    });
    await harness.seedUser({
      email: 'coord-kl@orbitra.org',
      phone: '+919000000011',
      password: 'CoordPassword#123',
      fullName: 'KL Coordinator',
      role: 'COORDINATOR',
      regionIds: [REGION_KL_ID]
    });

    // Self-register Volunteer in TN
    const regRes = await request(harness.app).post('/api/v1/volunteers/register').send({
      fullName: 'Arjun Volunteer',
      phone: '+919876543210',
      email: 'arjun@orbitra.org',
      password: 'VolunteerPass#123',
      regionId: REGION_TN_ID,
      skills: ['FIRST_AID', 'BOAT_RESCUE']
    });
    expect(regRes.status).toBe(201);
    expect(regRes.body.verificationStatus).toBe('PENDING_VERIFICATION');
    const volunteerUserId = regRes.body.userId as string;

    // Login as Volunteer
    const volLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'arjun@orbitra.org', password: 'VolunteerPass#123' });
    expect(volLogin.status).toBe(200);
    const volCookie = extractOrbCookie(volLogin.headers['set-cookie']);
    const volCsrf = volLogin.body.csrfToken as string;

    // Volunteer CAN read & patch own skills/availability
    const meRes = await request(harness.app).get('/api/v1/volunteers/me').set('Cookie', volCookie);
    expect(meRes.status).toBe(200);

    const patchOk = await request(harness.app)
      .patch('/api/v1/volunteers/me')
      .set('Cookie', volCookie)
      .set('X-CSRF-Token', volCsrf)
      .send({ availabilityStatus: 'AVAILABLE' });
    expect(patchOk.status).toBe(200);
    expect(patchOk.body.availabilityStatus).toBe('AVAILABLE');

    // Volunteer CANNOT self-tamper verificationStatus (.strict() schema rejects)
    const tamperPatch = await request(harness.app)
      .patch('/api/v1/volunteers/me')
      .set('Cookie', volCookie)
      .set('X-CSRF-Token', volCsrf)
      .send({ verificationStatus: 'VERIFIED' });
    expect(tamperPatch.status).toBe(422);

    // Unverified volunteer MUST be blocked from operational opportunities (403 VOLUNTEER_NOT_VERIFIED)
    const oppPending = await request(harness.app)
      .get('/api/v1/volunteers/opportunities')
      .set('Cookie', volCookie);
    expect(oppPending.status).toBe(403);
    expect(oppPending.body.error.code).toBe('VOLUNTEER_NOT_VERIFIED');
    expect(harness.auditEvents.map((e) => e.actionCode)).toContain('AUTHZ_VOLUNTEER_UNVERIFIED');

    // Stream scoping foundation also rejects unverified volunteer
    const principal: AuthenticatedPrincipal = {
      sessionId: 'sess-1',
      userId: volunteerUserId,
      fullName: 'Arjun Volunteer',
      role: 'VOLUNTEER',
      accountStatus: 'ACTIVE',
      volunteerVerificationStatus: 'PENDING_VERIFICATION',
      permissions: DEFAULT_ROLE_PERMISSIONS.VOLUNTEER,
      regionIds: [REGION_TN_ID],
      csrfTokenHash: 'x',
      idleExpiresAt: new Date(Date.now() + 60_000),
      expiresAt: new Date(Date.now() + 60_000),
      rawSessionToken: 'raw'
    };
    expect(() => resolveAuthorizedStreamScope(principal)).toThrow();

    // Volunteer CANNOT verify themselves
    const selfVerify = await request(harness.app)
      .post(`/api/v1/coordinator/volunteers/${volunteerUserId}/verify`)
      .set('Cookie', volCookie)
      .set('X-CSRF-Token', volCsrf)
      .send({ targetStatus: 'VERIFIED' });
    expect(selfVerify.status).toBe(403);

    // KL Coordinator CANNOT verify TN volunteer (DEC-05 region boundary: 403 FORBIDDEN_REGION)
    const klLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord-kl@orbitra.org', password: 'CoordPassword#123' });
    const crossRegionVerify = await request(harness.app)
      .post(`/api/v1/coordinator/volunteers/${volunteerUserId}/verify`)
      .set('Cookie', extractOrbCookie(klLogin.headers['set-cookie']))
      .set('X-CSRF-Token', klLogin.body.csrfToken as string)
      .send({ targetStatus: 'VERIFIED', reviewNotes: 'Out of region attempt' });
    expect(crossRegionVerify.status).toBe(403);
    expect(crossRegionVerify.body.error.code).toBe('FORBIDDEN_REGION');
    expect(harness.auditEvents.map((e) => e.actionCode)).toContain('CROSS_REGION_ACCESS_DENIED');

    // TN Coordinator CAN verify TN volunteer -> VERIFIED
    const tnLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord-tn@orbitra.org', password: 'CoordPassword#123' });
    const verifyOk = await request(harness.app)
      .post(`/api/v1/coordinator/volunteers/${volunteerUserId}/verify`)
      .set('Cookie', extractOrbCookie(tnLogin.headers['set-cookie']))
      .set('X-CSRF-Token', tnLogin.body.csrfToken as string)
      .send({ targetStatus: 'VERIFIED', reviewNotes: 'ID & first-aid cert checked' });
    expect(verifyOk.status).toBe(200);
    expect(verifyOk.body.verificationStatus).toBe('VERIFIED');

    // Verified volunteer CAN now access operational opportunities AND stream scope
    const oppVerified = await request(harness.app)
      .get('/api/v1/volunteers/opportunities')
      .set('Cookie', volCookie);
    expect(oppVerified.status).toBe(200);
    expect(oppVerified.body.items).toHaveLength(1);
    expect(
      resolveAuthorizedStreamScope({
        ...principal,
        volunteerVerificationStatus: 'VERIFIED'
      }).allowedRegionIds
    ).toEqual([REGION_TN_ID]);
  });

  it('enforces public region reads and ADMINISTRATOR-only region mutations', async () => {
    await harness.seedUser({
      email: 'coord@orbitra.org',
      phone: '+919000000020',
      password: 'CoordPassword#123',
      fullName: 'Coordinator',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID]
    });
    await harness.seedUser({
      email: 'admin@orbitra.org',
      phone: '+919000000021',
      password: 'AdminPassword#123',
      fullName: 'System Admin',
      role: 'ADMINISTRATOR',
      regionIds: [REGION_TN_ID]
    });

    // Public anonymous reads allowed
    const listRes = await request(harness.app).get('/api/v1/regions');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(2);

    const districtsRes = await request(harness.app).get(`/api/v1/regions/${REGION_TN_ID}/districts`);
    expect(districtsRes.status).toBe(200);
    expect(districtsRes.body.items[0].code).toBe('TN-CHN-DEMO');

    // Coordinator cannot create or patch region (403)
    const coordLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord@orbitra.org', password: 'CoordPassword#123' });
    const coordCreate = await request(harness.app)
      .post('/api/v1/regions')
      .set('Cookie', extractOrbCookie(coordLogin.headers['set-cookie']))
      .set('X-CSRF-Token', coordLogin.body.csrfToken as string)
      .send({ code: 'KA', nameEn: 'Karnataka', nameTranslations: { en: 'Karnataka', kn: 'ಕರ್ನಾಟಕ' } });
    expect(coordCreate.status).toBe(403);

    // Administrator can create & patch region
    const adminLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'admin@orbitra.org', password: 'AdminPassword#123' });
    const adminCookie = extractOrbCookie(adminLogin.headers['set-cookie']);
    const adminCsrf = adminLogin.body.csrfToken as string;

    const adminCreate = await request(harness.app)
      .post('/api/v1/regions')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ code: 'KA', nameEn: 'Karnataka', nameTranslations: { en: 'Karnataka', kn: 'ಕರ್ನಾಟಕ' } });
    expect(adminCreate.status).toBe(201);
    expect(adminCreate.body.code).toBe('KA');

    const adminPatch = await request(harness.app)
      .patch(`/api/v1/regions/${adminCreate.body.id as string}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ isActive: false });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.isActive).toBe(false);
  });

  it('generates 192-bit CSPRNG guest tokens, non-sequential ORB-<REGION>-<8> reference codes, and constant-time HMAC verification', () => {
    const secret = generateGuestTrackingSecret();
    expect(Buffer.from(secret, 'base64url').length).toBe(24); // 192 bits

    const digest = hashGuestTrackingSecret(secret, GUEST_HMAC_KEY);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toBe(secret);
    expect(verifyGuestTrackingSecret(secret, digest, GUEST_HMAC_KEY)).toBe(true);
    expect(verifyGuestTrackingSecret(`${secret}x`, digest, GUEST_HMAC_KEY)).toBe(false);

    const code1 = generateGuestReferenceCode('tn');
    const code2 = generateGuestReferenceCode('tn');
    expect(code1).toMatch(/^ORB-TN-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    expect(code1).not.toBe(code2);
  });

  it('records security denial audit events, blocks FIELD_RESPONDER from volunteer/region admin routes, and revokes access immediately on suspension', async () => {
    await harness.seedUser({
      email: 'responder@orbitra.org',
      phone: '+919000000030',
      password: 'ResponderPass#123',
      fullName: 'Field Responder',
      role: 'FIELD_RESPONDER',
      regionIds: [REGION_TN_ID]
    });
    await harness.seedUser({
      email: 'coord-tn-audit@orbitra.org',
      phone: '+919000000031',
      password: 'CoordPassword#123',
      fullName: 'TN Coordinator',
      role: 'COORDINATOR',
      regionIds: [REGION_TN_ID]
    });

    // Unauthenticated call -> 401 + AUTH_UNAUTHENTICATED_DENIED audit
    const unauth = await request(harness.app).get('/api/v1/volunteers/me');
    expect(unauth.status).toBe(401);

    // Failed login -> AUTH_LOGIN_FAILED audit
    await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'responder@orbitra.org', password: 'WrongPassword!' });

    // Field Responder login & denial matrix
    const respLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'responder@orbitra.org', password: 'ResponderPass#123' });
    expect(respLogin.status).toBe(200);
    const respCookie = extractOrbCookie(respLogin.headers['set-cookie']);
    const respCsrf = respLogin.body.csrfToken as string;

    expect((await request(harness.app).get('/api/v1/volunteers/me').set('Cookie', respCookie)).status).toBe(403);
    expect((await request(harness.app).get('/api/v1/volunteers/opportunities').set('Cookie', respCookie)).status).toBe(403);
    expect(
      (
        await request(harness.app)
          .post('/api/v1/regions')
          .set('Cookie', respCookie)
          .set('X-CSRF-Token', respCsrf)
          .send({ code: 'AP', nameEn: 'Andhra Pradesh', nameTranslations: { en: 'Andhra Pradesh' } })
      ).status
    ).toBe(403);

    // Register & verify then SUSPEND volunteer to confirm immediate active-session revocation
    const regRes = await request(harness.app).post('/api/v1/volunteers/register').send({
      fullName: 'Live Revoke Vol',
      phone: '+919876543299',
      email: 'revokeme@orbitra.org',
      password: 'VolunteerPass#123',
      regionId: REGION_TN_ID,
      skills: ['FIRST_AID']
    });
    const volId = regRes.body.userId as string;

    const coordLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'coord-tn-audit@orbitra.org', password: 'CoordPassword#123' });
    const coordCookie = extractOrbCookie(coordLogin.headers['set-cookie']);
    const coordCsrf = coordLogin.body.csrfToken as string;

    await request(harness.app)
      .post(`/api/v1/coordinator/volunteers/${volId}/verify`)
      .set('Cookie', coordCookie)
      .set('X-CSRF-Token', coordCsrf)
      .send({ targetStatus: 'VERIFIED' });

    const volLogin = await request(harness.app)
      .post('/api/v1/auth/login')
      .send({ identifier: 'revokeme@orbitra.org', password: 'VolunteerPass#123' });
    const volCookie = extractOrbCookie(volLogin.headers['set-cookie']);

    expect((await request(harness.app).get('/api/v1/volunteers/opportunities').set('Cookie', volCookie)).status).toBe(200);

    // Coordinator suspends volunteer -> existing active session immediately rejected (403 VOLUNTEER_NOT_VERIFIED)
    const suspendRes = await request(harness.app)
      .post(`/api/v1/coordinator/volunteers/${volId}/verify`)
      .set('Cookie', coordCookie)
      .set('X-CSRF-Token', coordCsrf)
      .send({ targetStatus: 'SUSPENDED', reviewNotes: 'Policy violation test' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.verificationStatus).toBe('SUSPENDED');

    const oppAfterSuspend = await request(harness.app)
      .get('/api/v1/volunteers/opportunities')
      .set('Cookie', volCookie);
    expect(oppAfterSuspend.status).toBe(403);
    expect(oppAfterSuspend.body.error.code).toBe('VOLUNTEER_NOT_VERIFIED');

    const codes = harness.auditEvents.map((e) => e.actionCode);
    expect(codes).toContain('AUTH_UNAUTHENTICATED_DENIED');
    expect(codes).toContain('AUTH_LOGIN_FAILED');
    expect(codes).toContain('AUTHZ_ROLE_DENIED');
    expect(codes).toContain('AUTHZ_VOLUNTEER_UNVERIFIED');
  });

  it('compiles Kysely PostgreSQL queries for lower(email) lookup and PostGIS ST_Contains spatial containment', async () => {
    const compiledQueries: string[] = [];
    const kyselyDb = new Kysely<Phase2Database>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (db) => new PostgresIntrospector(db),
        createQueryCompiler: () => new PostgresQueryCompiler()
      },
      log(event) {
        if (event.level === 'query') {
          compiledQueries.push(event.query.sql);
        }
      }
    });

    const pgAuthRepo = createKyselyAuthRepo(kyselyDb);
    const pgRegionsRepo = createKyselyRegionsRepo(kyselyDb);

    await pgAuthRepo.findUserByIdentifier('MixedCase@Orbitra.ORG');
    await pgAuthRepo.listVolunteersForCoordinator({ regionIds: ['11111111-1111-4111-8111-111111111111'] });
    await pgRegionsRepo.findContainingJurisdiction(13.0827, 80.2707);

    expect(compiledQueries.some((q) => q.includes('lower(email) = $1'))).toBe(true);
    expect(compiledQueries.some((q) => q.includes('volunteer_profiles'))).toBe(true);
    expect(
      compiledQueries.some((q) => q.includes('ST_Contains(gb.boundary_geom, ST_SetSRID(ST_Point('))
    ).toBe(true);
  });
});
