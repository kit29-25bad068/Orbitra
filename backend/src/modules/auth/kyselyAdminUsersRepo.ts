import crypto from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import {
  AdminUserSummarySchema,
  type AdminUserCreateRequest,
  type AdminUserCreateResponse,
  type AdminUserPatchRequest,
  type AdminUserSummary,
  type PrimaryRole
} from '@orbitra/shared';
import type { Phase2Database } from '../../db/types.js';
import { AppError } from '../../lib/errors.js';
import { recordTransactionalAuditEvent, type AuditOutboxRepository } from '../audit/index.js';
import { hashPasswordArgon2id } from './passwordCrypto.js';

export interface AdminUsersRepository {
  listUsers(filter?: { role?: PrimaryRole | undefined; limit?: number }): Promise<AdminUserSummary[]>;
  createUserNoSession(input: {
    data: AdminUserCreateRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<AdminUserCreateResponse>;
  patchUser(input: {
    userId: string;
    patch: AdminUserPatchRequest;
    actorUserId: string;
    actorRole: string;
    correlationId: string;
  }): Promise<AdminUserSummary>;
}

export function createKyselyAdminUsersRepo(
  db: Kysely<Phase2Database>,
  auditRepo: AuditOutboxRepository
): AdminUsersRepository {
  async function loadUserSummaryById(userId: string): Promise<AdminUserSummary | null> {
    const row = await db
      .selectFrom('users as u')
      .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
      .innerJoin('roles as r', 'r.id', 'ur.role_id')
      .leftJoin('volunteer_profiles as vp', 'vp.user_id', 'u.id')
      .select([
        'u.id',
        'u.email',
        'u.phone',
        'u.full_name',
        'u.account_status',
        'u.created_at',
        'r.code as role',
        'vp.verification_status'
      ])
      .where('u.id', '=', userId)
      .executeTakeFirst();
    if (!row) return null;

    const regs = await db
      .selectFrom('user_region_assignments')
      .select('region_id')
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .execute();

    return AdminUserSummarySchema.parse({
      id: row.id,
      email: row.email,
      phone: row.phone,
      fullName: row.full_name,
      role: row.role,
      accountStatus: row.account_status,
      volunteerVerificationStatus: row.verification_status ?? null,
      regionIds: regs.map((r) => r.region_id),
      createdAt: new Date(row.created_at).toISOString()
    });
  }

  return {
    async listUsers(filter): Promise<AdminUserSummary[]> {
      let query = db
        .selectFrom('users as u')
        .innerJoin('user_roles as ur', 'ur.user_id', 'u.id')
        .innerJoin('roles as r', 'r.id', 'ur.role_id')
        .leftJoin('volunteer_profiles as vp', 'vp.user_id', 'u.id')
        .select([
          'u.id',
          'u.email',
          'u.phone',
          'u.full_name',
          'u.account_status',
          'u.created_at',
          'r.code as role',
          'vp.verification_status'
        ])
        .orderBy('u.created_at', 'desc')
        .limit(filter?.limit ?? 100);

      if (filter?.role) {
        query = query.where('r.code', '=', filter.role);
      }
      const rows = await query.execute();
      if (rows.length === 0) return [];

      const userIds = rows.map((r) => r.id);
      const regRows = await db
        .selectFrom('user_region_assignments')
        .select(['user_id', 'region_id'])
        .where('user_id', 'in', userIds)
        .where('revoked_at', 'is', null)
        .execute();

      const regionsByUser = new Map<string, string[]>();
      for (const rr of regRows) {
        const list = regionsByUser.get(rr.user_id) ?? [];
        list.push(rr.region_id);
        regionsByUser.set(rr.user_id, list);
      }

      return rows.map((row) =>
        AdminUserSummarySchema.parse({
          id: row.id,
          email: row.email,
          phone: row.phone,
          fullName: row.full_name,
          role: row.role,
          accountStatus: row.account_status,
          volunteerVerificationStatus: row.verification_status ?? null,
          regionIds: regionsByUser.get(row.id) ?? [],
          createdAt: new Date(row.created_at).toISOString()
        })
      );
    },

    async createUserNoSession(input): Promise<AdminUserCreateResponse> {
      const passwordHash = await hashPasswordArgon2id(input.data.password);
      const userId = crypto.randomUUID();

      await db.transaction().execute(async (trx) => {
        const roleRow = await trx
          .selectFrom('roles')
          .select('id')
          .where('code', '=', input.data.role)
          .executeTakeFirst();
        if (!roleRow) {
          throw AppError.unprocessable(`Unknown primary role: ${input.data.role}`);
        }

        await trx
          .insertInto('users')
          .values({
            id: userId,
            email: input.data.email?.toLowerCase() ?? null,
            phone: input.data.phone ?? null,
            password_hash: passwordHash,
            full_name: input.data.fullName,
            account_status: 'ACTIVE',
            failed_login_count: 0,
            locked_until: null
          })
          .execute();

        await trx
          .insertInto('user_roles')
          .values({
            user_id: userId,
            role_id: roleRow.id,
            granted_by: input.actorUserId
          })
          .execute();

        if (
          input.data.role === 'COORDINATOR' ||
          input.data.role === 'FIELD_RESPONDER' ||
          input.data.role === 'ADMINISTRATOR'
        ) {
          await trx
            .insertInto('staff_profiles')
            .values({
              user_id: userId,
              employee_code: input.data.employeeCode ?? null,
              agency_name: input.data.agencyName ?? 'ORBITRA Emergency Operations',
              designation: input.data.designation ?? input.data.role,
              verified_by: input.actorUserId
            })
            .execute();
        } else if (input.data.role === 'VOLUNTEER') {
          await trx
            .insertInto('volunteer_profiles')
            .values({
              user_id: userId,
              verification_status: 'PENDING_VERIFICATION',
              skills_json: sql<string[]>`'[]'::jsonb`,
              availability_status: 'AVAILABLE',
              reviewed_by: null,
              reviewed_at: null,
              review_notes: null
            })
            .execute();
        }

        for (const regionId of input.data.regionIds) {
          await trx
            .insertInto('user_region_assignments')
            .values({
              user_id: userId,
              region_id: regionId,
              district_id: null,
              assigned_by: input.actorUserId,
              revoked_at: null
            })
            .execute();
        }

        await recordTransactionalAuditEvent(auditRepo, {
          aggregateType: 'user_account',
          aggregateId: userId,
          actorType: 'STAFF_USER',
          actorUserId: input.actorUserId,
          actorRole: input.actorRole,
          regionId: input.data.regionIds[0] ?? null,
          actionCode: 'ADMIN_USER_CREATED',
          metadata: { role: input.data.role, sessionCreated: false },
          correlationId: input.correlationId
        });
      });

      const created = await loadUserSummaryById(userId);
      if (!created) {
        throw new AppError({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'Failed loading newly created user.'
        });
      }
      // Strictly enforces OA-02: never creates or returns session cookies/CSRF
      return {
        user: created,
        sessionCreated: false
      };
    },

    async patchUser(input): Promise<AdminUserSummary> {
      await db.transaction().execute(async (trx) => {
        const existing = await trx
          .selectFrom('users')
          .select(['id', 'account_status'])
          .where('id', '=', input.userId)
          .executeTakeFirst();
        if (!existing) {
          throw AppError.notFound('User account not found.');
        }

        if (input.patch.accountStatus !== undefined || input.patch.fullName !== undefined) {
          await trx
            .updateTable('users')
            .set({
              ...(input.patch.accountStatus !== undefined
                ? { account_status: input.patch.accountStatus }
                : {}),
              ...(input.patch.fullName !== undefined ? { full_name: input.patch.fullName } : {}),
              updated_at: new Date()
            })
            .where('id', '=', input.userId)
            .execute();
        }

        if (input.patch.role !== undefined) {
          const roleRow = await trx
            .selectFrom('roles')
            .select('id')
            .where('code', '=', input.patch.role)
            .executeTakeFirst();
          if (!roleRow) {
            throw AppError.unprocessable(`Unknown primary role: ${input.patch.role}`);
          }
          await trx.deleteFrom('user_roles').where('user_id', '=', input.userId).execute();
          await trx
            .insertInto('user_roles')
            .values({
              user_id: input.userId,
              role_id: roleRow.id,
              granted_by: input.actorUserId
            })
            .execute();
        }

        if (
          input.patch.accountStatus === 'SUSPENDED' ||
          input.patch.accountStatus === 'DEACTIVATED' ||
          input.patch.role !== undefined
        ) {
          await trx
            .updateTable('sessions')
            .set({ revoked_at: new Date() })
            .where('user_id', '=', input.userId)
            .where('revoked_at', 'is', null)
            .execute();
        }

        await recordTransactionalAuditEvent(auditRepo, {
          aggregateType: 'user_account',
          aggregateId: input.userId,
          actorType: 'STAFF_USER',
          actorUserId: input.actorUserId,
          actorRole: input.actorRole,
          actionCode: 'ADMIN_USER_UPDATED',
          metadata: { ...input.patch },
          correlationId: input.correlationId
        });
      });

      const updated = await loadUserSummaryById(input.userId);
      if (!updated) throw AppError.notFound('User account not found.');
      return updated;
    }
  };
}
