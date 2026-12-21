import crypto from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import {
  DEFAULT_ROLE_PERMISSIONS,
  normalizeMobileNumber,
  type CoordinatorVolunteerItem,
  type PrimaryRole,
  type VolunteerProfileResponse,
  type VolunteerVerificationStatus
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { createKyselyAuditOutboxRepo, recordTransactionalAuditEvent } from '../audit/index.js';
import type { AuthRepository, AuthUserRecord } from './authRepoTypes.js';
import type { AuthenticatedPrincipal, SessionRepository } from './rbacGuard.js';

async function fetchVolunteerProfileWithExecutor(
  executor: Kysely<Phase2Database> | Transaction<Phase2Database>,
  userId: string
): Promise<VolunteerProfileResponse | null> {
  const row = await executor
    .selectFrom('volunteer_profiles as vp')
    .innerJoin('users as u', 'u.id', 'vp.user_id')
    .leftJoin('user_region_assignments as ura', (join) =>
      join.onRef('ura.user_id', '=', 'u.id').on('ura.revoked_at', 'is', null)
    )
    .select([
      'u.id as userId',
      'u.full_name as fullName',
      'ura.region_id as regionId',
      'vp.verification_status as verificationStatus',
      'vp.availability_status as availabilityStatus',
      'vp.skills_json as skillsJson'
    ])
    .where('vp.user_id', '=', userId)
    .executeTakeFirst();

  if (!row || !row.regionId) return null;
  return {
    userId: row.userId,
    fullName: row.fullName,
    regionId: row.regionId,
    verificationStatus: row.verificationStatus,
    availabilityStatus: row.availabilityStatus,
    skills: row.skillsJson
  };
}

async function loadUserAuthContext(
  db: Kysely<Phase2Database> | Transaction<Phase2Database>,
  userRow: {
    id: string;
    email: string | null;
    phone: string | null;
    password_hash: string;
    full_name: string;
    account_status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
    failed_login_count: number;
    locked_until: Date | null;
    must_change_password?: boolean;
  }
): Promise<AuthUserRecord | null> {
  const roleRow = await db
    .selectFrom('user_roles as ur')
    .innerJoin('roles as r', 'r.id', 'ur.role_id')
    .select(['r.id as roleId', 'r.code as roleCode'])
    .where('ur.user_id', '=', userRow.id)
    .executeTakeFirst();

  if (!roleRow) return null;

  const permRows = await db
    .selectFrom('role_permissions as rp')
    .innerJoin('permissions as p', 'p.id', 'rp.permission_id')
    .select(['p.code'])
    .where('rp.role_id', '=', roleRow.roleId)
    .execute();

  const permissions =
    permRows.length > 0
      ? permRows.map((p) => p.code)
      : [...DEFAULT_ROLE_PERMISSIONS[roleRow.roleCode]];

  const regionRows = await db
    .selectFrom('user_region_assignments')
    .select(['region_id'])
    .where('user_id', '=', userRow.id)
    .where('revoked_at', 'is', null)
    .execute();

  const volRow =
    roleRow.roleCode === 'VOLUNTEER'
      ? await db
          .selectFrom('volunteer_profiles')
          .select(['verification_status'])
          .where('user_id', '=', userRow.id)
          .executeTakeFirst()
      : undefined;

  return {
    id: userRow.id,
    email: userRow.email,
    phone: userRow.phone,
    passwordHash: userRow.password_hash,
    fullName: userRow.full_name,
    accountStatus: userRow.account_status,
    failedLoginCount: userRow.failed_login_count,
    lockedUntil: userRow.locked_until,
    mustChangePassword: Boolean(userRow.must_change_password),
    role: roleRow.roleCode as PrimaryRole,
    permissions,
    regionIds: Array.from(new Set(regionRows.map((r) => r.region_id))),
    volunteerVerificationStatus: (volRow?.verification_status ?? null) as VolunteerVerificationStatus | null
  };
}

export function createKyselySessionRepo(db: Kysely<Phase2Database>): SessionRepository {
  return {
    async findActiveSessionByTokenHash(tokenHash) {
      const sess = await db
        .selectFrom('sessions as s')
        .innerJoin('users as u', 'u.id', 's.user_id')
        .select([
          's.id as sessionId',
          's.csrf_token_hash as csrfTokenHash',
          's.idle_expires_at as idleExpiresAt',
          's.expires_at as expiresAt',
          'u.id as userId',
          'u.email',
          'u.phone',
          'u.password_hash',
          'u.full_name',
          'u.account_status',
          'u.failed_login_count',
          'u.locked_until',
          'u.must_change_password'
        ])
        .where('s.token_hash', '=', tokenHash)
        .where('s.revoked_at', 'is', null)
        .executeTakeFirst();

      if (!sess) return null;
      const authCtx = await loadUserAuthContext(db, {
        id: sess.userId,
        email: sess.email,
        phone: sess.phone,
        password_hash: sess.password_hash,
        full_name: sess.full_name,
        account_status: sess.account_status,
        failed_login_count: sess.failed_login_count,
        locked_until: sess.locked_until,
        must_change_password: sess.must_change_password
      });
      if (!authCtx) return null;

      return {
        sessionId: sess.sessionId,
        userId: authCtx.id,
        fullName: authCtx.fullName,
        role: authCtx.role,
        accountStatus: authCtx.accountStatus,
        volunteerVerificationStatus: authCtx.volunteerVerificationStatus,
        mustChangePassword: Boolean(authCtx.mustChangePassword),
        permissions: authCtx.permissions,
        regionIds: authCtx.regionIds,
        csrfTokenHash: sess.csrfTokenHash,
        idleExpiresAt: sess.idleExpiresAt,
        expiresAt: sess.expiresAt
      } satisfies Omit<AuthenticatedPrincipal, 'rawSessionToken'>;
    },

    async touchSessionIdleExpiry(sessionId, newIdleExpiresAt) {
      await db
        .updateTable('sessions')
        .set({ idle_expires_at: newIdleExpiresAt })
        .where('id', '=', sessionId)
        .where('revoked_at', 'is', null)
        .execute();
    }
  };
}

export function createKyselyAuthRepo(db: Kysely<Phase2Database>): AuthRepository {
  return {
    async findUserByIdentifier(identifier) {
      const normalized = identifier.trim();
      const lowerNormalized = normalized.toLowerCase();
      const normalizedPhone = normalizeMobileNumber(normalized);
      const user = await db
        .selectFrom('users')
        .selectAll()
        .where((eb) =>
          eb.or([
            sql<boolean>`lower(email) = ${lowerNormalized}`,
            eb('phone', '=', normalized),
            eb('phone', '=', normalizedPhone)
          ])
        )
        .executeTakeFirst();
      if (!user) return null;
      return loadUserAuthContext(db, user);
    },

    async recordFailedLoginAttempt(userId, newCount, lockedUntil) {
      await db
        .updateTable('users')
        .set({
          failed_login_count: newCount,
          locked_until: lockedUntil,
          updated_at: new Date()
        })
        .where('id', '=', userId)
        .execute();
    },

    async recordSuccessfulLoginAndCreateSession(input) {
      await db.transaction().execute(async (trx) => {
        await trx
          .updateTable('users')
          .set({ failed_login_count: 0, locked_until: null, updated_at: new Date() })
          .where('id', '=', input.userId)
          .execute();

        const sess = await trx
          .insertInto('sessions')
          .values({
            user_id: input.userId,
            token_hash: input.tokenHash,
            csrf_token_hash: input.csrfTokenHash,
            idle_expires_at: input.idleExpiresAt,
            expires_at: input.expiresAt,
            revoked_at: null
          })
          .returning(['id'])
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'session',
          aggregateId: sess.id,
          actorType: input.role === 'CITIZEN' ? 'CITIZEN_PUBLIC' : 'STAFF_USER',
          actorUserId: input.role === 'CITIZEN' ? null : input.userId,
          actorRole: input.role,
          regionId: input.regionId,
          actionCode: 'AUTH_LOGIN_SUCCESS',
          ...(input.role === 'CITIZEN' ? { metadata: { citizenUserId: input.userId } } : {}),
          correlationId: input.correlationId
        });
      });
    },

    async revokeSessionByTokenHash(input) {
      await db.transaction().execute(async (trx) => {
        const updated = await trx
          .updateTable('sessions')
          .set({ revoked_at: new Date() })
          .where('token_hash', '=', input.tokenHash)
          .where('revoked_at', 'is', null)
          .returning(['id'])
          .executeTakeFirst();

        if (updated) {
          await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
            aggregateType: 'session',
            aggregateId: updated.id,
            actorType: input.role === 'CITIZEN' ? 'CITIZEN_PUBLIC' : 'STAFF_USER',
            actorUserId: input.role === 'CITIZEN' ? null : input.userId,
            actorRole: input.role,
            actionCode: 'AUTH_LOGOUT',
            ...(input.role === 'CITIZEN' ? { metadata: { citizenUserId: input.userId } } : {}),
            correlationId: input.correlationId
          });
        }
      });
    },

    async createPasswordResetToken(input) {
      await db.transaction().execute(async (trx) => {
        const job = await trx
          .insertInto('background_jobs')
          .values({
            job_type: 'PASSWORD_RESET_TOKEN',
            dedup_key: input.tokenHash,
            payload_json: {
              userId: input.userId,
              expiresAtIso: input.expiresAt.toISOString()
            },
            status: 'QUEUED'
          })
          .returning(['id'])
          .executeTakeFirstOrThrow();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'user_security',
          aggregateId: input.userId,
          actorType: 'STAFF_USER',
          actorUserId: input.userId,
          actorRole: input.role,
          actionCode: 'AUTH_PASSWORD_FORGOT_REQUESTED',
          metadata: { jobId: job.id },
          correlationId: input.correlationId
        });
      });
    },

    async consumePasswordResetTokenAndUpdatePassword(input) {
      return db.transaction().execute(async (trx) => {
        const job = await trx
          .updateTable('background_jobs')
          .set({ status: 'COMPLETED', updated_at: new Date() })
          .where('job_type', '=', 'PASSWORD_RESET_TOKEN')
          .where('dedup_key', '=', input.tokenHash)
          .where('status', '=', 'QUEUED')
          .returning(['payload_json'])
          .executeTakeFirst();

        if (!job) return null;
        const payload = job.payload_json as { userId?: string; expiresAtIso?: string };
        if (!payload.userId || !payload.expiresAtIso || new Date(payload.expiresAtIso) <= new Date()) {
          return null;
        }

        await trx
          .updateTable('users')
          .set({
            password_hash: input.newPasswordHash,
            failed_login_count: 0,
            locked_until: null,
            must_change_password: false,
            updated_at: new Date()
          })
          .where('id', '=', payload.userId)
          .execute();

        await trx
          .updateTable('citizen_recovery_events')
          .set({ status: 'COMPLETED', resolved_at: new Date() })
          .where('user_id', '=', payload.userId)
          .where('status', '=', 'TOKEN_ISSUED')
          .execute();

        // Revoke ALL active sessions on password reset (04_RBAC_PERMISSION_MATRIX.md §2.2)
        await trx
          .updateTable('sessions')
          .set({ revoked_at: new Date() })
          .where('user_id', '=', payload.userId)
          .where('revoked_at', 'is', null)
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'user_security',
          aggregateId: payload.userId,
          actorType: 'STAFF_USER',
          actorUserId: payload.userId,
          actorRole: 'SELF',
          actionCode: 'AUTH_PASSWORD_RESET_COMPLETED',
          correlationId: input.correlationId
        });

        return { userId: payload.userId };
      });
    },

    async registerVolunteer(input) {
      return db.transaction().execute(async (trx) => {
        const region = await trx
          .selectFrom('regions')
          .select(['id'])
          .where('id', '=', input.regionId)
          .where('is_active', '=', true)
          .executeTakeFirst();
        if (!region) {
          throw AppError.badRequest('Selected region does not exist or is inactive.');
        }

        const lowerEmail = input.email ? input.email.toLowerCase() : null;
        const existing = await trx
          .selectFrom('users')
          .select(['id'])
          .where((eb) =>
            lowerEmail
              ? eb.or([eb('phone', '=', input.phone), sql<boolean>`lower(email) = ${lowerEmail}`])
              : eb('phone', '=', input.phone)
          )
          .executeTakeFirst();
        if (existing) {
          throw AppError.conflict('A user with this phone number or email already exists.');
        }

        const user = await trx
          .insertInto('users')
          .values({
            full_name: input.fullName,
            phone: input.phone,
            email: input.email ? input.email.toLowerCase() : null,
            password_hash: input.passwordHash,
            account_status: 'ACTIVE'
          })
          .returning(['id', 'full_name'])
          .executeTakeFirstOrThrow();

        const roleRow = await trx
          .selectFrom('roles')
          .select(['id'])
          .where('code', '=', 'VOLUNTEER')
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('user_roles')
          .values({ user_id: user.id, role_id: roleRow.id, granted_by: null })
          .execute();

        await trx
          .insertInto('volunteer_profiles')
          .values({
            user_id: user.id,
            verification_status: 'PENDING_VERIFICATION',
            skills_json: sql<string[]>`${JSON.stringify(input.skills)}::jsonb`,
            availability_status: 'AVAILABLE'
          })
          .execute();

        await trx
          .insertInto('user_region_assignments')
          .values({
            user_id: user.id,
            region_id: input.regionId,
            district_id: null,
            assigned_by: user.id
          })
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'volunteer_profile',
          aggregateId: user.id,
          actorType: 'CITIZEN_PUBLIC',
          actorRole: 'CITIZEN',
          regionId: input.regionId,
          actionCode: 'VOLUNTEER_REGISTERED',
          metadata: { verificationStatus: 'PENDING_VERIFICATION' },
          correlationId: input.correlationId
        });

        return {
          userId: user.id,
          fullName: user.full_name,
          regionId: input.regionId,
          verificationStatus: 'PENDING_VERIFICATION',
          availabilityStatus: 'AVAILABLE',
          skills: input.skills
        };
      });
    },

    async getVolunteerProfile(userId) {
      return fetchVolunteerProfileWithExecutor(db, userId);
    },

    async patchVolunteerProfile({ userId, skills, availabilityStatus }) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('volunteer_profiles')
          .select(['verification_status'])
          .where('user_id', '=', userId)
          .executeTakeFirst();
        if (!existing) return null;

        const updates: Record<string, unknown> = { updated_at: new Date() };
        if (skills !== undefined) {
          updates['skills_json'] = sql<string[]>`${JSON.stringify(skills)}::jsonb`;
        }
        if (availabilityStatus !== undefined) {
          updates['availability_status'] = availabilityStatus;
        }
        if (existing.verification_status === 'REGISTERED') {
          updates['verification_status'] = 'PENDING_VERIFICATION';
        }

        await trx
          .updateTable('volunteer_profiles')
          .set(updates)
          .where('user_id', '=', userId)
          .execute();

        return fetchVolunteerProfileWithExecutor(trx, userId);
      });
    },

    async listVerifiedVolunteerOpportunities(regionIds) {
      // Phase 3 foundation returns region-filtered active opportunities without pulling Phase 7 assignment tables
      if (regionIds.length === 0) return [];
      const activeRegions = await db
        .selectFrom('regions')
        .select(['id', 'name_en'])
        .where('id', 'in', [...regionIds])
        .where('is_active', '=', true)
        .execute();

      return activeRegions.map((reg) => ({
        id: crypto.randomUUID(),
        regionId: reg.id,
        title: `${reg.name_en} Regional Emergency Support Pool`,
        requiredSkills: ['FIRST_AID', 'EVACUATION_SUPPORT'],
        status: 'OPEN'
      }));
    },

    async listVolunteersForCoordinator({ regionIds, isGlobalAdmin = false }) {
      if (!isGlobalAdmin && regionIds.length === 0) return [];
      let query = db
        .selectFrom('volunteer_profiles as vp')
        .innerJoin('users as u', 'u.id', 'vp.user_id')
        .innerJoin('user_region_assignments as ura', (join) =>
          join.onRef('ura.user_id', '=', 'u.id').on('ura.revoked_at', 'is', null)
        )
        .select([
          'u.id as userId',
          'u.full_name as fullName',
          'ura.region_id as regionId',
          'vp.verification_status as verificationStatus',
          'vp.availability_status as availabilityStatus',
          'vp.skills_json as skillsJson',
          'vp.created_at as createdAt'
        ])
        .where('vp.verification_status', '!=', 'REJECTED')
        .orderBy('vp.created_at', 'desc')
        .limit(100);

      if (!isGlobalAdmin) {
        query = query.where('ura.region_id', 'in', [...regionIds]);
      }

      const rows = await query.execute();
      return rows.map((r) => ({
        userId: r.userId,
        fullName: r.fullName,
        regionId: r.regionId,
        verificationStatus: r.verificationStatus,
        availabilityStatus: r.availabilityStatus,
        skills: r.skillsJson,
        createdAt: new Date(r.createdAt).toISOString()
      })) satisfies CoordinatorVolunteerItem[];
    },

    async getVolunteerRegionId(userId) {
      const row = await db
        .selectFrom('user_region_assignments')
        .select(['region_id'])
        .where('user_id', '=', userId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      return row?.region_id ?? null;
    },

    async verifyVolunteerLifecycle(input) {
      return db.transaction().execute(async (trx) => {
        const current = await trx
          .selectFrom('volunteer_profiles')
          .select(['user_id', 'verification_status'])
          .where('user_id', '=', input.targetUserId)
          .executeTakeFirst();
        if (!current) return null;

        await trx
          .updateTable('volunteer_profiles')
          .set({
            verification_status: input.targetStatus,
            reviewed_by: input.reviewerUserId,
            reviewed_at: new Date(),
            review_notes: input.reviewNotes,
            updated_at: new Date()
          })
          .where('user_id', '=', input.targetUserId)
          .execute();

        await recordTransactionalAuditEvent(createKyselyAuditOutboxRepo(trx), {
          aggregateType: 'volunteer_profile',
          aggregateId: input.targetUserId,
          actorType: 'STAFF_USER',
          actorUserId: input.reviewerUserId,
          actorRole: input.reviewerRole,
          regionId: input.regionId,
          actionCode: 'VOLUNTEER_LIFECYCLE_UPDATED',
          metadata: {
            previousStatus: current.verification_status,
            targetStatus: input.targetStatus
          },
          correlationId: input.correlationId
        });

        return fetchVolunteerProfileWithExecutor(trx, input.targetUserId);
      });
    }
  };
}
